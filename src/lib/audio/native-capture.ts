import type { PluginListenerHandle } from "@capacitor/core";
import { encodeWav } from "./encode";
import { applyInputChain } from "./input-chain";
import { denoiseBuffer } from "./rnnoise";
import type { RecordSettings } from "./record-settings";
import {
  SonaraRecord,
  decodeBase64Bytes,
  isNativeRecordAvailable,
  pcm16ToFloat32,
  type StoppedEvent,
  type LaunchAction,
  type RecordStatus,
} from "@/lib/native/sonara-record";

const TIME_BINS = 2048;
const FREQ_BINS = 1024;

export class NativeCaptureSession {
  private running = false;
  private capturing = false;
  private paused = false;
  private channels = 1;
  private sampleRate = 48000;
  private startedAt = 0;
  private pausedMs = 0;
  private pauseAt = 0;
  private format: RecordSettings["format"] = "wav";
  private settings: RecordSettings | null = null;
  private handles: PluginListenerHandle[] = [];
  private stopped = false;
  private meta: {
    path: string;
    sampleRate: number;
    channels: number;
    frames: number;
    wasCapturing: boolean;
  } | null = null;
  private peak = 0;
  private hold = 0;
  private clipped = false;
  private holdUntil = 0;
  private timeDomain = new Uint8Array(TIME_BINS).fill(128);
  private freqDomain = new Uint8Array(FREQ_BINS);
  private wake: WakeLockSentinel | null = null;
  private clickBuf: AudioBuffer | null = null;
  private clickTimer = 0;
  markers: number[] = [];
  onExternalStop: ((ev: StoppedEvent) => void) | null = null;
  onMarker: ((time: number) => void) | null = null;

  constructor(private ctx: AudioContext) {}

  get open() {
    return this.running;
  }

  get isCapturing() {
    return this.capturing;
  }

  get isPaused() {
    return this.paused;
  }

  elapsed(): number {
    if (!this.capturing) return 0;
    const extra = this.paused ? performance.now() - this.pauseAt : 0;
    return Math.max(0, (performance.now() - this.startedAt - this.pausedMs - extra) / 1000);
  }

  async openMic(settings: RecordSettings): Promise<void> {
    await this.close();
    const perms = await SonaraRecord.requestPermissions();
    if (perms.recordAudio !== "granted") {
      const err = new Error("Нужен доступ к микрофону");
      err.name = "NotAllowedError";
      throw err;
    }
    const started = await SonaraRecord.start({
      sampleRate: settings.sampleRate,
      channels: settings.channels === "stereo" ? 2 : 1,
    });
    this.sampleRate = started.sampleRate || settings.sampleRate;
    this.channels = started.channels || (settings.channels === "stereo" ? 2 : 1);
    this.format = settings.format;
    this.settings = settings;
    this.running = true;
    this.stopped = false;
    this.meta = null;
    this.markers = [];
    this.peak = 0;
    this.hold = 0;
    this.clipped = false;
    this.timeDomain.fill(128);
    this.freqDomain.fill(0);
    this.handles = [
      await SonaraRecord.addListener("meters", (ev) => {
        this.peak = ev.peak;
        if (ev.peak > this.hold || performance.now() > this.holdUntil) {
          this.hold = ev.peak;
          this.holdUntil = performance.now() + 1200;
        }
        if (ev.peak > 0.98) this.clipped = true;
        fillTimeDomain(this.timeDomain, ev.waveform);
        fillFreqDomain(this.freqDomain, ev.waveform);
      }),
      await SonaraRecord.addListener("stopped", (ev) => {
        this.stopped = true;
        this.running = false;
        this.capturing = false;
        if (Array.isArray(ev.markers) && ev.markers.length) {
          this.markers = ev.markers.map((t) => Number(t));
        }
        this.meta = {
          path: ev.path,
          sampleRate: ev.sampleRate || this.sampleRate,
          channels: ev.channels || this.channels,
          frames: ev.frames,
          wasCapturing: ev.wasCapturing,
        };
        this.onExternalStop?.(ev);
      }),
      await SonaraRecord.addListener("marker", (ev) => {
        if (Array.isArray(ev.markers) && ev.markers.length) {
          this.markers = ev.markers.map((t) => Number(t));
        } else if (typeof ev.time === "number") {
          this.markers = [...this.markers, ev.time];
        }
        this.onMarker?.(ev.time);
      }),
    ];
    await this.applyMonitor(settings);
    if (settings.keepAwake && navigator.wakeLock?.request) {
      try {
        this.wake = await navigator.wakeLock.request("screen");
      } catch {
        this.wake = null;
      }
    }
  }

  applyLive(settings: RecordSettings) {
    this.settings = settings;
    this.format = settings.format;
    void this.applyMonitor(settings);
  }

