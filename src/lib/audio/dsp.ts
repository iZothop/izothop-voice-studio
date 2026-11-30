function resonator(
  data: Float32Array,
  freq: number,
  q: number,
  sampleRate: number,
) {
  const r = Math.exp(-Math.PI * freq / (q * sampleRate));
  const theta = (2 * Math.PI * freq) / sampleRate;
  const a1 = 2 * r * Math.cos(theta);
  const a2 = -(r * r);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const y = data[i]! + a1 * y1 + a2 * y2;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
}

function glottalPulse(phase: number): number {
  const t = phase % 1;
  if (t < 0.4) {
    const x = t / 0.4;
    return x * x * (3 - 2 * x) * 0.9;
  }
  const x = (t - 0.4) / 0.6;
  return (1 - x) * (1 - x) * 0.9 * Math.exp(-3 * x);
}

export function generateDemoVoice(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const duration = 3.6;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const notes = [220, 261.63, 329.63, 392, 329.63, 261.63, 220];
  const vowels = [
    { f1: 730, f2: 1090, f3: 2440 },
    { f1: 530, f2: 1840, f3: 2480 },
    { f1: 270, f2: 2290, f3: 3010 },
    { f1: 570, f2: 840, f3: 2410 },
    { f1: 300, f2: 870, f3: 2240 },
    { f1: 530, f2: 1840, f3: 2480 },
    { f1: 730, f2: 1090, f3: 2440 },
  ];

  const raw = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const idx = Math.min(notes.length - 1, Math.floor((t / duration) * notes.length));
    const f0 = notes[idx]!;
    const vibrato = 1 + 0.012 * Math.sin(2 * Math.PI * 5.2 * t);
    phase += (f0 * vibrato) / sampleRate;
    const breath = (Math.random() * 2 - 1) * 0.04;
    raw[i] = glottalPulse(phase) + breath;
  }

  const filtered = new Float32Array(raw);
  const hop = Math.floor(length / vowels.length);
  for (let s = 0; s < vowels.length; s++) {
    const start = s * hop;
    const end = s === vowels.length - 1 ? length : (s + 1) * hop;
    const slice = filtered.subarray(start, end);
    const v = vowels[s]!;
    resonator(slice, v.f1, 8, sampleRate);
    resonator(slice, v.f2, 10, sampleRate);
    resonator(slice, v.f3, 12, sampleRate);
  }

  let peak = 0.001;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(filtered[i]!));
  const g = 0.22 / peak;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.04) * Math.min(1, (duration - t) / 0.12);
    const sample = filtered[i]! * g * env;
    left[i] = sample;
    const delayed = filtered[Math.max(0, i - 42)]! * g * env;
    right[i] = sample * 0.92 + delayed * 0.08;
  }
  return buffer;
}

export function peakOf(buffer: AudioBuffer): number {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]!));
  }
  return peak;
}

export function floatTo16(data: Float32Array): Int16Array {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]!));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export function generateImpulse(sampleRate: number, size: number, decay: number): AudioBuffer {
  const seconds = 0.35 + size * 2.4;
  const length = Math.max(32, Math.floor(sampleRate * seconds));
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const exp = 1.4 + decay * 4;
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, exp);
    }
  }
  return buffer;
}

export function makeSaturationCurve(amount: number): Float32Array {
  const n = 1024;
  const curve = new Float32Array(n);
  const k = Math.max(0, amount) * 8;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = k > 0.001 ? Math.tanh(x * (1 + k)) / Math.tanh(1 + k) : x;
  }
  return curve;
}

export function rmsOf(buffer: AudioBuffer): number {
  let sum = 0;
  let n = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const s = data[i]!;
      sum += s * s;
      n++;
    }
  }
  return n ? Math.sqrt(sum / n) : 0;
}

export function copyBuffer(buffer: AudioBuffer): AudioBuffer {
  const ctx = new OfflineAudioContext(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate,
  );
  const out = ctx.createBuffer(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate,
  );
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.copyToChannel(buffer.getChannelData(ch), ch);
  }
  return out;
}

export function trimSilenceWithOffset(
  buffer: AudioBuffer,
  threshold = 0.008,
): { buffer: AudioBuffer; startSec: number } {
  const ch0 = buffer.getChannelData(0);
  let start = 0;
  let end = ch0.length - 1;
  while (start < end && Math.abs(ch0[start]!) < threshold) start++;
  while (end > start && Math.abs(ch0[end]!) < threshold) end--;
  const pad = Math.floor(buffer.sampleRate * 0.04);
  start = Math.max(0, start - pad);
  end = Math.min(ch0.length - 1, end + pad);
  const length = Math.max(1, end - start + 1);
  const ctx = new OfflineAudioContext(
    buffer.numberOfChannels,
    length,
    buffer.sampleRate,
  );
  const trimmed = ctx.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch).subarray(start, end + 1);
    trimmed.getChannelData(ch).set(src);
  }
  return { buffer: trimmed, startSec: start / buffer.sampleRate };
}

export function trimSilence(buffer: AudioBuffer, threshold = 0.008): AudioBuffer {
  return trimSilenceWithOffset(buffer, threshold).buffer;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function normalizeBuffer(buffer: AudioBuffer, target = 0.89): AudioBuffer {
  const peak = peakOf(buffer);
  if (peak < 0.001) return buffer;
  const g = target / peak;
  const ctx = new OfflineAudioContext(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate,
  );
  const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0; i < src.length; i++) dst[i] = src[i]! * g;
  }
  return out;
}

export function spliceBuffer(
  base: AudioBuffer,
  insert: AudioBuffer,
  atSec: number,
): AudioBuffer {
  const sr = base.sampleRate;
  const at = Math.max(0, Math.min(base.length, Math.floor(atSec * sr)));
  const total = Math.max(base.length, at + insert.length);
  const channels = Math.max(base.numberOfChannels, insert.numberOfChannels);
  const ctx = new OfflineAudioContext(channels, total, sr);
  const out = ctx.createBuffer(channels, total, sr);
  for (let ch = 0; ch < channels; ch++) {
    const dst = out.getChannelData(ch);
    const baseCh = base.getChannelData(Math.min(ch, base.numberOfChannels - 1));
    dst.set(baseCh);
    const insCh = insert.getChannelData(Math.min(ch, insert.numberOfChannels - 1));
    dst.set(insCh, at);
  }
  return out;
}

export function fadeBuffer(buffer: AudioBuffer, fadeIn = 0, fadeOut = 0): AudioBuffer {
  if (fadeIn <= 0 && fadeOut <= 0) return buffer;
  const out = copyBuffer(buffer);
  const sr = buffer.sampleRate;
  const nIn = Math.min(out.length, Math.floor(Math.max(0, fadeIn) * sr));
  const nOut = Math.min(out.length, Math.floor(Math.max(0, fadeOut) * sr));
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const d = out.getChannelData(ch);
    for (let i = 0; i < nIn; i++) d[i]! *= i / nIn;
    for (let i = 0; i < nOut; i++) {
      const idx = out.length - nOut + i;
      d[idx]! *= 1 - i / nOut;
    }
  }
  return out;
}
