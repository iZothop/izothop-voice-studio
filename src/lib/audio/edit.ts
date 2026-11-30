import { copyBuffer, fadeBuffer, peakOf, rmsOf } from "./dsp";
import type { Marker } from "./types";
import type { Transcript } from "../voice/transcript";
import type { Chapter } from "./chapters";

function makeOut(
  channels: number,
  length: number,
  sampleRate: number,
): AudioBuffer {
  const ctx = new OfflineAudioContext(channels, Math.max(1, length), sampleRate);
  return ctx.createBuffer(channels, Math.max(1, length), sampleRate);
}

export function secToSample(sec: number, sampleRate: number, length: number): number {
  return Math.max(0, Math.min(length, Math.round(sec * sampleRate)));
}

export function sliceBuffer(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
): AudioBuffer {
  const start = secToSample(Math.min(startSec, endSec), buffer.sampleRate, buffer.length);
  const end = secToSample(Math.max(startSec, endSec), buffer.sampleRate, buffer.length);
  const length = Math.max(1, end - start);
  const out = makeOut(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.getChannelData(ch).set(buffer.getChannelData(ch).subarray(start, start + length));
  }
  return out;
}

export function deleteRegion(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
): AudioBuffer {
  const start = secToSample(Math.min(startSec, endSec), buffer.sampleRate, buffer.length);
  const end = secToSample(Math.max(startSec, endSec), buffer.sampleRate, buffer.length);
  if (end <= start) return copyBuffer(buffer);
  const length = Math.max(1, buffer.length - (end - start));
  const out = makeOut(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    dst.set(src.subarray(0, start), 0);
    dst.set(src.subarray(end), start);
  }
  return out;
}

export function splitBuffer(
  buffer: AudioBuffer,
  atSec: number,
): [AudioBuffer, AudioBuffer] {
  const at = secToSample(atSec, buffer.sampleRate, buffer.length);
  const mid = Math.max(1, Math.min(buffer.length - 1, at));
  return [
    sliceBuffer(buffer, 0, mid / buffer.sampleRate),
    sliceBuffer(buffer, mid / buffer.sampleRate, buffer.duration),
  ];
}

export function resampleChannel(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate) return input;
  if (input.length === 0) return input;
  const outLen = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  const last = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio;
    const i0 = Math.min(last, Math.floor(x));
    const i1 = Math.min(last, i0 + 1);
    const f = x - i0;
    out[i] = input[i0]! * (1 - f) + input[i1]! * f;
  }
  return out;
}

export function resampleBuffer(buffer: AudioBuffer, toRate: number): AudioBuffer {
  if (buffer.sampleRate === toRate) return copyBuffer(buffer);
  const length = Math.max(1, Math.round((buffer.length * toRate) / buffer.sampleRate));
  const out = makeOut(buffer.numberOfChannels, length, toRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.getChannelData(ch).set(resampleChannel(buffer.getChannelData(ch), buffer.sampleRate, toRate));
  }
  return out;
}

export function concatBuffers(a: AudioBuffer, b: AudioBuffer): AudioBuffer {
  const sr = a.sampleRate;
  const right = b.sampleRate === sr ? b : resampleBuffer(b, sr);
  const channels = Math.max(a.numberOfChannels, right.numberOfChannels);
  const length = a.length + right.length;
  const out = makeOut(channels, length, sr);
  for (let ch = 0; ch < channels; ch++) {
    const dst = out.getChannelData(ch);
    const aCh = a.getChannelData(Math.min(ch, a.numberOfChannels - 1));
    const bCh = right.getChannelData(Math.min(ch, right.numberOfChannels - 1));
    dst.set(aCh, 0);
    dst.set(bCh, a.length);
  }
  return out;
}

export function insertAt(dest: AudioBuffer, atSec: number, piece: AudioBuffer): AudioBuffer {
  const src = piece.sampleRate === dest.sampleRate ? piece : resampleBuffer(piece, dest.sampleRate);
  const at = Math.max(0, Math.min(dest.duration, atSec));
  if (at <= 0) return concatBuffers(src, dest);
  if (at >= dest.duration) return concatBuffers(dest, src);
  const left = sliceBuffer(dest, 0, at);
  const right = sliceBuffer(dest, at, dest.duration);
  return concatBuffers(concatBuffers(left, src), right);
}

