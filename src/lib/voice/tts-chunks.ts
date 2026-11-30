import { TTS_CHUNK_CHARS, XAI_TTS_MAX_CHARS } from "./limits.ts";

const SENTENCE_END = /[.!?…]+["»”’']*(?=\s|$)/g;

function lastGoodCut(window: string, max: number): number {
  const min = Math.floor(max * 0.35);
  const para = window.lastIndexOf("\n\n");
  if (para >= min) return para + 2;
  const line = window.lastIndexOf("\n");
  if (line >= min) return line + 1;
  let sentence = -1;
  SENTENCE_END.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SENTENCE_END.exec(window))) {
    const at = m.index + m[0].length;
    if (at >= min && at <= max) sentence = at;
  }
  if (sentence >= min) return sentence;
  const space = window.search(/\s+\S*$/);
  if (space >= min) return space;
  const anySpace = window.lastIndexOf(" ");
  if (anySpace >= min) return anySpace;
  return max;
}

/**
 * Split text on paragraph, then sentence, then word boundaries so each part
 * is within `max` characters (and never above the official xAI cap).
 * The parts cover the trimmed source in order; whitespace at a cut may be dropped.
 */
export function splitTtsChunks(text: string, max = TTS_CHUNK_CHARS): string[] {
  const cap = Math.max(32, Math.min(max, XAI_TTS_MAX_CHARS));
  const src = text.replace(/\r\n/g, "\n").trim();
  if (!src) return [];
  if (src.length <= cap) return [src];
  const chunks: string[] = [];
  let rest = src;
  while (rest.length) {
    if (rest.length <= cap) {
      chunks.push(rest);
      break;
    }
    const cut = lastGoodCut(rest.slice(0, cap), cap);
    const piece = rest.slice(0, cut).trim();
    if (piece) chunks.push(piece);
    rest = rest.slice(cut).trim();
  }
  return chunks;
}

export function ttsChunkCount(text: string, max = TTS_CHUNK_CHARS): number {
  return splitTtsChunks(text, max).length;
}
