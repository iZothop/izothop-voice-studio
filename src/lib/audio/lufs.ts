/** ITU-R BS.1770-4 integrated loudness and Annex 2 true-peak. */

const BLOCK_SEC = 0.4;
const HOP_SEC = 0.1;
const ABS_GATE_LUFS = -70;
const REL_GATE_LU = 10;
const PRE_F0 = 1681.974450955533;
const PRE_G = 3.999843853973347;
const PRE_Q = 0.7071752369554196;
const HP_F0 = 38.13547087602444;
const HP_Q = 0.5003270373238773;

export const TRUE_PEAK_LIMIT_DB = -1;

export type LoudnessTargetId = "podcast" | "youtube" | "telegram" | "custom";

export const LOUDNESS_TARGETS: {
  id: LoudnessTargetId;
  label: string;
  lufs: number;
}[] = [
  { id: "podcast", label: "Подкаст", lufs: -16 },
  { id: "youtube", label: "YouTube / Соцсети", lufs: -14 },
  { id: "telegram", label: "Telegram", lufs: -16 },
  { id: "custom", label: "Свой", lufs: -16 },
];

export interface LoudnessReport {
  lufs: number;
  truePeakDb: number;
  gated: boolean;
}

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function kWeightFilters(fs: number): { pre: Biquad; hp: Biquad } {
  const K = Math.tan((Math.PI * PRE_F0) / fs);
  const Vh = Math.pow(10, PRE_G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / PRE_Q + K * K;
  const pre: Biquad = {
    b0: (Vh + (Vb * K) / PRE_Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / PRE_Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / PRE_Q + K * K) / a0,
    x1: 0,
    x2: 0,
    y1: 0,
    y2: 0,
  };
  const Kh = Math.tan((Math.PI * HP_F0) / fs);
  a0 = 1 + Kh / HP_Q + Kh * Kh;
  const hp: Biquad = {
    b0: 1 / a0,
    b1: -2 / a0,
    b2: 1 / a0,
    a1: (2 * (Kh * Kh - 1)) / a0,
    a2: (1 - Kh / HP_Q + Kh * Kh) / a0,
    x1: 0,
    x2: 0,
    y1: 0,
    y2: 0,
  };
  return { pre, hp };
}

function tick(f: Biquad, x: number): number {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1;
  f.x1 = x;
  f.y2 = f.y1;
  f.y1 = y;
  return y;
}

function kWeight(input: Float32Array, fs: number): Float32Array {
  const { pre, hp } = kWeightFilters(fs);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    out[i] = tick(hp, tick(pre, input[i]!));
  }
  return out;
}

function channelWeight(ch: number, n: number): number {
  if (n <= 3) return 1;
  if (n === 6 && ch === 3) return 0;
  if (ch >= 3) return 1.41;
  return 1;
}

function energyToLufs(energy: number): number {
  if (!(energy > 0)) return Number.NEGATIVE_INFINITY;
  return -0.691 + 10 * Math.log10(energy);
}

const TP_PHASES = 4;
const TP_TAPS = 12;
const TP_COEFFS = buildTruePeakFir();

function buildTruePeakFir(): Float32Array[] {
  const n = TP_TAPS * TP_PHASES;
  const mid = (n - 1) / 2;
  const raw = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - mid;
    const sinc =
      x === 0 ? 1 : Math.sin((Math.PI * x) / TP_PHASES) / ((Math.PI * x) / TP_PHASES);
    const w =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) +
      0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    raw[i] = sinc * w;
    sum += raw[i]!;
  }
  const scale = TP_PHASES / sum;
  const phases: Float32Array[] = [];
  for (let p = 0; p < TP_PHASES; p++) {
    const c = new Float32Array(TP_TAPS);
    for (let t = 0; t < TP_TAPS; t++) {
      c[t] = raw[t * TP_PHASES + p]! * scale;
    }
    phases.push(c);
  }
  return phases;
}

export function measureTruePeakChannels(
  channels: ArrayLike<number>[],
): number {
  let peak = 0;
  const half = Math.floor(TP_TAPS / 2);
  for (const src of channels) {
    const n = src.length;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(src[i]!);
      if (a > peak) peak = a;
      for (let p = 0; p < TP_PHASES; p++) {
        const taps = TP_COEFFS[p]!;
        let acc = 0;
        for (let t = 0; t < TP_TAPS; t++) {
          const idx = i + t - half;
          if (idx >= 0 && idx < n) acc += src[idx]! * taps[t]!;
        }
        const v = Math.abs(acc);
        if (v > peak) peak = v;
      }
    }
  }
  return peak;
}

