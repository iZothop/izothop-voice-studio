import {
  dbToGain,
  generateImpulse,
  makeSaturationCurve,
} from "./dsp";
import { EQ_BANDS, type EqState } from "./types";
import { CaptureSession } from "./capture";
import { NativeCaptureSession, isNativeRecordAvailable } from "./native-capture";
import type { LaunchAction } from "@/lib/native/sonara-record";
import type { StoppedEvent } from "@/lib/native/sonara-record";
import type { RecordSettings } from "./record-settings";
import { normalizeLoudness } from "./lufs";

type Graph = {
  input: GainNode;
  dry: GainNode;
  wet: GainNode;
  output: GainNode;
  master: GainNode;
  analyserFreq: AnalyserNode;
  analyserTime: AnalyserNode;
  eq: BiquadFilterNode[];
  lowShelf: BiquadFilterNode;
  highShelf: BiquadFilterNode;
  presence: BiquadFilterNode;
  air: BiquadFilterNode;
  formant: BiquadFilterNode[];
  compressor: DynamicsCompressorNode;
  compMakeup: GainNode;
  deesser: BiquadFilterNode;
  saturator: WaveShaperNode;
  delay: DelayNode;
  delayGain: GainNode;
  delayFeedback: GainNode;
  convolver: ConvolverNode;
  reverbGain: GainNode;
  widthDelay: DelayNode;
  widthGain: GainNode;
  limiter: DynamicsCompressorNode;
  gate: GainNode;
};

export type EngineStatus = "idle" | "playing" | "paused" | "recording";

function ramp(param: AudioParam, value: number, now: number, seconds = 0.02) {
  try {
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + seconds);
  } catch {
    param.value = value;
  }
}

const FORMANT_BASE = [
  { freq: 500, q: 5 },
  { freq: 1500, q: 6 },
  { freq: 2500, q: 6 },
];

export class VoiceEngine {
  ctx: AudioContext | null = null;
  private graph: Graph | null = null;
  private source: AudioBufferSourceNode | null = null;
  buffer: AudioBuffer | null = null;
  private startedAt = 0;
  private pausedAt = 0;
  private pauseOffset = 0;
  status: EngineStatus = "idle";
  loop = false;
  private eq: EqState | null = null;
  private monitor = false;
  onEnded: (() => void) | null = null;
  private gateRaf = 0;
  private lastIrKey = "";
  private playRate = 1;
  private lastWarmth = -1;
  private capture: CaptureSession | NativeCaptureSession | null = null;
  private nativeStopHandler: ((ev: StoppedEvent) => void) | null = null;
  private bedSource: AudioBufferSourceNode | null = null;
  private bedGain: GainNode | null = null;
  private bedOffset = 0;
  private bedStartedAt = 0;

  setLoop(on: boolean) {
    this.loop = on;
    if (this.source) this.source.loop = on;
  }

