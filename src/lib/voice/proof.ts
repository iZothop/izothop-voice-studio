import type { Transcript, TranscriptWord } from "./transcript.ts";

export type ProofKind = "spelling" | "punct";

export type ProofChange = {
  id: string;
  kind: ProofKind;
  original: string;
  suggested: string;
  /** Character offset in the source text, if known. */
  pos?: number;
  len?: number;
  /** Word index in the transcript, if this maps to one word. */
  wordIndex?: number;
  accepted: boolean;
};

export type SpellerHit = {
  word: string;
  s?: string[];
  pos: number;
  len: number;
  code?: number;
};

function wordKey(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

export function hitsToChanges(hits: SpellerHit[]): ProofChange[] {
  const out: ProofChange[] = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i]!;
    const suggested = (h.s ?? []).find((s) => s && s !== h.word) ?? "";
    if (!h.word || !suggested) continue;
    out.push({
      id: `sp-${h.pos}-${i}`,
      kind: "spelling",
      original: h.word,
      suggested,
      pos: h.pos,
      len: h.len,
      accepted: true,
    });
  }
  return out;
}

/** Apply accepted spelling hits to a plain string, right-to-left so offsets stay valid. */
export function applyTextChanges(text: string, changes: ProofChange[]): string {
  const list = changes
    .filter((c) => c.accepted && typeof c.pos === "number" && typeof c.len === "number")
    .sort((a, b) => (b.pos ?? 0) - (a.pos ?? 0));
  let out = text;
  for (const c of list) {
    const pos = c.pos!;
    const len = c.len!;
    if (pos < 0 || pos + len > out.length) continue;
    out = out.slice(0, pos) + c.suggested + out.slice(pos + len);
  }
  return out;
}

function tokenizeProof(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/**
 * Align a punctuated/capitalized string back onto existing words.
 * Only punctuation, case and obvious typo-sized edits are kept; timings stay put.
 */
export function alignProofToWords(
  words: TranscriptWord[],
  corrected: string,
): { words: TranscriptWord[]; changes: ProofChange[] } {
  const tokens = tokenizeProof(corrected.trim());
  const next = words.map((w) => ({ ...w }));
  const changes: ProofChange[] = [];
  let ti = 0;
  for (let i = 0; i < next.length; i++) {
    const original = next[i]!.text;
    const key = wordKey(original);
    if (!key) continue;
    let tok = tokens[ti];
    if (!tok) break;
    // Attach leftover punctuation-only tokens to the previous word.
    while (tok && !wordKey(tok) && i > 0) {
      next[i - 1]!.text = `${next[i - 1]!.text}${/^[^\p{L}\p{N}]+$/u.test(tok) ? tok : ` ${tok}`}`;
      ti += 1;
      tok = tokens[ti];
    }
    if (!tok) break;
    if (wordKey(tok) === key || wordKey(tok) === wordKey(original)) {
      if (tok !== original) {
        changes.push({
          id: `pu-${i}`,
          kind: "punct",
          original,
          suggested: tok,
          wordIndex: i,
          accepted: true,
        });
        next[i]!.text = tok;
      }
      ti += 1;
      continue;
    }
    // One-token skip: typo form still "same word" if close, or punctuation stuck to it.
    if (wordKey(tok).includes(key) || key.includes(wordKey(tok))) {
      if (tok !== original) {
        changes.push({
          id: `pu-${i}`,
          kind: "punct",
          original,
          suggested: tok,
          wordIndex: i,
          accepted: true,
        });
        next[i]!.text = tok;
      }
      ti += 1;
    }
  }
  return { words: next, changes };
}

export function applyWordChanges(words: TranscriptWord[], changes: ProofChange[]): TranscriptWord[] {
  const map = new Map<number, ProofChange>();
  for (const c of changes) {
    if (c.accepted && typeof c.wordIndex === "number") map.set(c.wordIndex, c);
  }
  return words.map((w, i) => {
    const c = map.get(i);
    return c ? { ...w, text: c.suggested } : { ...w };
  });
}

export function transcriptFromWords(words: TranscriptWord[], language?: string, duration?: number): Transcript {
  return {
    text: words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim(),
    language,
    duration,
    words,
  };
}

/** Map a character-offset spelling hit onto the nearest transcript word. */
export function attachHitsToWords(text: string, words: TranscriptWord[], changes: ProofChange[]): ProofChange[] {
  if (!words.length) return changes;
  // Prefer joining words the same way the STT text usually looks: space-separated.
  const joined = words.map((w) => w.text).join(" ");
  const source = text || joined;
  return changes.map((c) => {
    if (typeof c.pos !== "number") return c;
    // Find word whose span in `joined` covers pos, if the source is the joined text
    // or a close prefix. Fall back to scanning `source`.
    const hay = source;
    let cursor = 0;
    let wordIndex: number | undefined;
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!.text;
      const at = hay.indexOf(w, cursor);
      const start = at >= 0 ? at : cursor;
      const end = start + w.length;
      if (c.pos >= start && c.pos < end + 1) {
        wordIndex = i;
        break;
      }
      cursor = end + 1;
    }
    return { ...c, wordIndex };
  });
}
