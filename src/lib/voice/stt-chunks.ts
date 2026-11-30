import { ensureSpeakerNames, type Transcript, type TranscriptWord } from "./transcript.ts";
import { STT_CHUNK_SEC, STT_OVERLAP_SEC, STT_SAMPLE_RATE } from "./limits.ts";

export type SttRange = {
  index: number;
  start: number;
  end: number;
};

/** Plan 60–120 s windows with a small overlap. One range if the clip already fits. */
export function planSttRanges(
  duration: number,
  chunkSec = STT_CHUNK_SEC,
  overlapSec = STT_OVERLAP_SEC,
): SttRange[] {
  const dur = Math.max(0, duration);
  const chunk = Math.min(120, Math.max(60, chunkSec));
  const overlap = Math.max(0, Math.min(overlapSec, chunk / 4));
  if (dur <= chunk + 0.05) {
    return [{ index: 0, start: 0, end: dur || 0 }];
  }
  const step = chunk - overlap;
  const ranges: SttRange[] = [];
  let start = 0;
  let index = 0;
  while (start < dur - 0.05) {
    const end = Math.min(dur, start + chunk);
    ranges.push({ index, start, end });
    if (end >= dur - 0.01) break;
    start += step;
    index += 1;
    if (index > 400) break;
  }
  return ranges;
}

export function pcmWavBytes(seconds: number, rate = STT_SAMPLE_RATE, channels = 1, bitDepth = 16): number {
  const frames = Math.max(0, Math.round(seconds * rate));
  return 44 + frames * channels * (bitDepth / 8);
}

/**
 * Keep words whose midpoint in global time falls in this chunk's exclusive
 * ownership window (halfway through each overlap).
 */
export function wordsOwnedByChunk(
  words: TranscriptWord[],
  range: SttRange,
  overlapSec: number,
  isLast: boolean,
): TranscriptWord[] {
  const lo = range.index === 0 ? -Infinity : range.start + overlapSec / 2;
  const hi = isLast ? Infinity : range.end - overlapSec / 2;
  const out: TranscriptWord[] = [];
  for (const w of words) {
    const mid = (w.start + w.end) / 2 + range.start;
    if (mid < lo || mid >= hi) continue;
    out.push({
      ...w,
      start: w.start + range.start,
      end: w.end + range.start,
    });
  }
  return out;
}


/**
 * Diarization labels are session-local per request. Align a later chunk
 * with already accepted words in the overlap, and allocate fresh ids
 * for speakers that do not match.
 */
export function remapChunkSpeakers(
  previous: TranscriptWord[],
  incoming: TranscriptWord[],
): TranscriptWord[] {
  if (!incoming.some((w) => w.speaker !== undefined)) return incoming;
  if (!previous.length) return incoming;
  const prevIds = previous
    .map((w) => w.speaker)
    .filter((s): s is number => s !== undefined);
  let nextId = prevIds.length ? Math.max(...prevIds) + 1 : 0;
  const map = new Map<number, number>();
  for (const w of incoming) {
    if (w.speaker === undefined || map.has(w.speaker)) continue;
    const mid = (w.start + w.end) / 2;
    const match = previous.find(
      (p) =>
        p.speaker !== undefined &&
        p.text.toLocaleLowerCase("ru-RU") === w.text.toLocaleLowerCase("ru-RU") &&
        Math.abs((p.start + p.end) / 2 - mid) < 0.45,
    );
    if (match?.speaker !== undefined) map.set(w.speaker, match.speaker);
    else {
      map.set(w.speaker, nextId);
      nextId += 1;
    }
  }
  return incoming.map((w) =>
    w.speaker === undefined ? w : { ...w, speaker: map.get(w.speaker) ?? w.speaker },
  );
}

export function mergeChunkTranscripts(
  parts: Array<{ range: SttRange; transcript: Transcript }>,
  overlapSec = STT_OVERLAP_SEC,
  audioDuration?: number,
): Transcript {
  const words: TranscriptWord[] = [];
  const texts: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const { range, transcript } = parts[i]!;
    const owned = remapChunkSpeakers(
      words,
      wordsOwnedByChunk(transcript.words ?? [], range, overlapSec, i === parts.length - 1),
    );
    words.push(...owned);
    const piece = (transcript.text || owned.map((w) => w.text).join(" ")).trim();
    if (piece) texts.push(piece);
  }
  words.sort((a, b) => a.start - b.start);
  const last = words.length ? words[words.length - 1]!.end : 0;
  return ensureSpeakerNames({
    text: texts.join(" ").replace(/\s+/g, " ").trim(),
    duration: audioDuration ?? last,
    language: parts[0]?.transcript.language,
    words,
  });
}
