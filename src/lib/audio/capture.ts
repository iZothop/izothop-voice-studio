import { dbToGain } from "./dsp";
import { encodeWav } from "./encode";
import type { RecordSettings } from "./record-settings";
import { createRnnoiseProcessor, type RnnoiseProcessor } from "./rnnoise";

export type MicInfo = { deviceId: string; label: string };

export async function listMics(): Promise<MicInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === "audioinput")
    .map((d, i) => ({
      deviceId: d.deviceId,
      label: d.label || `Микрофон ${i + 1}`,
    }));
}

function pickMime(format: RecordSettings["format"]): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const table: Record<string, string[]> = {
    aac: ["audio/mp4", "audio/aac", "audio/webm;codecs=opus"],
    webm: ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"],
    mp3: [],
    wav: [],
  };
  return (table[format] ?? []).find((t) => MediaRecorder.isTypeSupported(t));
}

class Ring {
  private data: Float32Array;
  private w = 0;
  filled = 0;
  constructor(samples: number) {
    this.data = new Float32Array(Math.max(32, samples));
  }
  reset(samples: number) {
    this.data = new Float32Array(Math.max(32, samples));
    this.w = 0;
    this.filled = 0;
  }
  push(block: Float32Array) {
    const buf = this.data;
    for (let i = 0; i < block.length; i++) {
      buf[this.w] = block[i]!;
      this.w = (this.w + 1) % buf.length;
      if (this.filled < buf.length) this.filled++;
    }
  }
  dump(): Float32Array {
    const out = new Float32Array(this.filled);
    const start = this.filled === this.data.length ? this.w : 0;
    for (let i = 0; i < this.filled; i++) {
      out[i] = this.data[(start + i) % this.data.length]!;
    }
    return out;
  }
}

export class CaptureSession {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private hpf: BiquadFilterNode | null = null;
  private rumble: BiquadFilterNode | null = null;
  private wind: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analyserTime: AnalyserNode | null = null;
  private analyserFreq: AnalyserNode | null = null;
  private dryGain: GainNode | null = null;
  private fxGain: GainNode | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private proc: ScriptProcessorNode | null = null;
  private mute: GainNode | null = null;
  private recorder: MediaRecorder | null = null;
  private recChunks: Blob[] = [];
  private take: Float32Array[][] = [[], []];
  private rings: [Ring, Ring] = [new Ring(1), new Ring(1)];
  private capturing = false;
  private paused = false;
  private channels = 1;
  private sampleRate = 48000;
  private startedAt = 0;
  private pausedMs = 0;
  private pauseAt = 0;
  private format: RecordSettings["format"] = "wav";
  private bitrate = 192;
  private gateOn = false;
  private gateThresh = 0.04;
  private gateEnv = 1;
  private clickBuf: AudioBuffer | null = null;
  private clickTimer = 0;
  markers: number[] = [];
  peakHold = 0;
  clipped = false;
  private holdUntil = 0;
  private wake: WakeLockSentinel | null = null;
  private denoise: RnnoiseProcessor | null = null;
  private rnnoiseOn = false;

  constructor(
    private ctx: AudioContext,
    private fxInput: AudioNode,
  ) {}

