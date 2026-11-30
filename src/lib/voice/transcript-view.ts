import { groupSpeakerTurns, type TranscriptWord } from "./transcript.ts";

/** Soft cap for one painted paragraph. Keeps Huawei WebView from laying out thousands of words at once. */
export const TRANSCRIPT_CHUNK_WORDS = 80;

/** After the user scrolls by hand, follow the playhead again if they stop for this long. */
export const FOLLOW_RESUME_MS = 4000;

export type TranscriptChunk = {
  speaker?: number;
  startIndex: number;
  words: TranscriptWord[];
  showSpeaker: boolean;
};

/**
 * Same rule as the previous linear findIndex: the first word that contains `time`
 * (with a 40 ms grace past `end`). Assumes words are ordered by start time.
 */
export function wordIndexAtTime(words: readonly TranscriptWord[], time: number): number {
  if (!words.length) return -1;
  let lo = 0;
  let hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const word = words[mid]!;
    if (time < word.start) hi = mid - 1;
    else if (time >= word.end + 0.04) lo = mid + 1;
    else {
      let i = mid;
      while (i > 0) {
        const prev = words[i - 1]!;
        if (time >= prev.start && time < prev.end + 0.04) i -= 1;
        else break;
      }
      return i;
    }
  }
  return -1;
}

/** Split speaker turns into short paragraphs with stable global word indices. */
export function chunkTranscriptWords(
  words: readonly TranscriptWord[],
  maxWords = TRANSCRIPT_CHUNK_WORDS,
): TranscriptChunk[] {
  const size = Math.max(1, maxWords | 0);
  const turns = groupSpeakerTurns(words as TranscriptWord[]);
  const chunks: TranscriptChunk[] = [];
  let index = 0;
  for (const turn of turns) {
    let offset = 0;
    while (offset < turn.words.length) {
      const slice = turn.words.slice(offset, offset + size);
      chunks.push({
        speaker: turn.speaker,
        startIndex: index + offset,
        words: slice,
        showSpeaker: offset === 0,
      });
      offset += size;
    }
    index += turn.words.length;
  }
  return chunks;
}

export function applyCurrentWordClass(
  root: HTMLElement | null,
  index: number,
  previous: Element | null,
  currentClass = "is-current",
): Element | null {
  if (previous && previous !== root?.querySelector(`[data-word-index="${index}"]`)) {
    previous.classList.remove(currentClass);
  } else if (previous && index < 0) {
    previous.classList.remove(currentClass);
  }
  if (!root || index < 0) return null;
  const el = root.querySelector(`[data-word-index="${index}"]`);
  if (!el) return null;
  if (el !== previous) {
    previous?.classList.remove(currentClass);
    el.classList.add(currentClass);
  } else if (!el.classList.contains(currentClass)) {
    el.classList.add(currentClass);
  }
  return el;
}