  async ensure(): Promise<AudioContext> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.graph = this.buildGraph(this.ctx);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private buildGraph(ctx: AudioContext): Graph {
    const input = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const output = ctx.createGain();
    const master = ctx.createGain();
    const gate = ctx.createGain();

    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 120;

    const eq: BiquadFilterNode[] = EQ_BANDS.map((b) => {
      const f = ctx.createBiquadFilter();
      f.type = "peaking";
      f.frequency.value = b.freq;
      f.Q.value = 1.15;
      f.gain.value = 0;
      return f;
    });

    const highShelf = ctx.createBiquadFilter();
    highShelf.type = "highshelf";
    highShelf.frequency.value = 9000;

    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 3500;
    presence.Q.value = 1.1;

    const air = ctx.createBiquadFilter();
    air.type = "highshelf";
    air.frequency.value = 11000;

    const formant = FORMANT_BASE.map((b) => {
      const f = ctx.createBiquadFilter();
      f.type = "peaking";
      f.frequency.value = b.freq;
      f.Q.value = b.q;
      f.gain.value = 0;
      return f;
    });

    const deesser = ctx.createBiquadFilter();
    deesser.type = "peaking";
    deesser.frequency.value = 7200;
    deesser.Q.value = 2.4;
    deesser.gain.value = 0;

    const compressor = ctx.createDynamicsCompressor();
    const compMakeup = ctx.createGain();

    const saturator = ctx.createWaveShaper();
    saturator.curve = makeSaturationCurve(0) as Float32Array<ArrayBuffer>;
    saturator.oversample = "2x";

    const delay = ctx.createDelay(1.5);
    const delayGain = ctx.createGain();
    const delayFeedback = ctx.createGain();
    delayGain.gain.value = 0;
    delayFeedback.gain.value = 0;
    delay.connect(delayFeedback);
    delayFeedback.connect(delay);
    delay.connect(delayGain);

    const convolver = ctx.createConvolver();
    convolver.normalize = true;
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0;

    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const widthDelay = ctx.createDelay(0.04);
    const widthGain = ctx.createGain();
    widthGain.gain.value = 1;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.08;

    const analyserFreq = ctx.createAnalyser();
    analyserFreq.fftSize = 2048;
    analyserFreq.smoothingTimeConstant = 0.72;
    const analyserTime = ctx.createAnalyser();
    analyserTime.fftSize = 2048;

    let node: AudioNode = input;
    const chain: AudioNode[] = [
      gate,
      lowShelf,
      ...eq,
      highShelf,
      ...formant,
      presence,
      air,
      deesser,
      compressor,
      compMakeup,
      saturator,
    ];
    for (const next of chain) {
      node.connect(next);
      node = next;
    }

    node.connect(dry);
    node.connect(delay);
    node.connect(convolver);
    convolver.connect(reverbGain);
    delayGain.connect(wet);
    reverbGain.connect(wet);
    dry.connect(output);
    wet.connect(output);

    output.connect(splitter);
    splitter.connect(merger, 0, 0);
    splitter.connect(widthDelay, 1);
    widthDelay.connect(widthGain);
    widthGain.connect(merger, 0, 1);
    merger.connect(limiter);
    limiter.connect(master);
    master.connect(analyserFreq);
    master.connect(analyserTime);
    master.connect(ctx.destination);

    return {
      input,
      dry,
      wet,
      output,
      master,
      analyserFreq,
      analyserTime,
      eq,
      lowShelf,
      highShelf,
      presence,
      air,
      formant,
      compressor,
      compMakeup,
      deesser,
      saturator,
      delay,
      delayGain,
      delayFeedback,
      convolver,
      reverbGain,
      widthDelay,
      widthGain,
      limiter,
      gate,
    };
  }

  applyEq(eq: EqState) {
    this.eq = eq;
    const g = this.graph;
    const ctx = this.ctx;
    if (!g || !ctx) return;
    const now = ctx.currentTime;
    const bypass = eq.bypass;

    eq.bands.forEach((gain, i) => {
      const node = g.eq[i];
      if (node) ramp(node.gain, bypass ? 0 : gain, now);
    });
    ramp(g.lowShelf.gain, bypass ? 0 : eq.lowShelf, now);
    ramp(g.highShelf.gain, bypass ? 0 : eq.highShelf, now);
    ramp(g.presence.gain, bypass ? 0 : eq.presence, now);
    ramp(g.air.gain, bypass ? 0 : eq.air, now);

    const formantShift = bypass ? 0 : eq.formant;
    g.formant.forEach((f, i) => {
      const base = FORMANT_BASE[i]!;
      const freq = base.freq * Math.pow(2, formantShift / 12);
      ramp(f.frequency, Math.min(16000, Math.max(80, freq)), now, 0.03);
      ramp(f.gain, formantShift === 0 ? 0 : 5.5, now, 0.03);
    });

    const comp = eq.compressor;
    const compOn = !bypass && comp.enabled;
    ramp(g.compressor.threshold, compOn ? comp.threshold : 0, now);
    ramp(g.compressor.ratio, compOn ? comp.ratio : 1, now);
    ramp(g.compressor.attack, comp.attack / 1000, now);
    ramp(g.compressor.release, comp.release / 1000, now);
    ramp(g.compMakeup.gain, dbToGain(compOn ? comp.makeup : 0), now);

    ramp(
      g.deesser.gain,
      !bypass && eq.deesser.enabled ? -eq.deesser.amount : 0,
      now,
    );

    const warmth = bypass ? 0 : eq.warmth;
    if (warmth !== this.lastWarmth) {
      this.lastWarmth = warmth;
      g.saturator.curve = makeSaturationCurve(warmth) as Float32Array<ArrayBuffer>;
    }

    ramp(g.delay.delayTime, eq.delay.time, now);
    ramp(g.delayGain.gain, bypass ? 0 : eq.delay.mix, now);
    ramp(g.delayFeedback.gain, bypass ? 0 : eq.delay.feedback, now);

    if (!bypass && eq.reverb.mix > 0.001) {
      const irKey = `${eq.reverb.size.toFixed(2)}:${eq.reverb.decay.toFixed(2)}`;
      if (irKey !== this.lastIrKey) {
        this.lastIrKey = irKey;
        g.convolver.buffer = generateImpulse(ctx.sampleRate, eq.reverb.size, eq.reverb.decay);
      }
      ramp(g.reverbGain.gain, eq.reverb.mix, now, 0.03);
    } else {
      ramp(g.reverbGain.gain, 0, now, 0.03);
    }

    const extraWidth = Math.max(0, eq.width - 1);
    ramp(g.widthDelay.delayTime, extraWidth * 0.012, now);
    ramp(g.widthGain.gain, eq.width === 0 ? 0 : Math.min(1.4, eq.width), now);

    ramp(g.master.gain, dbToGain(eq.outputGain), now);

    g.limiter.threshold.value = eq.limiter ? -1.2 : 0;
    g.limiter.ratio.value = eq.limiter ? 20 : 1;

    this.syncPlaybackRate();
    this.tickGate();
  }