  get open() {
    return Boolean(this.stream);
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
    const audio: MediaTrackConstraints = {
      echoCancellation: settings.echoCancellation,
      noiseSuppression: settings.noiseSuppression,
      autoGainControl: settings.autoGain,
      channelCount: settings.channels === "stereo" ? 2 : 1,
      sampleRate: settings.sampleRate,
    };
    if (settings.deviceId) audio.deviceId = { exact: settings.deviceId };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch {
      delete audio.deviceId;
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    }
    this.sampleRate = this.ctx.sampleRate;
    this.channels = settings.channels === "stereo" ? 2 : 1;
    this.format = settings.format;
    this.bitrate = settings.bitrate;
    this.source = this.ctx.createMediaStreamSource(this.stream);

    this.hpf = this.ctx.createBiquadFilter();
    this.hpf.type = "highpass";
    this.rumble = this.ctx.createBiquadFilter();
    this.rumble.type = "highpass";
    this.wind = this.ctx.createBiquadFilter();
    this.wind.type = "highpass";
    this.gain = this.ctx.createGain();
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.1;
    this.analyserTime = this.ctx.createAnalyser();
    this.analyserTime.fftSize = 2048;
    this.analyserFreq = this.ctx.createAnalyser();
    this.analyserFreq.fftSize = 2048;
    this.dryGain = this.ctx.createGain();
    this.fxGain = this.ctx.createGain();
    this.dest = this.ctx.createMediaStreamDestination();
    this.proc = this.ctx.createScriptProcessor(4096, this.channels, this.channels);
    this.mute = this.ctx.createGain();
    this.mute.gain.value = 0;

    this.source.connect(this.hpf);
    this.hpf.connect(this.rumble);
    this.rumble.connect(this.wind);
    this.wind.connect(this.gain);
    this.gain.connect(this.limiter);
    this.limiter.connect(this.proc);
    this.proc.connect(this.analyserTime);
    this.analyserTime.connect(this.analyserFreq);
    this.analyserFreq.connect(this.dest);
    this.proc.connect(this.mute);
    this.mute.connect(this.ctx.destination);
    this.analyserFreq.connect(this.dryGain);
    this.analyserFreq.connect(this.fxGain);
    this.dryGain.connect(this.ctx.destination);
    this.fxGain.connect(this.fxInput);

    const prerollN = Math.floor(this.sampleRate * Math.max(0.05, settings.preroll || 0.05));
    this.rings[0].reset(prerollN);
    this.rings[1].reset(prerollN);
    this.take = [[], []];
    this.capturing = false;
    this.paused = false;
    this.markers = [];
    this.peakHold = 0;
    this.clipped = false;
    this.gateEnv = 1;

    this.proc.onaudioprocess = (ev) => {
      const nch = ev.inputBuffer.numberOfChannels;
      const och = ev.outputBuffer.numberOfChannels;
      let sum = 0;
      let count = 0;
      for (let c = 0; c < Math.max(this.channels, och); c++) {
        const input = ev.inputBuffer.getChannelData(Math.min(c, nch - 1));
        if (c < och) ev.outputBuffer.getChannelData(c).set(input);
        if (this.rnnoiseOn && this.denoise && this.sampleRate === 48000 && c < och) {
          this.denoise.processInPlace(ev.outputBuffer.getChannelData(c));
        }
        if (c < this.channels) {
          for (let i = 0; i < input.length; i++) {
            sum += input[i]! * input[i]!;
            count++;
          }
        }
      }
      const rms = count ? Math.sqrt(sum / count) : 0;
      if (this.gateOn) {
        const target = rms >= this.gateThresh ? 1 : 0;
        this.gateEnv += (target - this.gateEnv) * (target ? 0.4 : 0.1);
      } else {
        this.gateEnv = 1;
      }
      if (this.paused) {
        for (let c = 0; c < och; c++) ev.outputBuffer.getChannelData(c).fill(0);
        return;
      }
      for (let c = 0; c < och; c++) {
        const output = ev.outputBuffer.getChannelData(c);
        if (this.gateEnv < 0.999) {
          for (let i = 0; i < output.length; i++) output[i]! *= this.gateEnv;
        }
      }
      for (let c = 0; c < this.channels; c++) {
        const data = ev.outputBuffer.getChannelData(Math.min(c, och - 1));
        this.rings[c]!.push(data);
        if (this.capturing) this.take[c]!.push(new Float32Array(data));
      }
    };

    this.applyLive(settings);
    await this.ensureDenoise(settings.rnnoise);
    if (settings.keepAwake && navigator.wakeLock?.request) {
      try {
        this.wake = await navigator.wakeLock.request("screen");
      } catch {
        this.wake = null;
      }
    }
  }

