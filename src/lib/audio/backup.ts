import { Capacitor } from "@capacitor/core";
import type { ClipMeta, StoredClip } from "./types";
import { sanitizeMarkers } from "./markers";
import { sanitizeChapters } from "./chapters";
import { getClip, listClips, saveClip } from "./library";
import { buildZip, parseZip } from "./zip";
import { writePublicDocument } from "@/lib/native/sonara-files";
import { blobToBase64, downloadBlob } from "./encode";

const MANIFEST = "sonara.json";
const AUTO_NAME = "sonara-auto.zip";

export type BackupManifest = {
  version: 1;
  app: "SONARA";
  exportedAt: number;
  clips: ClipMeta[];
};

function extOf(clip: ClipMeta): string {
  const mime = (clip.mime || "").toLowerCase();
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("aac") || mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("flac")) return "flac";
  return "wav";
}

function mimeOf(name: string, fallback: string): string {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "mp3") return "audio/mpeg";
  if (ext === "ogg") return "audio/ogg";
  if (ext === "m4a" || ext === "aac") return "audio/mp4";
  if (ext === "webm") return "audio/webm";
  if (ext === "flac") return "audio/flac";
  if (ext === "wav") return "audio/wav";
  return fallback || "application/octet-stream";
}

function metaForBackup(clip: StoredClip | ClipMeta): ClipMeta {
  const { blob: _b, ...meta } = clip as StoredClip;
  return {
    ...meta,
    markers: sanitizeMarkers(meta.markers, meta.duration),
    chapters: sanitizeChapters(meta.chapters, meta.duration),
  };
}

export async function buildLibraryZip(): Promise<{ blob: Blob; count: number }> {
  const list = await listClips();
  const clips: ClipMeta[] = [];
  const entries: { name: string; data: Uint8Array }[] = [];
  for (const item of list) {
    const stored = await getClip(item.id);
    if (!stored) continue;
    const meta = metaForBackup(stored);
    const ext = extOf(meta);
    const file = `audio/${meta.id}.${ext}`;
    const bytes = new Uint8Array(await stored.blob.arrayBuffer());
    entries.push({ name: file, data: bytes });
    clips.push({ ...meta, mime: meta.mime || mimeOf(file, stored.mime) });
  }
  const manifest: BackupManifest = {
    version: 1,
    app: "SONARA",
    exportedAt: Date.now(),
    clips,
  };
  entries.unshift({
    name: MANIFEST,
    data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
  });
  const zip = buildZip(entries);
  return { blob: new Blob([new Uint8Array(zip)], { type: "application/zip" }), count: clips.length };
}

export async function exportLibraryArchive(): Promise<{ count: number }> {
  const { blob, count } = await buildLibraryZip();
  const name = `sonara-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  const saved = await saveZipToDocuments(blob, name);
  if (!saved) await downloadBlob(blob, name);
  return { count };
}

async function saveZipToDocuments(blob: Blob, name: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  const data = await blobToBase64(blob);
  const native = await writePublicDocument(name, data, "application/zip");
  if (native) return true;
  try {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    await Filesystem.writeFile({
      path: `SONARA/${name}`,
      data,
      directory: Directory.Documents,
      recursive: true,
    });
    return true;
  } catch {
    return false;
  }
}

export async function autoBackupLibrary(): Promise<{ ok: boolean; count: number; error?: string }> {
  try {
    const { blob, count } = await buildLibraryZip();
    const saved = await saveZipToDocuments(blob, AUTO_NAME);
    if (!saved && Capacitor.isNativePlatform()) {
      return { ok: false, count, error: "Не удалось записать в Документы/SONARA" };
    }
    if (!saved) {
      /* web preview: skip silently, manual export still works */
      return { ok: true, count };
    }
    return { ok: true, count };
  } catch (e) {
    return { ok: false, count: 0, error: e instanceof Error ? e.message : "Сбой резервной копии" };
  }
}

let backupTimer = 0;
export function scheduleAutoBackup(enabled: boolean) {
  if (!enabled) return;
  if (backupTimer) window.clearTimeout(backupTimer);
  backupTimer = window.setTimeout(() => {
    backupTimer = 0;
    void autoBackupLibrary();
  }, 600);
}

export async function importLibraryZip(
  file: Blob,
): Promise<{ added: number; skipped: number }> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const entries = parseZip(buf);
  const byName = new Map(entries.map((e) => [e.name.replace(/\\/g, "/"), e.data]));
  const rawManifest = byName.get(MANIFEST);
  if (!rawManifest) throw new Error("В архиве нет sonara.json");
  const parsed = JSON.parse(new TextDecoder().decode(rawManifest)) as BackupManifest;
  if (!parsed || parsed.app !== "SONARA" || !Array.isArray(parsed.clips)) {
    throw new Error("Неизвестный формат резервной копии");
  }
  const existing = new Set((await listClips()).map((c) => c.id));
  let added = 0;
  let skipped = 0;
  for (const meta of parsed.clips) {
    if (!meta?.id || !meta.name) continue;
    const ext = extOf(meta);
    const data =
      byName.get(`audio/${meta.id}.${ext}`) ??
      [...byName.entries()].find(([n]) => n.startsWith(`audio/${meta.id}.`))?.[1];
    if (!data) {
      skipped += 1;
      continue;
    }
    if (existing.has(meta.id)) {
      skipped += 1;
      continue;
    }
    const blob = new Blob([new Uint8Array(data)], { type: meta.mime || mimeOf(`x.${ext}`, "audio/wav") });
    await saveClip({
      id: meta.id,
      name: meta.name,
      blob,
      duration: meta.duration,
      sampleRate: meta.sampleRate,
      channels: meta.channels,
      source: meta.source,
      mime: meta.mime,
      notes: meta.notes,
      artist: meta.artist,
      markers: sanitizeMarkers(meta.markers, meta.duration),
      chapters: sanitizeChapters(meta.chapters, meta.duration),
      transcript: meta.transcript,
      createdAt: meta.createdAt,
    });
    existing.add(meta.id);
    added += 1;
  }
  return { added, skipped };
}