  private async applyMonitor(settings: RecordSettings) {
    const mon = settings.monitor ? settings.monitorGain : 0;
    const ducked = settings.speakerProtect ? mon * 0.18 : mon;
    try {
      await SonaraRecord.setMonitor({ gain: ducked });
    } catch {
      /* service may still be starting */
    }
  }

  startClicks(bpm: number) {
    this.stopClicks();
    const n = Math.floor(this.ctx.sampleRate * 0.014);
    const buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      d[i] = Math.sin((2 * Math.PI * 1180 * i) / this.ctx.sampleRate) * (1 - i / n);
    }
    this.clickBuf = buf;
    const interval = 60 / Math.max(40, Math.min(200, bpm));
    const play = () => {
      if (!this.clickBuf) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.clickBuf;
      const g = this.ctx.createGain();
      g.gain.value = 0.2;
      src.connect(g);
      g.connect(this.ctx.destination);
      src.start();
    };
    play();
    this.clickTimer = window.setInterval(play, interval * 1000);
  }

  stopClicks() {
    if (this.clickTimer) {
      window.clearInterval(this.clickTimer);
      this.clickTimer = 0;
    }
  }

  beginCapture(settings: RecordSettings) {
    this.settings = settings;
    this.markers = [];
    this.paused = false;
    this.pausedMs = 0;
    this.capturing = true;
    this.startedAt = performance.now();
    this.format = settings.format;
    void SonaraRecord.setCapturing({
      capturing: true,
      prerollMs: Math.round((settings.preroll || 0) * 1000),
    });
    if (settings.metronome) this.startClicks(settings.bpm);
  }

  pause() {
    if (!this.capturing || this.paused) return;
    this.paused = true;
    this.pauseAt = performance.now();
    void SonaraRecord.pause();
  }

  resume() {
    if (!this.paused) return;
    this.pausedMs += performance.now() - this.pauseAt;
    this.paused = false;
    void SonaraRecord.resume();
  }

  addMarker() {
    if (!this.capturing) return;
    void SonaraRecord.addMarker().catch(() => {
      this.markers.push(Number(this.elapsed().toFixed(2)));
    });
  }

  async attachRunning(settings: RecordSettings, info?: LaunchAction | RecordStatus): Promise<boolean> {
    let status: LaunchAction | RecordStatus | undefined = info;
    try {
      status = info ?? (await SonaraRecord.status());
    } catch {
      return false;
    }
    if (!status?.running) return false;
    if (this.running) return true;
    this.settings = settings;
    this.sampleRate = status.sampleRate || settings.sampleRate;
    this.channels = status.channels || (settings.channels === "stereo" ? 2 : 1);
    this.format = settings.format;
    this.running = true;
    this.stopped = false;
    this.meta = null;
    this.markers = Array.isArray(status.markers) ? status.markers.map((t: number) => Number(t)) : [];
    this.handles = [];
    try {
      this.handles = [
        await SonaraRecord.addListener("meters", (ev) => {
          this.peak = ev.peak;
          if (ev.peak > this.hold || performance.now() > this.holdUntil) {
            this.hold = ev.peak;
            this.holdUntil = performance.now() + 1200;
          }
          if (ev.peak > 0.98) this.clipped = true;
          fillTimeDomain(this.timeDomain, ev.waveform);
          fillFreqDomain(this.freqDomain, ev.waveform);
        }),
        await SonaraRecord.addListener("stopped", (ev) => {
          this.stopped = true;
          this.running = false;
          this.capturing = false;
          if (Array.isArray(ev.markers) && ev.markers.length) {
            this.markers = ev.markers.map((t) => Number(t));
          }
          this.meta = {
            path: ev.path,
            sampleRate: ev.sampleRate || this.sampleRate,
            channels: ev.channels || this.channels,
            frames: ev.frames,
            wasCapturing: ev.wasCapturing,
          };
          this.onExternalStop?.(ev);
        }),
        await SonaraRecord.addListener("marker", (ev) => {
          if (Array.isArray(ev.markers) && ev.markers.length) {
            this.markers = ev.markers.map((t) => Number(t));
          } else if (typeof ev.time === "number") {
            this.markers = [...this.markers, ev.time];
          }
          this.onMarker?.(ev.time);
        }),
      ];
    } catch {
      /* listeners optional if already bound */
    }
    this.capturing = Boolean(status.capturing);
    this.paused = Boolean(status.paused);
    if (this.capturing) {
      const elapsedMs = ((status.frames || 0) / Math.max(1, this.sampleRate)) * 1000;
      this.startedAt = performance.now() - elapsedMs;
      this.pausedMs = 0;
    }
    return true;
  }

  meters() {
    const rms = this.peak * 0.7;
    const lufs = 20 * Math.log10(rms + 1e-8) - 0.691;
    return { peak: this.peak, hold: this.hold, clip: this.clipped, lufs };
  }

  getTimeData(target: Uint8Array) {
    const n = Math.min(target.length, this.timeDomain.length);
    target.set(this.timeDomain.subarray(0, n));
    if (target.length > n) target.fill(128, n);
  }

  getFreqData(target: Uint8Array) {
    const n = Math.min(target.length, this.freqDomain.length);
    target.set(this.freqDomain.subarray(0, n));
    if (target.length > n) target.fill(0, n);
  }

  analyserSize() {
    return this.freqDomain.length;
  }

  async finish(): Promise<{ buffer: AudioBuffer; blob: Blob; mime: string; markers: number[] }> {
    this.capturing = false;
    this.stopClicks();
    if (!this.stopped) {
      const meta = await SonaraRecord.stop();
      this.stopped = true;
      this.running = false;
      this.meta = meta;
    }
    const meta = this.meta;
    const frames = Math.max(1, Number(meta?.frames ?? 0));
    const channels = Math.max(1, meta?.channels ?? this.channels);
    const sampleRate = meta?.sampleRate ?? this.sampleRate;
    const path = meta?.path ?? "";
    let buffer = this.ctx.createBuffer(channels, frames, sampleRate);
    if (path && frames > 1) {
      buffer = await readNativePcm(this.ctx, {
        path,
        sampleRate,
        channels,
        frames,
      });
    }
    buffer = await applyInputChain(buffer, this.settings);
    if (this.settings?.rnnoise) {
      try {
        buffer = await denoiseBuffer(buffer);
      } catch {
        /* leave undenoised if wasm failed */
      }
    }
    const blob = encodeWav(buffer);
    return { buffer, blob, mime: "audio/wav", markers: [...this.markers] };
  }

  async close() {
    this.capturing = false;
    this.paused = false;
    this.stopClicks();
    for (const h of this.handles) {
      try {
        await h.remove();
      } catch {
        /* */
      }
    }
    this.handles = [];
    if (this.running && !this.stopped) {
      try {
        await SonaraRecord.stop();
      } catch {
        /* */
      }
    }
    this.running = false;
    this.stopped = true;
    this.onExternalStop = null;
    try {
      await this.wake?.release();
    } catch {
      /* */
    }
    this.wake = null;
  }
}

