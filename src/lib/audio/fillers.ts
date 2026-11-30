import type { Transcript } from "@/lib/voice/transcript";

/** Canonical Russian fillers, longest phrases first. */
export const FILLER_PHRASES = [
  "в общем",
  "как бы",
  "типа",
  "эм",
  "эээ",
  "ээ",
  "умм",
  "ум",
  "ммм",
  "мм",
  "ну",
  "э",
] as const;

export const DEFAULT_PAUSE_THRESHOLD = 0.8;
export const DEFAULT_PAUSE_KEEP = 0.3;
export const DEFAULT_CROSSFADE = 0.04;

export type FillerKind = "filler" | "pause";

export type FillerHit = {
  id: string;
  kind: FillerKind;
  start: number;
  end: number;
  text: string;
  wordIndex?: number;
  wordCount?: number;
};

export function normalizeToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»„“”"'`]+/g, "")
    .replace(/[.,!?;:…—–\-()[\]{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function phraseLen(phrase: string): number {
  return phrase.split(" ").filter(Boolean).length;
}

/**
 * Detect filler words/phrases and silences longer than `pauseSec`
 * from a word-level transcript. Leading/trailing gaps are included
 * when they exceed the threshold.
 */
export function findFillers(
  transcript: Transcript | null | undefined,
  pauseSec = DEFAULT_PAUSE_THRESHOLD,
): FillerHit[] {
  const words = transcript?.words ?? [];
  if (!words.length) return [];
  const tokens = words.map((w) => normalizeToken(w.text));
  const used = new Set<number>();
  const hits: FillerHit[] = [];
  const phrases = [...FILLER_PHRASES].sort((a, b) => phraseLen(b) - phraseLen(a) || b.length - a.length);

  for (let i = 0; i < tokens.length; i++) {
    if (used.has(i)) continue;
    for (const phrase of phrases) {
      const parts = phrase.split(" ").filter(Boolean);
      if (i + parts.length > tokens.length) continue;
      let ok = true;
      for (let k = 0; k < parts.length; k++) {
        if (used.has(i + k) || tokens[i + k] !== parts[k]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const start = words[i]!.start;
      const end = words[i + parts.length - 1]!.end;
      hits.push({
        id: `f-${i}-${phrase}`,
        kind: "filler",
        start,
        end,
        text: words.slice(i, i + parts.length).map((w) => w.text).join(" "),
        wordIndex: i,
        wordCount: parts.length,
      });
      for (let k = 0; k < parts.length; k++) used.add(i + k);
      break;
    }
  }

  const threshold = Math.max(0.2, pauseSec);
  const first = words[0]!;
  if (first.start >= threshold) {
    hits.push({
      id: "p-lead",
      kind: "pause",
      start: 0,
      end: first.start,
      text: `пауза ${formatSec(first.start)}`,
    });
  }
  for (let i = 0; i < words.length - 1; i++) {
    const gapStart = words[i]!.end;
    const gapEnd = words[i + 1]!.start;
    const gap = gapEnd - gapStart;
    if (gap >= threshold) {
      hits.push({
        id: `p-${i}`,
        kind: "pause",
        start: gapStart,
        end: gapEnd,
        text: `пауза ${formatSec(gap)}`,
      });
    }
  }
  const last = words[words.length - 1]!;
  const tail = (transcript?.duration ?? last.end) - last.end;
  if (transcript?.duration && tail >= threshold) {
    hits.push({
      id: "p-tail",
      kind: "pause",
      start: last.end,
      end: transcript.duration,
      text: `пауза ${formatSec(tail)}`,
    });
  }

  hits.sort((a, b) => a.start - b.start || (a.kind === "filler" ? -1 : 1));
  return hits;
}

export function formatSec(sec: number): string {
  return `${sec.toFixed(1).replace(".", ",")} с`;
}

/** Convert selected hits into cut ranges. Pauses are shortened, not removed. */
export function cutsFromHits(
  hits: FillerHit[],
  keep = DEFAULT_PAUSE_KEEP,
): { start: number; end: number; kind: FillerKind; id: string }[] {
  const out: { start: number; end: number; kind: FillerKind; id: string }[] = [];
  for (const hit of hits) {
    if (hit.kind === "pause") {
      const cutStart = hit.start + Math.max(0.08, keep);
      if (hit.end - cutStart < 0.02) continue;
      out.push({ start: cutStart, end: hit.end, kind: "pause", id: hit.id });
    } else if (hit.end - hit.start >= 0.02) {
      out.push({ start: hit.start, end: hit.end, kind: "filler", id: hit.id });
    }
  }
  return out.sort((a, b) => b.start - a.start);
}
