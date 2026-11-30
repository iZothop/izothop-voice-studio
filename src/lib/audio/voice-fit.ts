import { EQ_BANDS, defaultEq, type EqState } from "./types";
import { measureLoudness } from "./lufs";

function bandEnergy(samples: Float32Array, sr: number, freq: number): number {
  const n = samples.length;
  const omega = (2 * Math.PI * freq) / sr;
  let cos = 0;
  let sin = 0;
  for (let i = 0; i < n; i++) {
    const s = samples[i]!;
    cos += s * Math.cos(omega * i);
    sin += s * Math.sin(omega * i);
  }
  const win = n / sr;
  return Math.sqrt((cos * cos + sin * sin) / Math.max(1, win * sr));
}

function rms(samples: Float32Array): number {
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i]! * samples[i]!;
  return Math.sqrt(s / Math.max(1, samples.length));
}

function peak(samples: Float32Array): number {
  let p = 0;
  for (let i = 0; i < samples.length; i++) p = Math.max(p, Math.abs(samples[i]!));
  return p;
}

/** Target relative energy (speech-shaped), log-ish, centered at 1 kHz. */
const TARGET: number[] = [0.18, 0.28, 0.55, 0.85, 1.0, 1.05, 0.95, 0.75, 0.45, 0.28];

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}

export type VoiceFitReport = {
  lufs: number;
  truePeakDb: number;
  crestDb: number;
  duration: number;
  bands: number[];
  patch: Partial<EqState>;
};

export function fitMyVoice(buffer: AudioBuffer): VoiceFitReport {
  const ch0 = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const hop = Math.max(1, Math.floor(ch0.length / Math.min(ch0.length, sr * 20)));
  const slim = hop === 1 ? ch0 : (() => {
    const out = new Float32Array(Math.ceil(ch0.length / hop));
    let o = 0;
    for (let i = 0; i < ch0.length; i += hop) out[o++] = ch0[i]!;
    return out.subarray(0, o);
  })();
  const slimSr = sr / hop;
  const energies = EQ_BANDS.map((b) => bandEnergy(slim, slimSr, b.freq) + 1e-8);
  const mid = energies[5] ?? 1; // 1k
  const rel = energies.map((e) => e / mid);
  const bands = rel.map((r, i) => {
    const target = TARGET[i] ?? 1;
    const db = 20 * Math.log10(target / r);
    return Number(clamp(db, -8, 8).toFixed(1));
  });
  // tame extremes: keep a gentle curve
  const smooth = bands.map((v, i) => {
    const a = bands[i - 1] ?? v;
    const c = bands[i + 1] ?? v;
    return Number(clamp((a + v * 2 + c) / 4, -6, 6).toFixed(1));
  });

  const loud = measureLoudness(buffer);
  const r = rms(ch0);
  const p = peak(ch0);
  const crestDb = 20 * Math.log10((p + 1e-8) / (r + 1e-8));

  const lowRumble = (rel[0]! + rel[1]!) / 2;
  const lowShelf = Number(clamp(20 * Math.log10(0.22 / Math.max(lowRumble, 0.05)), -6, 2).toFixed(1));
  const presence = Number(clamp(((smooth[6] ?? 0) + (smooth[7] ?? 0)) / 2, -3, 4).toFixed(1));
  const air = Number(clamp(((smooth[8] ?? 0) + (smooth[9] ?? 0)) / 2, -4, 3).toFixed(1));

  const compressorOn = crestDb > 12;
  const makeup = loud.lufs < -20 ? Number(clamp((-16 - loud.lufs) * 0.5, 0, 8).toFixed(1)) : 0;

  const patch: Partial<EqState> = {
    bands: smooth,
    lowShelf,
    highShelf: air * 0.5,
    presence,
    air,
    compressor: {
      enabled: compressorOn,
      threshold: compressorOn ? -18 : -18,
      ratio: compressorOn ? (crestDb > 16 ? 4 : 3) : 4,
      attack: 12,
      release: 140,
      makeup,
    },
    limiter: true,
    normalize: loud.lufs < -22 || loud.lufs > -12,
    loudnessTarget: -16,
    outputGain: 0,
  };
  void defaultEq;
  return {
    lufs: loud.lufs,
    truePeakDb: loud.truePeakDb,
    crestDb,
    duration: buffer.duration,
    bands: smooth,
    patch,
  };
}