export { isNativeRecordAvailable };

export async function readNativePcm(
  ctx: BaseAudioContext,
  meta: { path: string; sampleRate: number; channels: number; frames: number },
): Promise<AudioBuffer> {
  const frames = Math.max(1, Number(meta.frames) || 1);
  const ch = Math.max(1, meta.channels || 1);
  const sr = meta.sampleRate || 48000;
  const buffer = ctx.createBuffer(ch, frames, sr);
  const dst = Array.from({ length: ch }, (_, i) => buffer.getChannelData(i));
  const chunk = Math.min(frames, sr);
  let offset = 0;
  while (offset < frames) {
    const n = Math.min(chunk, frames - offset);
    const { pcm, bytes } = await SonaraRecord.readPcm({
      path: meta.path,
      channels: ch,
      frameOffset: offset,
      frames: n,
    });
    if (!bytes) break;
    const f = pcm16ToFloat32(decodeBase64Bytes(pcm));
    const got = Math.floor(f.length / ch);
    for (let i = 0; i < got; i++) {
      for (let c = 0; c < ch; c++) dst[c]![offset + i] = f[i * ch + c]!;
    }
    offset += got || n;
    if (got === 0) break;
  }
  return buffer;
}

function fillTimeDomain(target: Uint8Array, waveformB64: string) {
  try {
    const raw = decodeBase64Bytes(waveformB64);
    const n = target.length;
    for (let i = 0; i < n; i++) {
      const src = raw[Math.floor((i / n) * raw.length)] ?? 0;
      const signed = src > 127 ? src - 256 : src;
      target[i] = Math.max(0, Math.min(255, signed + 128));
    }
  } catch {
    target.fill(128);
  }
}

function fillFreqDomain(target: Uint8Array, waveformB64: string) {
  try {
    const raw = decodeBase64Bytes(waveformB64);
    const bins = target.length;
    const n = raw.length;
    target.fill(0);
    for (let i = 0; i < n; i++) {
      const signed = (raw[i]! > 127 ? raw[i]! - 256 : raw[i]!) / 128;
      const bin = Math.min(bins - 1, Math.floor((i / n) * bins));
      const mag = Math.abs(signed);
      target[bin] = Math.max(target[bin]!, Math.min(255, Math.floor(mag * 220)));
    }
  } catch {
    target.fill(0);
  }
}
