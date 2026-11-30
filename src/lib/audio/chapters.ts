import type { Marker } from "./types";
import type { Transcript } from "../voice/transcript";

export type Chapter = {
  id: string;
  title: string;
  start: number;
};

export type ClosedChapter = Chapter & { end: number };

export const DEFAULT_CHAPTER_PAUSE = 2;

function newId(seed: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    try {
      return crypto.randomUUID();
    } catch {
      /* fall through */
    }
  }
  return `ch-${seed}-${Math.random().toString(36).slice(2, 8)}`;
}

export function sanitizeChapters(raw: unknown, duration: number): Chapter[] {
  if (!Array.isArray(raw) || !Number.isFinite(duration) || duration <= 0) return [];
  const seen = new Set<number>();
  const out: Chapter[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<Chapter>;
    const start = Number(row.start);
    if (!Number.isFinite(start)) continue;
    const t = Math.max(0, Math.min(duration - 0.01, start));
    const key = Math.round(t * 1000);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = String(row.title ?? "").trim().slice(0, 80);
    out.push({
      id: String(row.id ?? "").trim() || newId(String(key)),
      title: title || `Глава ${out.length + 1}`,
      start: t,
    });
  }
  out.sort((a, b) => a.start - b.start);
  if (out.length && out[0]!.start > 0.05) {
    out.unshift({ id: newId("0"), title: "Начало", start: 0 });
  } else if (out.length) {
    out[0] = { ...out[0]!, start: 0 };
  }
  return out;
}

export function closeChapters(chapters: Chapter[], duration: number): ClosedChapter[] {
  const list = sanitizeChapters(chapters, duration);
  return list.map((c, i) => ({
    ...c,
    end: i + 1 < list.length ? list[i + 1]!.start : duration,
  }));
}

/**
 * Build chapters from markers and long pauses in the transcript.
 * Topic change from text is intentionally not used — it is unreliable
 * on short or informal speech.
 */
export function chaptersFromMarkersAndPauses(
  duration: number,
  markers: Marker[] | undefined,
  transcript: Transcript | null | undefined,
  pauseSec = DEFAULT_CHAPTER_PAUSE,
): Chapter[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  type Seed = { t: number; title?: string };
  const seeds: Seed[] = [{ t: 0, title: "Начало" }];
  for (const m of markers ?? []) {
    if (m.t > 0.05 && m.t < duration - 0.05) {
      seeds.push({ t: m.t, title: m.label?.trim() || undefined });
    }
  }
  const words = transcript?.words ?? [];
  const threshold = Math.max(0.6, pauseSec);
  for (let i = 0; i < words.length - 1; i++) {
    const gap = words[i + 1]!.start - words[i]!.end;
    if (gap >= threshold) {
      seeds.push({ t: words[i + 1]!.start });
    }
  }
  seeds.sort((a, b) => a.t - b.t);
  const merged: Seed[] = [];
  for (const s of seeds) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(s.t - last.t) < 0.25) {
      if (!last.title && s.title) last.title = s.title;
      continue;
    }
    merged.push({ ...s });
  }
  return sanitizeChapters(
    merged.map((s, i) => ({
      id: newId(String(Math.round(s.t * 1000))),
      title: s.title || `Глава ${i + 1}`,
      start: s.t,
    })),
    duration,
  );
}

export function shiftChapters(chapters: Chapter[], delta: number, duration: number): Chapter[] {
  return sanitizeChapters(
    chapters.map((c) => ({ ...c, start: c.start + delta })),
    duration,
  );
}

export function deleteRangeFromChapters(
  chapters: Chapter[],
  start: number,
  end: number,
): Chapter[] {
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  const span = Math.max(0, b - a);
  const next: Chapter[] = [];
  for (const c of chapters) {
    if (c.start >= a - 1e-3 && c.start <= b + 1e-3) continue;
    if (c.start > b) next.push({ ...c, start: Math.max(0, c.start - span) });
    else next.push({ ...c });
  }
  return next;
}

export function nextChapter(chapters: Chapter[], from: number, dir: 1 | -1): Chapter | null {
  if (!chapters.length) return null;
  if (dir > 0) return chapters.find((c) => c.start > from + 0.04) ?? null;
  const earlier = [...chapters].reverse().find((c) => c.start < from - 0.04);
  return earlier ?? null;
}