  applyLive(settings: RecordSettings) {
    if (!this.hpf || !this.rumble || !this.wind || !this.gain || !this.limiter || !this.dryGain || !this.fxGain) {
      return;
    }
    const now = this.ctx.currentTime;
    this.hpf.frequency.setTargetAtTime(settings.hpf || 20, now, 0.02);
    this.hpf.Q.value = 0.7;
    this.rumble.frequency.setTargetAtTime(settings.rumble ? 40 : 20, now, 0.02);
    this.wind.frequency.setTargetAtTime(settings.wind ? 180 : 20, now, 0.02);
    this.wind.Q.value = 0.7;
    const g = dbToGain(settings.inputGainDb) * (settings.phaseInvert ? -1 : 1);
    this.gain.gain.setTargetAtTime(g, now, 0.03);
    this.limiter.threshold.setTargetAtTime(settings.limiter ? -2 : 0, now, 0.02);
    this.limiter.ratio.setTargetAtTime(settings.limiter ? 20 : 1, now, 0.02);
    this.gateOn = settings.gate;
    this.rnnoiseOn = settings.rnnoise;
    void this.ensureDenoise(settings.rnnoise);
    this.gateThresh = settings.gateThreshold;
    this.bitrate = settings.bitrate;
    this.format = settings.format;

    const mon = settings.monitor ? settings.monitorGain : 0;
    const ducked = settings.speakerProtect ? mon * 0.18 : mon;
    const dry = settings.monitorPath === "fx" ? 0 : ducked;
    const fx = settings.monitorPath === "dry" ? 0 : ducked;
    this.dryGain.gain.setTargetAtTime(dry, now, 0.03);
    this.fxGain.gain.setTargetAtTime(fx, now, 0.03);

    const prerollN = Math.floor(this.sampleRate * Math.max(0.05, settings.preroll || 0.05));
    if (this.rings[0].filled === 0) {
      this.rings[0].reset(prerollN);
      this.rings[1].reset(prerollN);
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
    this.take = [[], []];
    this.markers = [];
    this.paused = false;
    this.pausedMs = 0;
    const pre0 = this.rings[0].dump();
    const pre1 = this.rings[1].dump();
    if (settings.preroll > 0 && pre0.length) {
      this.take[0]!.push(pre0);
      if (this.channels > 1) this.take[1]!.push(pre1.length ? pre1 : pre0);
    }
    this.capturing = true;
    this.startedAt = performance.now();
    this.format = settings.format;
    this.bitrate = settings.bitrate;

    const mime = pickMime(settings.format);
    if (settings.format !== "wav" && settings.format !== "mp3" && this.dest && typeof MediaRecorder !== "undefined") {
      this.recChunks = [];
      try {
        this.recorder = new MediaRecorder(this.dest.stream, {
          ...(mime ? { mimeType: mime } : {}),
          audioBitsPerSecond: settings.bitrate * 1000,
        });
        this.recorder.ondataavailable = (e) => {
          if (e.data.size) this.recChunks.push(e.data);
        };
        this.recorder.start(120);
      } catch {
        this.recorder = null;
      }
    }
    if (settings.metronome) this.startClicks(settings.bpm);
  }

  pause() {
    if (!this.capturing || this.paused) return;
    this.paused = true;
    this.pauseAt = performance.now();
    try {
      this.recorder?.pause();
    } catch {
      /* */
    }
  }

  resume() {
    if (!this.paused) return;
    this.pausedMs += performance.now() - this.pauseAt;
    this.paused = false;
    try {
      this.recorder?.resume();
    } catch {
      /* */
    }
  }

  addMarker() {
    if (!this.capturing) return;
    this.markers.push(Number(this.elapsed().toFixed(2)));
  }

  meters() {
    const a = this.analyserTime;
    if (!a) return { peak: 0, hold: this.peakHold, clip: this.clipped, lufs: -70 };
    const data = new Uint8Array(a.fftSize);
    a.getByteTimeDomainData(data as Uint8Array<ArrayBuffer>);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i]! - 128) / 128;
      peak = Math.max(peak, Math.abs(v));
      sum += v * v;
    }
    const rms = Math.sqrt(sum / data.length);
    if (peak > this.peakHold || performance.now() > this.holdUntil) {
      this.peakHold = peak;
      this.holdUntil = performance.now() + 1200;
    }
    if (peak > 0.98) this.clipped = true;
    const lufs = 20 * Math.log10(rms + 1e-8) - 0.691;
    return { peak, hold: this.peakHold, clip: this.clipped, lufs };
  }

  getTimeData(target: Uint8Array) {
    this.analyserTime?.getByteTimeDomainData(target as Uint8Array<ArrayBuffer>);
  }

  getFreqData(target: Uint8Array) {
    this.analyserFreq?.getByteFrequencyData(target as Uint8Array<ArrayBuffer>);
  }

  analyserSize() {
    return this.analyserFreq?.frequencyBinCount ?? 1024;
  }

  async finish(): Promise<{ buffer: AudioBuffer; blob: Blob; mime: string; markers: number[] }> {
    this.capturing = false;
    this.stopClicks();
    const rec = this.recorder;
    let recBlob: Blob | null = null;
    if (rec) {
      recBlob = await new Promise<Blob>((resolve) => {
        rec.onstop = () => resolve(new Blob(this.recChunks, { type: rec.mimeType || "audio/webm" }));
        try {
          if (rec.state !== "inactive") rec.stop();
          else resolve(new Blob(this.recChunks, { type: rec.mimeType || "audio/webm" }));
        } catch {
          resolve(new Blob());
        }
      });
      this.recorder = null;
    }

    let buffer = this.buildBuffer();
    if (this.rnnoiseOn && this.sampleRate !== 48000) {
      const { denoiseBuffer } = await import("./rnnoise");
      buffer = await denoiseBuffer(buffer);
    }
    let blob: Blob;
    let mime: string;
    if (this.format === "wav" || this.format === "mp3" || !recBlob || recBlob.size < 64) {
      blob = encodeWav(buffer);
      mime = "audio/wav";
    } else {
      blob = recBlob;
      mime = recBlob.type || "audio/webm";
    }
    return { buffer, blob, mime, markers: [...this.markers] };
  }

  async close() {
    this.capturing = false;
    this.paused = false;
    this.stopClicks();
    try {
      this.recorder?.stop();
    } catch {
      /* */
    }
    this.recorder = null;
    this.proc?.disconnect();
    this.proc = null;
    this.source?.disconnect();
    this.hpf?.disconnect();
    this.rumble?.disconnect();
    this.wind?.disconnect();
    this.gain?.disconnect();
    this.limiter?.disconnect();
    this.analyserTime?.disconnect();
    this.analyserFreq?.disconnect();
    this.dryGain?.disconnect();
    this.fxGain?.disconnect();
    this.dest?.disconnect();
    this.mute?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source = null;
    try {
      await this.wake?.release();
    } catch {
      /* */
    }
    this.wake = null;
    this.denoise?.destroy();
    this.denoise = null;
  }

  private async ensureDenoise(on: boolean) {
    if (!on) return;
    if (this.denoise) return;
    try {
      this.denoise = await createRnnoiseProcessor();
    } catch {
      this.denoise = null;
      this.rnnoiseOn = false;
    }
  }

  private buildBuffer(): AudioBuffer {
    const chunks = this.take[0] ?? [];
    const length = chunks.reduce((n, c) => n + c.length, 0) || 1;
    const buffer = this.ctx.createBuffer(this.channels, length, this.sampleRate);
    for (let c = 0; c < this.channels; c++) {
      const dst = buffer.getChannelData(c);
      let o = 0;
      const list = this.take[c]!.length ? this.take[c]! : this.take[0]!;
      for (const block of list) {
        dst.set(block, o);
        o += block.length;
      }
    }
    return buffer;
  }
}