export function fadeRegion(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  fadeIn: number,
  fadeOut: number,
): AudioBuffer {
  const sliced = sliceBuffer(buffer, startSec, endSec);
  const faded = fadeBuffer(sliced, fadeIn, fadeOut);
  const start = secToSample(Math.min(startSec, endSec), buffer.sampleRate, buffer.length);
  const out = copyBuffer(buffer);
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    out.getChannelData(ch).set(faded.getChannelData(Math.min(ch, faded.numberOfChannels - 1)), start);
  }
  return out;
}


export function deleteRegionWithCrossfade(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  fadeSec = 0.03,
): AudioBuffer {
  const a = Math.min(startSec, endSec);
  const b = Math.max(startSec, endSec);
  if (b <= a + 1e-4) return copyBuffer(buffer);
  const sr = buffer.sampleRate;
  const maxFade = Math.min(a, buffer.duration - b, (b - a) / 2, Math.max(0, fadeSec));
  const fade = secToSample(maxFade, sr, buffer.length);
  if (fade < 2) return deleteRegion(buffer, a, b);
  const start = secToSample(a, sr, buffer.length);
  const end = secToSample(b, sr, buffer.length);
  const length = Math.max(1, buffer.length - (end - start) - fade);
  const out = makeOut(buffer.numberOfChannels, length, sr);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    dst.set(src.subarray(0, start), 0);
    const denom = Math.max(1, fade - 1);
    for (let i = 0; i < fade; i++) {
      const t = i / denom;
      const l = src[start - fade + i] ?? 0;
      const r = src[end + i] ?? 0;
      dst[start - fade + i] = l * (1 - t) + r * t;
    }
    dst.set(src.subarray(end + fade), start);
  }
  return out;
}

export function shortenPause(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  keep = 0.3,
  fadeSec = 0.04,
): AudioBuffer {
  const a = Math.min(startSec, endSec);
  const b = Math.max(startSec, endSec);
  const cutStart = a + Math.max(0.08, keep);
  if (b - cutStart < 0.02) return copyBuffer(buffer);
  return deleteRegionWithCrossfade(buffer, cutStart, b, fadeSec);
}

export function regionRms(buffer: AudioBuffer, startSec: number, endSec: number): number {
  const slice = sliceBuffer(buffer, startSec, endSec);
  return rmsOf(slice);
}

export function scaleToRms(buffer: AudioBuffer, targetRms: number): AudioBuffer {
  const current = rmsOf(buffer);
  if (current < 1e-8 || !Number.isFinite(targetRms) || targetRms <= 0) return copyBuffer(buffer);
  let gain = targetRms / current;
  const peak = peakOf(buffer) * gain;
  if (peak > 0.95) gain *= 0.95 / peak;
  const out = copyBuffer(buffer);
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const d = out.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] = (d[i] ?? 0) * gain;
  }
  return out;
}

export function replaceRegionWithCrossfade(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  insert: AudioBuffer,
  fadeSec = 0.04,
): AudioBuffer {
  const a = Math.max(0, Math.min(startSec, endSec));
  const b = Math.min(buffer.duration, Math.max(startSec, endSec));
  const mid = insert.sampleRate === buffer.sampleRate ? insert : resampleBuffer(insert, buffer.sampleRate);
  const fade = Math.min(fadeSec, mid.duration / 3, a, buffer.duration - b, 0.08);
  const left = a > 0.001 ? fadeBuffer(sliceBuffer(buffer, 0, a), 0, fade) : null;
  const right =
    b < buffer.duration - 0.001 ? fadeBuffer(sliceBuffer(buffer, b, buffer.duration), fade, 0) : null;
  const center = fadeBuffer(mid, fade, fade);
  let out = center;
  if (left) out = concatBuffers(left, out);
  if (right) out = concatBuffers(out, right);
  return out;
}

export type EditSnapshot = {
  buffer: AudioBuffer;
  markers: Marker[];
  transcript: Transcript | null;
  chapters: Chapter[];
};

export class EditHistory {
  private stack: EditSnapshot[] = [];
  constructor(private readonly limit = 8) {}

  push(snapshot: EditSnapshot) {
    this.stack.push({
      buffer: copyBuffer(snapshot.buffer),
      markers: snapshot.markers.map((m) => ({ ...m })),
      transcript: snapshot.transcript
        ? {
            ...snapshot.transcript,
            words: snapshot.transcript.words.map((w) => ({ ...w })),
          }
        : null,
      chapters: snapshot.chapters.map((c) => ({ ...c })),
    });
    if (this.stack.length > this.limit) this.stack.shift();
  }

  undo(): EditSnapshot | null {
    return this.stack.pop() ?? null;
  }

  get canUndo(): boolean {
    return this.stack.length > 0;
  }

  clear() {
    this.stack = [];
  }
}
