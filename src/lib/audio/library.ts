import type { ClipMeta, ClipSource, Marker, StoredClip } from "./types";
import type { Transcript } from "@/lib/voice/transcript";
export { highlightParts, type HighlightPart } from "./highlight.ts";
import { sanitizeMarkers } from "./markers";
import { sanitizeChapters, type Chapter } from "./chapters";

const DB_NAME = "sonara-library";
const DB_VERSION = 1;
const STORE = "clips";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt");
        store.createIndex("name", "name");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB error"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("tx error"));
    tx.onabort = () => reject(tx.error ?? new Error("tx abort"));
  });
}

export async function saveClip(input: {
  id?: string;
  name: string;
  blob: Blob;
  duration: number;
  sampleRate: number;
  channels: number;
  source: ClipSource;
  mime?: string;
  notes?: string;
  artist?: string;
  markers?: Marker[];
  chapters?: Chapter[];
  transcript?: Transcript | null;
  createdAt?: number;
}): Promise<StoredClip> {
  const existing = input.id ? await getClip(input.id) : null;
  const markers = sanitizeMarkers(
    input.markers !== undefined ? input.markers : existing?.markers,
    input.duration,
  );
  const chapters = sanitizeChapters(
    input.chapters !== undefined ? input.chapters : existing?.chapters,
    input.duration,
  );
  const transcript =
    input.transcript === null
      ? undefined
      : (input.transcript ?? existing?.transcript);
  const clip: StoredClip = {
    id: input.id ?? crypto.randomUUID(),
    name: input.name,
    createdAt: input.createdAt ?? existing?.createdAt ?? Date.now(),
    duration: input.duration,
    sampleRate: input.sampleRate,
    channels: input.channels,
    bytes: input.blob.size,
    source: input.source,
    mime: input.mime ?? input.blob.type ?? "audio/wav",
    notes: input.notes !== undefined ? input.notes : existing?.notes,
    artist: input.artist !== undefined ? input.artist : existing?.artist,
    markers: markers.length ? markers : undefined,
    chapters: chapters.length ? chapters : undefined,
    transcript,
    blob: input.blob,
  };
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(clip);
    await txDone(tx);
  } finally {
    db.close();
  }
  return clip;
}

export async function listClips(): Promise<ClipMeta[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    const rows = await new Promise<StoredClip[]>((resolve, reject) => {
      req.onsuccess = () => resolve((req.result as StoredClip[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return rows
      .map(({ blob: _blob, ...meta }) => meta)
      .sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    db.close();
  }
}

export async function getClip(id: string): Promise<StoredClip | null> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    return await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve((req.result as StoredClip | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function renameClip(id: string, name: string): Promise<void> {
  const clip = await getClip(id);
  if (!clip) throw new Error("Файл не найден");
  clip.name = name.trim() || clip.name;
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(clip);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteClip(id: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export function searchClips(clips: ClipMeta[], query: string): ClipMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return clips;
  return clips.filter((c) => clipMatchesQuery(c, q));
}

function clipMatchesQuery(clip: ClipMeta, q: string): boolean {
  if (clip.name.toLowerCase().includes(q)) return true;
  if ((clip.notes ?? "").toLowerCase().includes(q)) return true;
  if ((clip.artist ?? "").toLowerCase().includes(q)) return true;
  const tr = clip.transcript;
  if (tr?.text.toLowerCase().includes(q)) return true;
  if (tr?.words.some((w) => w.text.toLowerCase().includes(q))) return true;
  return false;
}

export type TranscriptHit = {
  snippet: string;
  time: number;
};

export function transcriptHits(clip: ClipMeta, query: string, limit = 3): TranscriptHit[] {
  const q = query.trim().toLowerCase();
  const words = clip.transcript?.words ?? [];
  if (!q || !words.length) return [];
  const hits: TranscriptHit[] = [];
  const parts = q.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const window = words.slice(i, i + Math.max(1, parts.length));
    const joined = window.map((w) => w.text).join(" ").toLowerCase();
    const one = words[i]!.text.toLowerCase();
    if (one.includes(q) || joined.includes(q) || parts.every((p, k) => (window[k]?.text.toLowerCase() ?? "").includes(p))) {
      const from = Math.max(0, i - 2);
      const to = Math.min(words.length, i + Math.max(parts.length, 1) + 2);
      const snippet = words.slice(from, to).map((w) => w.text).join(" ");
      const time = words[i]!.start;
      if (!hits.some((h) => Math.abs(h.time - time) < 0.12)) {
        hits.push({ snippet, time });
      }
      if (hits.length >= limit) break;
    }
  }
  return hits;
}

export function notesSnippet(clip: ClipMeta, query: string): string | null {
  const q = query.trim().toLowerCase();
  const notes = (clip.notes ?? "").trim();
  if (!q || !notes.toLowerCase().includes(q)) return null;
  const idx = notes.toLowerCase().indexOf(q);
  const a = Math.max(0, idx - 24);
  const b = Math.min(notes.length, idx + q.length + 24);
  return `${a > 0 ? "…" : ""}${notes.slice(a, b)}${b < notes.length ? "…" : ""}`;
}


export function clipsWithTranscripts(clips: ClipMeta[]): ClipMeta[] {
  return clips.filter((c) => Boolean(c.transcript && (c.transcript.text || c.transcript.words.length)));
}
