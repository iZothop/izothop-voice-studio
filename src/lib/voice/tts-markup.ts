/** Official xAI TTS speech tags and the in-app stress/pause markup. */

export const TTS_SPEED_MIN = 0.7;
export const TTS_SPEED_MAX = 1.5;
export const COMBINING_ACUTE = "\u0301";

// Explicit classes — no \p{L}/\p{M}. Some Android/HarmonyOS WebViews
// mishandle Unicode property escapes, and a lone U+0301 can disappear
// in JSON/transport even when Cyrillic letters survive.
const VOWELS = "аеёиоуыэюяАЕЁИОУЫЭЮЯaeiouyAEIOUY";
const LETTER_CLS = "A-Za-zА-Яа-яЁёІіЇїЄєҐґ";
const MARK_CLS = "\u0300-\u036f";
const PLUS_STRESS = new RegExp(`([${LETTER_CLS}]*[${MARK_CLS}]*)\\+([${LETTER_CLS}]+[${MARK_CLS}]*)`, "g");
const WORD_RE = new RegExp(`[${LETTER_CLS}][${LETTER_CLS}${MARK_CLS}]*`, "g");

export type TtsMarkupOptions = {
  poetry?: boolean;
  /** Pause for ellipsis and, in normal mode, a paragraph break. Seconds. */
  pauseSec?: number;
};

export type TtsSegment =
  | { kind: "text"; text: string }
  | { kind: "silence"; seconds: number };

export function clampTtsSpeed(value: number | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.min(TTS_SPEED_MAX, Math.max(TTS_SPEED_MIN, Math.round(n * 100) / 100));
}

export function escapeUnknownTags(text: string): string {
  return text;
}

function isVowel(ch: string): boolean {
  return VOWELS.includes(ch);
}

/** Wire form: capital vowel + combining acute. Either signal can survive alone. */
function withStressMark(ch: string): string {
  const base = ch.replace(/\u0301/g, "");
  if (/^[ёЁ]$/.test(base)) return "Ё";
  return `${base.toLocaleUpperCase("ru-RU")}${COMBINING_ACUTE}`;
}

function addMarkToFirstVowel(chunk: string): string | null {
  for (let i = 0; i < chunk.length; i++) {
    const ch = chunk[i]!;
    if (isVowel(ch)) {
      const already = chunk[i + 1] === COMBINING_ACUTE;
      const rest = chunk.slice(already ? i + 2 : i + 1);
      return `${chunk.slice(0, i)}${withStressMark(ch)}${rest}`;
    }
  }
  return null;
}

