export type TranscriptWord = {
  text: string;
  start: number;
  end: number;
  /** Session-local diarization label from grok-voice-transcribe-2.0 (`diarize=true`). */
  speaker?: number;
  /** Word was replaced with a TTS insert — it will sound synthetic. */
  synthetic?: boolean;
};

export type Transcript = {
  text: string;
  language?: string;
  duration?: number;
  words: TranscriptWord[];
  /** User-renamed labels, keyed by the numeric speaker id as a string. */
  speakers?: Record<string, string>;
};

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function readSpeaker(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
      return Math.trunc(Number(value));
    }
  }
  return undefined;
}

function wordFrom(raw: unknown): TranscriptWord | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const text = String(o.text ?? o.word ?? o.token ?? "").trim();
  const start = num(o.start ?? o.start_time ?? o.begin);
  const end = num(o.end ?? o.end_time ?? o.finish);
  if (!text || start === null || end === null) return null;
  const speaker = readSpeaker(o.speaker, o.speaker_id, o.speakerId);
  return {
    text,
    start: Math.max(0, start),
    end: Math.max(start, end),
    ...(speaker !== undefined ? { speaker } : {}),
  };
}

export function parseSttBody(body: unknown): Transcript {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const text = String(o.text ?? o.transcript ?? "").trim();
  const language = typeof o.language === "string" ? o.language : undefined;
  const duration = num(o.duration) ?? undefined;
  const words: TranscriptWord[] = [];
  const rawWords = o.words ?? o.tokens;
  if (Array.isArray(rawWords)) {
    for (const item of rawWords) {
      const w = wordFrom(item);
      if (w) words.push(w);
    }
  }
  if (words.length === 0 && Array.isArray(o.segments)) {
    for (const seg of o.segments) {
      if (seg && typeof seg === "object") {
        const s = seg as Record<string, unknown>;
        if (Array.isArray(s.words)) {
          for (const item of s.words) {
            const w = wordFrom(item);
            if (w) words.push(w);
          }
        } else {
          const w = wordFrom(s);
          if (w) words.push(w);
        }
      }
    }
  }
  words.sort((a, b) => a.start - b.start);
  const fallback =
    text ||
    words
      .map((w) => w.text)
      .join(" ")
      .trim();
  return ensureSpeakerNames({ text: fallback, language, duration, words });
}

export type SpeakerTurn = {
  speaker?: number;
  words: TranscriptWord[];
};

export function groupSpeakerTurns(words: TranscriptWord[]): SpeakerTurn[] {
  const turns: SpeakerTurn[] = [];
  for (const word of words) {
    const last = turns[turns.length - 1];
    if (!last || last.speaker !== word.speaker) {
      turns.push({ speaker: word.speaker, words: [word] });
    } else {
      last.words.push(word);
    }
  }
  return turns;
}

export function speakerIds(words: TranscriptWord[]): number[] {
  return [...new Set(words.map((w) => w.speaker).filter((s): s is number => s !== undefined))];
}

export function defaultSpeakerLabel(id: number, allIds: number[]): string {
  const min = allIds.length ? Math.min(...allIds) : 0;
  const display = min === 0 ? id + 1 : id;
  return `Спикер ${display}`;
}

export function speakerLabel(id: number, names?: Record<string, string>, allIds: number[] = [id]): string {
  const named = names?.[String(id)]?.trim();
  if (named) return named;
  return defaultSpeakerLabel(id, allIds);
}

export function ensureSpeakerNames(transcript: Transcript): Transcript {
  const ids = speakerIds(transcript.words);
  if (!ids.length) return transcript;
  const speakers = { ...(transcript.speakers ?? {}) };
  let changed = !transcript.speakers;
  for (const id of ids) {
    const key = String(id);
    if (!speakers[key]?.trim()) {
      speakers[key] = defaultSpeakerLabel(id, ids);
      changed = true;
    }
  }
  if (!changed) return transcript;
  return { ...transcript, speakers };
}

export function renameSpeaker(transcript: Transcript, id: number, name: string): Transcript {
  const ids = speakerIds(transcript.words);
  const label = name.trim() || defaultSpeakerLabel(id, ids);
  return {
    ...transcript,
    speakers: { ...(transcript.speakers ?? {}), [String(id)]: label },
  };
}

