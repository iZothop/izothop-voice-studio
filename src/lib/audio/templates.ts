import { encodeAudio, downloadBlob } from "./encode";
import { tagMp3Blob, type Id3Meta } from "./id3";
import { normalizeLoudness } from "./lufs";
import { defaultDuckSettings, mixWithDuck, type DuckSettings } from "./ducking";
import { sliceBuffer } from "./edit";
import { closeChapters, type Chapter, type ClosedChapter } from "./chapters";
import type { Marker } from "./types";

export const TEMPLATE_LUFS = -16;

export type GuideExportResult = {
  files: { name: string; blob: Blob }[];
};

export type PodcastExportInput = {
  buffer: AudioBuffer;
  title: string;
  artist?: string;
  album?: string;
  cover?: { mime: string; bytes: Uint8Array };
  chapters: Chapter[];
  bed?: AudioBuffer | null;
  duck?: DuckSettings;
};

export function prepareMaster(
  buffer: AudioBuffer,
  opts?: { bed?: AudioBuffer | null; duck?: DuckSettings; targetLufs?: number },
): AudioBuffer {
  let out = buffer;
  if (opts?.bed) {
    out = mixWithDuck(out, opts.bed, opts.duck ?? defaultDuckSettings());
  }
  const target = opts?.targetLufs ?? TEMPLATE_LUFS;
  return normalizeLoudness(out, target).buffer;
}

export function segmentsFromChapters(
  buffer: AudioBuffer,
  chapters: Chapter[],
): { chapter: ClosedChapter; buffer: AudioBuffer }[] {
  const closed = closeChapters(chapters, buffer.duration);
  return closed
    .filter((c) => c.end - c.start >= 0.08)
    .map((c) => ({ chapter: c, buffer: sliceBuffer(buffer, c.start, c.end) }));
}

/** Fallback segments: markers (and 0 / end) when no chapters exist. */
export function chaptersFromMarkerGrid(markers: Marker[], duration: number): Chapter[] {
  const times = [0, ...markers.map((m) => m.t).filter((t) => t > 0.05 && t < duration - 0.05), duration];
  const unique: number[] = [];
  for (const t of times) {
    const last = unique[unique.length - 1];
    if (last !== undefined && Math.abs(t - last) < 0.08) continue;
    unique.push(t);
  }
  const starts = unique.filter((t) => t < duration - 0.05);
  return starts.map((t, i) => {
    const label = markers.find((m) => Math.abs(m.t - t) < 0.08)?.label;
    return {
      id: `seg-${i}`,
      title: label?.trim() || (i === 0 ? "Интро" : `Часть ${i}`),
      start: t,
    };
  });
}

export async function exportPodcastMp3(input: PodcastExportInput): Promise<Blob> {
  const master = prepareMaster(input.buffer, {
    bed: input.bed,
    duck: input.duck,
    targetLufs: TEMPLATE_LUFS,
  });
  const encoded = await encodeAudio(master, "mp3", { bitrate: 192 });
  const closed = closeChapters(input.chapters, master.duration);
  const meta: Id3Meta = {
    title: input.title,
    artist: input.artist,
    album: input.album ?? input.title,
    cover: input.cover,
    chapters: closed.map((c) => ({ title: c.title, start: c.start, end: c.end })),
  };
  return tagMp3Blob(encoded.blob, meta);
}

export async function exportGuideParts(
  buffer: AudioBuffer,
  chapters: Chapter[],
  opts?: { bed?: AudioBuffer | null; duck?: DuckSettings; baseName?: string },
): Promise<GuideExportResult> {
  const master = prepareMaster(buffer, {
    bed: opts?.bed,
    duck: opts?.duck,
    targetLufs: TEMPLATE_LUFS,
  });
  const parts = segmentsFromChapters(master, chapters);
  const base = (opts?.baseName ?? "audioguide").replace(/[\\/:*?"<>|]+/g, "_");
  const files: { name: string; blob: Blob }[] = [];
  let i = 0;
  for (const part of parts) {
    i += 1;
    const encoded = await encodeAudio(part.buffer, "mp3", { bitrate: 192 });
    const slug = part.chapter.title.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 40);
    const name = `${base}-${String(i).padStart(2, "0")}-${slug}.${encoded.ext}`;
    files.push({ name, blob: encoded.blob });
  }
  return { files };
}

export async function downloadMany(files: { name: string; blob: Blob }[]): Promise<void> {
  for (const file of files) {
    await downloadBlob(file.blob, file.name);
  }
}
