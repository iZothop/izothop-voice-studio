import { copyBuffer } from "./dsp";
import { resampleBuffer, sliceBuffer } from "./edit";
import { encodeWav } from "./encode";
import { type SttRange } from "@/lib/voice/stt-chunks";
export { planSttRanges, pcmWavBytes, mergeChunkTranscripts, type SttRange } from "@/lib/voice/stt-chunks";
import { STT_SAMPLE_RATE as RATE } from "@/lib/voice/limits";

function makeOut(channels: number, length: number, sampleRate: number): AudioBuffer {
  const ctx = new OfflineAudioContext(channels, Math.max(1, length), sampleRate);
  return ctx.createBuffer(channels, Math.max(1, length), sampleRate);
}

export function downmixMono(buffer: AudioBuffer): AudioBuffer {
  if (buffer.numberOfChannels <= 1) return copyBuffer(buffer);
  const out = makeOut(1, buffer.length, buffer.sampleRate);
  const dst = out.getChannelData(0);
  const n = buffer.numberOfChannels;
  const chans: Float32Array[] = [];
  for (let c = 0; c < n; c++) chans.push(buffer.getChannelData(c));
  for (let i = 0; i < buffer.length; i++) {
    let s = 0;
    for (let c = 0; c < n; c++) s += chans[c]![i] ?? 0;
    dst[i] = s / n;
  }
  return out;
}

/** Mono 16 kHz buffer ready for grok-voice-transcribe-2.0. */
export function prepareSttBuffer(buffer: AudioBuffer): AudioBuffer {
  const mono = downmixMono(buffer);
  return mono.sampleRate === RATE ? mono : resampleBuffer(mono, RATE);
}

export function sliceSttRange(buffer: AudioBuffer, range: SttRange): AudioBuffer {
  return sliceBuffer(buffer, range.start, range.end);
}

export function encodeSttWav(buffer: AudioBuffer): Blob {
  return encodeWav(prepareSttBuffer(buffer), 16);
}