  private currentRate(eq = this.eq): number {
    const speed = Math.max(0.35, Math.min(2.5, eq?.speed ?? 1));
    const pitch = eq?.pitch ?? 0;
    return speed * Math.pow(2, pitch / 12);
  }

  private syncPlaybackRate() {
    if (!this.ctx) return;
    const rate = this.currentRate();
    const changed = Math.abs(rate - this.playRate) > 1e-4;
    if (changed && this.status === "playing") {
      this.pauseOffset = this.currentTime();
      this.startedAt = this.ctx.currentTime;
    }
    this.playRate = rate;
    if (this.source && changed) {
      ramp(this.source.playbackRate, rate, this.ctx.currentTime, 0.03);
    }
  }

  private tickGate() {
    if (this.gateRaf) return;
    const loop = () => {
      const g = this.graph;
      const eq = this.eq;
      if (g && eq && this.ctx) {
        const data = new Uint8Array(g.analyserTime.fftSize);
        g.analyserTime.getByteTimeDomainData(data as Uint8Array<ArrayBuffer>);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i]! - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const db = 20 * Math.log10(Math.max(1e-6, rms));
        const open = !eq.gate.enabled || eq.bypass || db > eq.gate.threshold;
        g.gate.gain.setTargetAtTime(open ? 1 : 0.02, this.ctx.currentTime, 0.04);
      }
      this.gateRaf = requestAnimationFrame(loop);
    };
    this.gateRaf = requestAnimationFrame(loop);
  }

  loadBuffer(buffer: AudioBuffer) {
    this.stop();
    this.buffer = buffer;
    this.pauseOffset = 0;
  }

  clearBuffer() {
    this.stop();
    this.buffer = null;
  }

  currentTime(): number {
    if (!this.ctx) return 0;
    const dur = this.buffer?.duration ?? 0;
    if (this.status === "playing") {
      let t = this.pauseOffset + (this.ctx.currentTime - this.startedAt) * this.playRate;
      if (this.loop && dur > 0) {
        t = ((t % dur) + dur) % dur;
      } else {
        t = Math.min(dur, Math.max(0, t));
      }
      return t;
    }
    if (this.status === "paused") return this.pauseOffset;
    return 0;
  }

  async play() {
    await this.ensure();
    if (!this.buffer || !this.graph || !this.ctx) return;
    this.stopSourceOnly();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    const rate = this.currentRate();
    this.playRate = rate;
    src.playbackRate.value = rate;
    src.loop = this.loop;
    src.connect(this.graph.input);
    src.onended = () => {
      if (this.source === src && this.status === "playing" && !this.loop) {
        this.status = "idle";
        this.pauseOffset = 0;
        this.playRate = this.currentRate();
        this.onEnded?.();
      }
    };
    const offset = Math.min(this.pauseOffset, Math.max(0, this.buffer.duration - 0.01));
    src.start(0, offset);
    this.source = src;
    this.startedAt = this.ctx.currentTime;
    this.status = "playing";
  }

  pause() {
    if (this.status !== "playing" || !this.ctx) return;
    this.pauseOffset += this.ctx.currentTime - this.startedAt;
    this.stopSourceOnly();
    this.status = "paused";
  }

  stop() {
    this.stopSourceOnly();
    this.pauseOffset = 0;
    if (this.status !== "recording") this.status = "idle";
  }

  private stopSourceOnly() {
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
      } catch {
        /* already stopped */
      }
      this.source.disconnect();
      this.source = null;
    }
  }

  seek(seconds: number) {
    this.pauseOffset = Math.max(0, seconds);
    if (this.status === "playing") void this.play();
  }

  getFrequencyData(target: Uint8Array) {
    if (this.capture?.open) {
      this.capture.getFreqData(target);
      return;
    }
    this.graph?.analyserFreq.getByteFrequencyData(
      target as Uint8Array<ArrayBuffer>,
    );
  }

  getTimeData(target: Uint8Array) {
    if (this.capture?.open) {
      this.capture.getTimeData(target);
      return;
    }
    this.graph?.analyserTime.getByteTimeDomainData(
      target as Uint8Array<ArrayBuffer>,
    );
  }

  analyserSize(): number {
    if (this.capture?.open) return this.capture.analyserSize();
    return this.graph?.analyserFreq.frequencyBinCount ?? 1024;
  }

  peakLevel(): number {
    if (this.capture?.open) return this.capture.meters().peak;
    const g = this.graph;
    if (!g) return 0;
    const data = new Uint8Array(g.analyserTime.fftSize);
    g.analyserTime.getByteTimeDomainData(data as Uint8Array<ArrayBuffer>);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      peak = Math.max(peak, Math.abs((data[i]! - 128) / 128));
    }
    return peak;
  }

  inputMeters() {
    return this.capture?.meters() ?? { peak: 0, hold: 0, clip: false, lufs: -70 };
  }

  setMonitor(on: boolean) {
    this.monitor = on;
  }

  setOnNativeStop(cb: ((ev: StoppedEvent) => void) | null) {
    this.nativeStopHandler = cb;
  }

  isNativeInput() {
    return this.capture instanceof NativeCaptureSession;
  }

  async attachNativeLaunch(settings: RecordSettings, info?: LaunchAction): Promise<boolean> {
    await this.ensure();
    if (!this.ctx) return false;
    if (!(await isNativeRecordAvailable())) return false;
    if (!(this.capture instanceof NativeCaptureSession)) {
      const native = new NativeCaptureSession(this.ctx);
      native.onExternalStop = (ev) => this.nativeStopHandler?.(ev);
      this.capture = native;
    }
    const session = this.capture as NativeCaptureSession;
    session.onExternalStop = (ev) => this.nativeStopHandler?.(ev);
    const ok = await session.attachRunning(settings, info);
    if (ok && session.isCapturing) this.status = "recording";
    return ok;
  }

  async openInput(settings: RecordSettings) {
    await this.ensure();
    if (!this.ctx || !this.graph) throw new Error("Нет аудиоконтекста");
    if (this.status === "playing") this.pause();
    if (!this.capture) {
      if (await isNativeRecordAvailable()) {
        const native = new NativeCaptureSession(this.ctx);
        native.onExternalStop = (ev) => this.nativeStopHandler?.(ev);
        this.capture = native;
      } else {
        this.capture = new CaptureSession(this.ctx, this.graph.input);
      }
    }
    await this.capture.openMic(settings);
  }

  applyRecordLive(settings: RecordSettings) {
    this.monitor = settings.monitor;
    this.capture?.applyLive(settings);
  }

  beginCapture(settings: RecordSettings) {
    if (!this.capture?.open) throw new Error("Вход не открыт");
    this.capture.beginCapture(settings);
    this.status = "recording";
  }

  startClicks(bpm: number) {
    this.capture?.startClicks(bpm);
  }

  stopClicks() {
    this.capture?.stopClicks();
  }

  pauseRecording() {
    this.capture?.pause();
  }

  resumeRecording() {
    this.capture?.resume();
  }

  recordElapsed(): number {
    return this.capture?.elapsed() ?? 0;
  }

  isRecordPaused(): boolean {
    return this.capture?.isPaused ?? false;
  }

  isCapturing(): boolean {
    return this.capture?.isCapturing ?? false;
  }

  isInputOpen(): boolean {
    return this.capture?.open ?? false;
  }

  addRecordMarker() {
    this.capture?.addMarker();
  }

  recordMarkers(): number[] {
    return this.capture?.markers ?? [];
  }

  async stopRecording(): Promise<{
    blob: Blob;
    buffer: AudioBuffer;
    mime: string;
    markers: number[];
  }> {
    if (!this.capture) throw new Error("Запись не начата");
    const result = await this.capture.finish();
    await this.capture.close();
    this.capture = null;
    this.status = "idle";
    this.stopBedPlayback();
    return result;
  }

  async closeInput() {
    await this.capture?.close();
    this.capture = null;
    if (this.status === "recording") this.status = "idle";
    this.stopBedPlayback();
  }

  startBedPlayback(buffer: AudioBuffer, gain = 0.4, offset = 0) {
    this.stopBedPlayback(false);
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(this.ctx.destination);
    const off = Math.max(0, Math.min(offset, Math.max(0, buffer.duration - 0.01)));
    src.start(0, off);
    this.bedSource = src;
    this.bedGain = g;
    this.bedOffset = off;
    this.bedStartedAt = this.ctx.currentTime;
  }

  pauseBedPlayback() {
    if (!this.bedSource || !this.ctx) return;
    this.bedOffset += this.ctx.currentTime - this.bedStartedAt;
    this.stopBedPlayback(false);
  }

  bedPauseOffset(): number {
    return this.bedOffset;
  }

  stopBedPlayback(resetOffset = true) {
    if (this.bedSource) {
      try {
        this.bedSource.stop();
      } catch {
        /* already stopped */
      }
      try {
        this.bedSource.disconnect();
      } catch {
        /* */
      }
      this.bedSource = null;
    }
    if (this.bedGain) {
      try {
        this.bedGain.disconnect();
      } catch {
        /* */
      }
      this.bedGain = null;
    }
    if (resetOffset) this.bedOffset = 0;
  }

  async decodeBlob(blob: Blob): Promise<AudioBuffer> {
    const ctx = await this.ensure();
    const arr = await blob.arrayBuffer();
    return await ctx.decodeAudioData(arr.slice(0));
  }

  async render(eq: EqState): Promise<AudioBuffer> {
    if (!this.buffer) throw new Error("Нет клипа");
    const srcBuf = this.buffer;
    const speed = Math.max(0.35, Math.min(2.5, eq.speed));
    const pitchRatio = Math.pow(2, eq.pitch / 12);
    const rate = speed * pitchRatio;
    const outDuration = srcBuf.duration / rate + eq.fadeOut + 0.05;
    const sr = srcBuf.sampleRate;
    const frames = Math.max(1, Math.floor(outDuration * sr));
    const offline = new OfflineAudioContext(srcBuf.numberOfChannels, frames, sr);

    const input = offline.createGain();
    const dry = offline.createGain();
    const wet = offline.createGain();
    const output = offline.createGain();
    const master = offline.createGain();

    const lowShelf = offline.createBiquadFilter();
    lowShelf.type = "lowshelf";
    lowShelf.frequency.value = 120;
    lowShelf.gain.value = eq.bypass ? 0 : eq.lowShelf;

    const bands = EQ_BANDS.map((b, i) => {
      const f = offline.createBiquadFilter();
      f.type = "peaking";
      f.frequency.value = b.freq;
      f.Q.value = 1.15;
      f.gain.value = eq.bypass ? 0 : (eq.bands[i] ?? 0);
      return f;
    });
    const highShelf = offline.createBiquadFilter();
    highShelf.type = "highshelf";
    highShelf.frequency.value = 9000;
    highShelf.gain.value = eq.bypass ? 0 : eq.highShelf;
    const presence = offline.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 3500;
    presence.Q.value = 1.1;
    presence.gain.value = eq.bypass ? 0 : eq.presence;
    const air = offline.createBiquadFilter();
    air.type = "highshelf";
    air.frequency.value = 11000;
    air.gain.value = eq.bypass ? 0 : eq.air;
    const formant = FORMANT_BASE.map((b) => {
      const f = offline.createBiquadFilter();
      f.type = "peaking";
      f.frequency.value = Math.min(
        16000,
        Math.max(80, b.freq * Math.pow(2, (eq.bypass ? 0 : eq.formant) / 12)),
      );
      f.Q.value = b.q;
      f.gain.value = eq.bypass || eq.formant === 0 ? 0 : 5.5;
      return f;
    });
    const deesser = offline.createBiquadFilter();
    deesser.type = "peaking";
    deesser.frequency.value = 7200;
    deesser.Q.value = 2.4;
    deesser.gain.value = !eq.bypass && eq.deesser.enabled ? -eq.deesser.amount : 0;

    const compressor = offline.createDynamicsCompressor();
    const compOn = !eq.bypass && eq.compressor.enabled;
    compressor.threshold.value = compOn ? eq.compressor.threshold : 0;
    compressor.ratio.value = compOn ? eq.compressor.ratio : 1;
    compressor.attack.value = eq.compressor.attack / 1000;
    compressor.release.value = eq.compressor.release / 1000;
    const makeup = offline.createGain();
    makeup.gain.value = dbToGain(compOn ? eq.compressor.makeup : 0);

    const saturator = offline.createWaveShaper();
    saturator.curve = makeSaturationCurve(eq.bypass ? 0 : eq.warmth) as Float32Array<ArrayBuffer>;
    saturator.oversample = "2x";

    const delay = offline.createDelay(1.5);
    delay.delayTime.value = eq.delay.time;
    const delayGain = offline.createGain();
    delayGain.gain.value = eq.bypass ? 0 : eq.delay.mix;
    const delayFb = offline.createGain();
    delayFb.gain.value = eq.bypass ? 0 : eq.delay.feedback;
    delay.connect(delayFb);
    delayFb.connect(delay);
    delay.connect(delayGain);

    const convolver = offline.createConvolver();
    convolver.buffer = generateImpulse(sr, eq.reverb.size, eq.reverb.decay);
    const reverbGain = offline.createGain();
    reverbGain.gain.value = eq.bypass ? 0 : eq.reverb.mix;

    const limiter = offline.createDynamicsCompressor();
    limiter.threshold.value = eq.limiter ? -1.2 : 0;
    limiter.knee.value = 0;
    limiter.ratio.value = eq.limiter ? 20 : 1;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.08;

    let node: AudioNode = input;
    for (const next of [
      lowShelf,
      ...bands,
      highShelf,
      ...formant,
      presence,
      air,
      deesser,
      compressor,
      makeup,
      saturator,
    ]) {
      node.connect(next);
      node = next;
    }
    node.connect(dry);
    node.connect(delay);
    node.connect(convolver);
    convolver.connect(reverbGain);
    delayGain.connect(wet);
    reverbGain.connect(wet);
    dry.connect(output);
    wet.connect(output);
    output.connect(limiter);
    limiter.connect(master);
    master.connect(offline.destination);

    const fadeIn = Math.max(0, eq.fadeIn);
    const fadeOut = Math.max(0, eq.fadeOut);
    const dur = srcBuf.duration / rate;
    master.gain.setValueAtTime(0, 0);
    master.gain.linearRampToValueAtTime(dbToGain(eq.outputGain), Math.min(fadeIn, dur * 0.4) || 0.001);
    if (fadeOut > 0) {
      const t0 = Math.max(0, dur - fadeOut);
      master.gain.setValueAtTime(dbToGain(eq.outputGain), t0);
      master.gain.linearRampToValueAtTime(0, dur);
    }

    const src = offline.createBufferSource();
    src.buffer = srcBuf;
    src.playbackRate.value = rate;
    src.connect(input);
    src.start(0);

    let rendered = await offline.startRendering();
    if (eq.normalize) {
      rendered = normalizeLoudness(rendered, eq.loudnessTarget ?? -16).buffer;
    }
    return rendered;
  }
}

let singleton: VoiceEngine | null = null;

export function getEngine(): VoiceEngine {
  if (!singleton) singleton = new VoiceEngine();
  return singleton;
}
