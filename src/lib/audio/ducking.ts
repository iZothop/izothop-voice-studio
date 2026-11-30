import { concatBuffers, resampleBuffer } from "./edit";

export interface DuckSettings {
  depthDb: number;
  attack: number;
  release: number;
  threshold: number;
  musicGain: number;
  voiceGain: number;
}

export const defaultDuckSettings = (): DuckSettings => ({
  depthDb: 12,
  attack: 0.04,
  release: 0.28,
  threshold: 0.02,
  musicGain: 0.35,
  voiceGain: 1,
});

export function sanitizeDuckSettings(raw: unknown): DuckSettings {
  const d = defaultDuckSettings();
  if (!raw || typeof raw !== "object") return d;
  const p = raw as Partial<DuckSettings>;
  const num = (v: unknown, fallback: number, min: number, max: number) => {
    const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    depthDb: num(p.depthDb, d.depthDb, 0, 24),
    attack: num(p.attack, d.attack, 0.005, 1),
    release: num(p.release, d.release, 0.02, 2),
    threshold: num(p.threshold, d.threshold, 0.001, 0.3),
    musicGain: num(p.musicGain, d.musicGain, 0, 1.5),
    voiceGain: num(p.voiceGain, d.voiceGain, 0, 2),
  };
}

function monoAbs(buffer: AudioBuffer): Float32Array {
  const n = buffer.length;
  const out = new Float32Array(n);
  const chs = buffer.numberOfChannels;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (let ch = 0; ch < chs; ch++) {
      const v = Math.abs(buffer.getChannelData(ch)[i]!);
      if (v > peak) peak = v;
    }
    out[i] = peak;
  }
  return out;
}

/** Peak envelope with independent attack / release (seconds). */
export function followEnvelope(
  abs: Float32Array,
  sampleRate: number,
  attack: number,
  release: number,
): Float32Array {
  const atk = Math.exp(-1 / Math.max(1, attack * sampleRate));
  const rel = Math.exp(-1 / Math.max(1, release * sampleRate));
  const out = new Float32Array(abs.length);
  let env = 0;
  for (let i = 0; i < abs.length; i++) {
    const x = abs[i]!;
    const coeff = x > env ? atk : rel;
    env = x + coeff * (env - x);
    out[i] = env;
  }
  return out;
}

export function mixWithDuck(
  voice: AudioBuffer,
  music: AudioBuffer,
  settings: DuckSettings,
): AudioBuffer {
  const sr = voice.sampleRate;
  const bed = music.sampleRate === sr ? music : resampleBuffer(music, sr);
  const length = Math.max(voice.length, bed.length);
  const channels = Math.max(voice.numberOfChannels, bed.numberOfChannels, 1);
  const ctx = new OfflineAudioContext(channels, Math.max(1, length), sr);
  const out = ctx.createBuffer(channels, Math.max(1, length), sr);

  const env = followEnvelope(
    monoAbs(voice),
    sr,
    settings.attack,
    settings.release,
  );
  const duckLin = Math.pow(10, -Math.max(0, settings.depthDb) / 20);
  const thresh = Math.max(1e-5, settings.threshold);
  const musicGain = settings.musicGain;
  const voiceGain = settings.voiceGain;

  for (let ch = 0; ch < channels; ch++) {
    const dst = out.getChannelData(ch);
    const vCh = voice.getChannelData(Math.min(ch, voice.numberOfChannels - 1));
    const mCh = bed.getChannelData(Math.min(ch, bed.numberOfChannels - 1));
    for (let i = 0; i < length; i++) {
      const voiceS = i < vCh.length ? vCh[i]! * voiceGain : 0;
      const amount = i < env.length ? Math.min(1, Math.max(0, (env[i]! - thresh) / (thresh * 4 + 1e-5))) : 0;
      const g = musicGain * (1 + amount * (duckLin - 1));
      const musicS = i < mCh.length ? mCh[i]! * g : 0;
      const s = voiceS + musicS;
      dst[i] = s > 1 ? 1 : s < -1 ? -1 : s;
    }
  }
  return out;
}

/** Unused but keeps the import graph honest if a caller wants to pad. */
export function padTo(buffer: AudioBuffer, length: number): AudioBuffer {
  if (buffer.length >= length) return buffer;
  const rightCtx = new OfflineAudioContext(
    buffer.numberOfChannels,
    1,
    buffer.sampleRate,
  );
  const silence = rightCtx.createBuffer(buffer.numberOfChannels, length - buffer.length, buffer.sampleRate);
  return concatBuffers(buffer, silence);
}