export function toPlainText(t: Transcript): string {
  if (t.words.some((w) => w.speaker !== undefined)) {
    const ids = speakerIds(t.words);
    return groupSpeakerTurns(t.words)
      .map((turn) => {
        const body = turn.words.map((w) => w.text).join(" ");
        if (turn.speaker === undefined) return body;
        return `${speakerLabel(turn.speaker, t.speakers, ids)}: ${body}`;
      })
      .join("\n\n");
  }
  return (t.text || t.words.map((w) => w.text).join(" ")).trim();
}

function srtStamp(sec: number): string {
  const t = Math.max(0, sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const ms = Math.round((t - Math.floor(t)) * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

/** Group words into short subtitle cues. */
export function toSrt(t: Transcript): string {
  const words = t.words.length
    ? t.words
    : t.text
      ? [{ text: t.text, start: 0, end: t.duration ?? Math.max(1, t.text.length * 0.06) }]
      : [];
  if (!words.length) return "";
  const ids = speakerIds(words);
  const cues: { start: number; end: number; text: string }[] = [];
  let buf: TranscriptWord[] = [];
  const flush = () => {
    if (!buf.length) return;
    const body = buf.map((w) => w.text).join(" ");
    const speaker = buf[0]!.speaker;
    cues.push({
      start: buf[0]!.start,
      end: buf[buf.length - 1]!.end,
      text: speaker === undefined ? body : `${speakerLabel(speaker, t.speakers, ids)}: ${body}`,
    });
    buf = [];
  };
  for (const w of words) {
    const gap = buf.length ? w.start - buf[buf.length - 1]!.end : 0;
    const dur = buf.length ? w.end - buf[0]!.start : 0;
    const chars = buf.reduce((s, x) => s + x.text.length + 1, w.text.length);
    const speakerChange = buf.length > 0 && buf[0]!.speaker !== w.speaker;
    if (buf.length && (gap > 0.6 || dur > 3.2 || chars > 64 || speakerChange)) flush();
    buf.push(w);
  }
  flush();
  return cues
    .map((c, i) => `${i + 1}\n${srtStamp(c.start)} --> ${srtStamp(c.end)}\n${c.text}\n`)
    .join("\n");
}

export function remapTranscript(
  t: Transcript,
  cutStart: number,
  cutEnd: number,
): Transcript {
  const a = Math.min(cutStart, cutEnd);
  const b = Math.max(cutStart, cutEnd);
  const span = Math.max(0, b - a);
  const words: TranscriptWord[] = [];
  for (const w of t.words) {
    if (w.end <= a + 1e-3) {
      words.push({ ...w });
      continue;
    }
    if (w.start >= b - 1e-3) {
      words.push({
        ...w,
        start: Math.max(0, w.start - span),
        end: Math.max(0, w.end - span),
      });
      continue;
    }
    /* drop words that overlap the cut */
  }
  return ensureSpeakerNames({
    ...t,
    text: words.map((w) => w.text).join(" ").trim(),
    duration: t.duration !== undefined ? Math.max(0, t.duration - span) : undefined,
    words,
  });
}

export function rangeFromWords(words: TranscriptWord[]): { start: number; end: number } | null {
  if (!words.length) return null;
  return { start: words[0]!.start, end: words[words.length - 1]!.end };
}

export function replaceWordTiming(
  t: Transcript,
  index: number,
  next: { text: string; start: number; end: number; synthetic?: boolean; speaker?: number },
): Transcript {
  if (index < 0 || index >= t.words.length) return t;
  const prev = t.words[index]!;
  const delta = next.end - prev.end;
  const words = t.words.map((w, i) => {
    if (i === index) {
      return {
        text: next.text,
        start: next.start,
        end: next.end,
        synthetic: next.synthetic ?? true,
        speaker: next.speaker ?? prev.speaker,
      };
    }
    if (i > index) {
      return { ...w, start: Math.max(0, w.start + delta), end: Math.max(0, w.end + delta) };
    }
    return { ...w };
  });
  return ensureSpeakerNames({
    ...t,
    text: words.map((w) => w.text).join(" ").trim(),
    duration: t.duration !== undefined ? Math.max(0, t.duration + delta) : undefined,
    words,
  });
}