function promoteExistingAcute(word: string): string {
  let out = "";
  for (let i = 0; i < word.length; i++) {
    const ch = word[i]!;
    if (word[i + 1] === COMBINING_ACUTE && isVowel(ch)) {
      out += withStressMark(ch);
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * User marks: «вид+енье», «видЕнье», «виде́нье».
 * xAI has no syllable-stress tag: <emphasis> only boosts the whole word.
 * A combining acute alone worked in curl/WAV samples, but 1.7.2 on the
 * phone still sounded unmarked — a lone U+0301 is easy to drop in
 * transit, and lowercasing a capital vowel (видЕнье → виде́нье) then
 * loses the only robust letter-level cue. The wire form is therefore
 * a capital stressed vowel plus U+0301 (видЕ́нье). Raw "+" is removed;
 * we never wrap <emphasis>.
 */
export function applyStressMarkup(text: string): string {
  let out = text.replace(PLUS_STRESS, (_, pre: string, rest: string) => {
    const marked = addMarkToFirstVowel(rest);
    if (marked !== null) return `${pre}${marked}`;
    const preMarked = addMarkToFirstVowel(pre);
    return `${preMarked ?? pre}${rest}`;
  });
  out = out.replace(WORD_RE, (word) => stressFromInnerCapital(word));
  out = out.replace(WORD_RE, (word) => promoteExistingAcute(word));
  return out;
}

function stressFromInnerCapital(word: string): string {
  const letters = [...word];
  const bases = letters.filter((ch) => /[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/.test(ch));
  if (bases.length < 2) return word;
  const hasLower = bases.some((ch) => ch !== ch.toLocaleUpperCase("ru-RU"));
  const hasUpper = bases.some((ch) => ch !== ch.toLocaleLowerCase("ru-RU"));
  if (!hasLower || !hasUpper) return word; // skip ALL-CAPS and all-lowercase
  const capVowels: number[] = [];
  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i]!;
    if (isVowel(ch) && ch === ch.toLocaleUpperCase("ru-RU") && ch !== ch.toLocaleLowerCase("ru-RU")) {
      capVowels.push(i);
    }
  }
  let idx: number | undefined;
  if (capVowels.length === 1) idx = capVowels[0];
  else if (capVowels.length === 2 && capVowels[0] === 0) idx = capVowels[1];
  else return word;
  if (idx === undefined) return word;
  // Sentence case: "Эта", "Иванов" — a leading capital vowel is not a stress mark.
  if (idx === 0) return word;
  const already = letters[idx + 1] === COMBINING_ACUTE;
  const tail = letters.slice(already ? idx + 2 : idx + 1).join("");
  return `${letters.slice(0, idx).join("")}${withStressMark(letters[idx]!)}${tail}`;
}

export function pauseDurations(opts: TtsMarkupOptions = {}): {
  ellipsis: number;
  line: number;
  stanza: number;
} {
  const pause = Number.isFinite(opts.pauseSec) ? Math.max(0.15, Math.min(3, opts.pauseSec as number)) : 0.6;
  if (opts.poetry) {
    return { ellipsis: pause, line: Math.max(pause, 0.5), stanza: Math.max(pause * 2, 1) };
  }
  return { ellipsis: pause, line: 0, stanza: Math.max(pause * 1.5, 0.8) };
}

/**
 * Split text into speech segments and exact silences.
 * Ellipsis, empty lines and (in poetry mode) line breaks become pauses of configurable length.
 */
export function prepareTtsSegments(text: string, opts: TtsMarkupOptions = {}): TtsSegment[] {
  const durations = pauseDurations(opts);
  const stressed = applyStressMarkup(text.replace(/\r\n/g, "\n"));
  const blocks = stressed.split(/\n{2,}/);
  const segments: TtsSegment[] = [];

  const pushText = (raw: string) => {
    const pieces = splitEllipsis(raw);
    for (const piece of pieces) {
      if (piece.kind === "text") {
        const trimmedKeep = piece.text;
        if (trimmedKeep.trim()) segments.push({ kind: "text", text: trimmedKeep });
      } else {
        pushSilence(piece.seconds);
      }
    }
  };

  const pushSilence = (seconds: number) => {
    if (seconds <= 0) return;
    const last = segments[segments.length - 1];
    if (last?.kind === "silence") {
      last.seconds += seconds;
      return;
    }
    if (segments.length === 0) return;
    segments.push({ kind: "silence", seconds });
  };

  const splitEllipsis = (raw: string): TtsSegment[] => {
    const out: TtsSegment[] = [];
    const parts = raw.split(/(\.\.\.|…)/);
    for (const part of parts) {
      if (part === "..." || part === "…") out.push({ kind: "silence", seconds: durations.ellipsis });
      else if (part) out.push({ kind: "text", text: part });
    }
    return out;
  };

  for (let b = 0; b < blocks.length; b++) {
    if (b > 0) pushSilence(durations.stanza);
    const block = blocks[b] ?? "";
    if (opts.poetry) {
      const lines = block.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) pushSilence(durations.line);
        pushText(lines[i] ?? "");
      }
    } else {
      pushText(block.replace(/\n+/g, " "));
    }
  }

  return segments.filter((s, i, arr) => {
    if (s.kind === "silence") return i > 0 && i < arr.length - 1;
    return s.kind === "text" && s.text.trim().length > 0;
  });
}

export function flattenTtsPreview(segments: TtsSegment[]): string {
  return segments
    .map((s) => (s.kind === "silence" ? `[пауза ${s.seconds.toFixed(1)} с]` : s.text))
    .join(" ");
}