export function measureLoudnessChannels(
  channels: ArrayLike<number>[],
  sampleRate: number,
): LoudnessReport {
  const nch = channels.length;
  const length = nch > 0 ? channels[0]!.length : 0;
  const weighted: Float32Array[] = [];
  const weights: number[] = [];
  for (let ch = 0; ch < nch; ch++) {
    const copy =
      channels[ch] instanceof Float32Array
        ? (channels[ch] as Float32Array)
        : Float32Array.from(channels[ch] as ArrayLike<number>);
    weighted.push(kWeight(copy, sampleRate));
    weights.push(channelWeight(ch, nch));
  }

  const block = Math.max(1, Math.round(sampleRate * BLOCK_SEC));
  const hop = Math.max(1, Math.round(sampleRate * HOP_SEC));
  const energies: number[] = [];
  if (length > 0) {
    const lastStart = length <= block ? 0 : length - block;
    for (let start = 0; start <= lastStart; start += hop) {
      const end = Math.min(length, start + block);
      const count = end - start;
      if (count <= 0) break;
      let energy = 0;
      for (let ch = 0; ch < nch; ch++) {
        const data = weighted[ch]!;
        let acc = 0;
        for (let i = start; i < end; i++) {
          const s = data[i]!;
          acc += s * s;
        }
        energy += weights[ch]! * (acc / count);
      }
      energies.push(energy);
      if (length <= block) break;
    }
  }

  const aboveAbs: number[] = [];
  for (const e of energies) {
    if (energyToLufs(e) >= ABS_GATE_LUFS) aboveAbs.push(e);
  }
  let gated = false;
  let used = aboveAbs;
  if (aboveAbs.length > 0) {
    const absMean = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
    const relThresh = energyToLufs(absMean) - REL_GATE_LU;
    const aboveRel = aboveAbs.filter((e) => energyToLufs(e) >= relThresh);
    if (aboveRel.length > 0) {
      used = aboveRel;
      gated = aboveRel.length < energies.length;
    }
  }
  const mean =
    used.length > 0 ? used.reduce((a, b) => a + b, 0) / used.length : 0;
  const lufs = used.length > 0 ? energyToLufs(mean) : Number.NEGATIVE_INFINITY;
  const tp = measureTruePeakChannels(channels);
  const truePeakDb = tp > 0 ? 20 * Math.log10(tp) : Number.NEGATIVE_INFINITY;
  return { lufs, truePeakDb, gated };
}

export function measureLoudness(buffer: AudioBuffer): LoudnessReport {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }
  return measureLoudnessChannels(channels, buffer.sampleRate);
}

export function formatLufs(lufs: number): string {
  if (!Number.isFinite(lufs)) return "— LUFS";
  return `${lufs.toFixed(1)} LUFS`;
}

export function formatTruePeak(db: number): string {
  if (!Number.isFinite(db)) return "— dBTP";
  return `${db.toFixed(1)} dBTP`;
}

export function applyGain(buffer: AudioBuffer, gain: number): AudioBuffer {
  const ctx = new OfflineAudioContext(
    buffer.numberOfChannels,
    Math.max(1, buffer.length),
    buffer.sampleRate,
  );
  const out = ctx.createBuffer(
    buffer.numberOfChannels,
    Math.max(1, buffer.length),
    buffer.sampleRate,
  );
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    if (gain === 1) dst.set(src);
    else {
      for (let i = 0; i < src.length; i++) dst[i] = src[i]! * gain;
    }
  }
  return out;
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function normalizeLoudness(
  buffer: AudioBuffer,
  targetLufs: number,
  truePeakLimitDb: number = TRUE_PEAK_LIMIT_DB,
): { buffer: AudioBuffer; before: LoudnessReport; after: LoudnessReport } {
  const before = measureLoudness(buffer);
  let gain = 1;
  if (Number.isFinite(before.lufs) && before.lufs > ABS_GATE_LUFS) {
    gain *= dbToGain(targetLufs - before.lufs);
  }
  if (Number.isFinite(before.truePeakDb)) {
    const projected = before.truePeakDb + 20 * Math.log10(gain);
    if (projected > truePeakLimitDb) {
      gain *= dbToGain(truePeakLimitDb - projected);
    }
  }
  const out = gain === 1 ? applyGain(buffer, 1) : applyGain(buffer, gain);
  const after = measureLoudness(out);
  return { buffer: out, before, after };
}
