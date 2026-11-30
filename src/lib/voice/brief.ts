import type { Chapter } from "../audio/chapters.ts";
import type { Transcript } from "./transcript.ts";

export type BriefChapter = { title: string; quote?: string; start?: number };
export type BriefResult = {
  summary: string;
  tasks: string[];
  chapters: BriefChapter[];
};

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

export function parseBriefPayload(raw: unknown): BriefResult | null {
  let data = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    try {
      data = JSON.parse(trimmed);
    } catch {
      return { summary: trimmed, tasks: [], chapters: [] };
    }
  }
  if (!data || typeof data !== "object") return null;
  const o = data as Record<string, unknown>;
  const summary = typeof o.summary === "string" ? o.summary.trim() : "";
  const tasks = Array.isArray(o.tasks)
    ? o.tasks.map((t) => String(t ?? "").trim()).filter(Boolean).slice(0, 24)
    : [];
  const chapters: BriefChapter[] = [];
  if (Array.isArray(o.chapters)) {
    for (const row of o.chapters) {
      if (!row || typeof row !== "object") continue;
      const c = row as Record<string, unknown>;
      const title = String(c.title ?? "").trim().slice(0, 80);
      if (!title) continue;
      const quote = typeof c.quote === "string" ? c.quote.trim() : undefined;
      const start = Number(c.start);
      chapters.push({
        title,
        quote,
        start: Number.isFinite(start) ? start : undefined,
      });
    }
  }
  if (!summary && !tasks.length && !chapters.length) return null;
  return { summary, tasks, chapters };
}

function findQuoteTime(transcript: Transcript, quote: string): number | null {
  const words = transcript.words ?? [];
  if (!words.length) return null;
  const norm = (s: string) => s.toLocaleLowerCase("ru-RU").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const needle = norm(quote);
  if (!needle) return null;
  const joined = words.map((w) => norm(w.text));
  const hay = joined.join(" ");
  const at = hay.indexOf(needle.split(" ").slice(0, 8).join(" "));
  if (at < 0) {
    const first = needle.split(" ").filter(Boolean)[0];
    const idx = first ? joined.findIndex((w) => w === first) : -1;
    if (idx < 0) return null;
    return words[idx]!.start;
  }
  // map character offset in joined string back to a word
  let cursor = 0;
  for (let i = 0; i < joined.length; i++) {
    const piece = joined[i]!;
    if (cursor <= at && at < cursor + piece.length) return words[i]!.start;
    cursor += piece.length + 1;
  }
  return words[0]!.start;
}

export function chaptersFromBrief(brief: BriefResult, transcript: Transcript, duration: number): Chapter[] {
  const out: Chapter[] = [];
  const seen = new Set<number>();
  for (const c of brief.chapters) {
    let start = typeof c.start === "number" && Number.isFinite(c.start) ? c.start : null;
    if (start === null && c.quote) start = findQuoteTime(transcript, c.quote);
    if (start === null) continue;
    const t = Math.max(0, Math.min(Math.max(0, duration - 0.01), start));
    const key = Math.round(t * 10);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: newId(String(key)), title: c.title, start: t });
  }
  out.sort((a, b) => a.start - b.start);
  if (out.length && out[0]!.start > 0.05) {
    out.unshift({ id: newId("0"), title: "Начало", start: 0 });
  } else if (out.length) {
    out[0] = { ...out[0]!, start: 0 };
  }
  return out;
}

export function parseDialogueLines(text: string): Array<{ role: string; text: string }> {
  const lines: Array<{ role: string; text: string }> = [];
  for (const raw of text.split(/\n+/)) {
    const row = raw.trim();
    if (!row) continue;
    const m = /^([^:]{1,40}):\s*(.+)$/u.exec(row);
    if (m) lines.push({ role: m[1]!.trim(), text: m[2]!.trim() });
    else lines.push({ role: "Роль", text: row });
  }
  return lines;
}
