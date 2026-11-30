/**
 * Minimal ID3v2.4 writer: TIT2, TPE1, TALB, APIC, CTOC, CHAP.
 * Prepends a tag to an existing MP3 bitstream (strips a previous ID3 if present).
 */

export type Id3Chapter = {
  title: string;
  start: number;
  end: number;
};

export type Id3Meta = {
  title?: string;
  artist?: string;
  album?: string;
  cover?: { mime: string; bytes: Uint8Array };
  chapters?: Id3Chapter[];
};

function encUtf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function synchsafe(n: number): Uint8Array {
  const v = Math.max(0, n) >>> 0;
  return Uint8Array.of(
    (v >>> 21) & 0x7f,
    (v >>> 14) & 0x7f,
    (v >>> 7) & 0x7f,
    v & 0x7f,
  );
}

function u32be(n: number): Uint8Array {
  const v = n >>> 0;
  return Uint8Array.of((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}

function latinFrameId(id: string): Uint8Array {
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) out[i] = id.charCodeAt(i) || 0;
  return out;
}

function frame(id: string, data: Uint8Array): Uint8Array {
  return concatBytes([latinFrameId(id), synchsafe(data.length), Uint8Array.of(0, 0), data]);
}

/** Text frame: encoding 0x03 UTF-8, terminated. */
function textFrame(id: string, value: string): Uint8Array {
  const body = concatBytes([Uint8Array.of(0x03), encUtf8(value), Uint8Array.of(0)]);
  return frame(id, body);
}

function cString(s: string): Uint8Array {
  return concatBytes([encUtf8(s), Uint8Array.of(0)]);
}

function apicFrame(mime: string, bytes: Uint8Array): Uint8Array {
  const safeMime = mime.toLowerCase().includes("png") ? "image/png" : "image/jpeg";
  const data = concatBytes([
    Uint8Array.of(0x03),
    cString(safeMime),
    Uint8Array.of(0x03), // front cover
    cString(""),
    bytes,
  ]);
  return frame("APIC", data);
}

function chapId(i: number): string {
  return `ch${String(i + 1).padStart(3, "0")}`;
}

function chapFrame(id: string, startMs: number, endMs: number, title: string): Uint8Array {
  const sub = textFrame("TIT2", title);
  const data = concatBytes([
    cString(id),
    u32be(Math.max(0, Math.round(startMs))),
    u32be(Math.max(0, Math.round(endMs))),
    Uint8Array.of(0xff, 0xff, 0xff, 0xff),
    Uint8Array.of(0xff, 0xff, 0xff, 0xff),
    sub,
  ]);
  return frame("CHAP", data);
}

function ctocFrame(childIds: string[], title = "Оглавление"): Uint8Array {
  const kids = childIds.map((id) => cString(id));
  const data = concatBytes([
    cString("toc"),
    Uint8Array.of(0x03, childIds.length & 0xff), // top-level + ordered, entry count
    ...kids,
    textFrame("TIT2", title),
  ]);
  return frame("CTOC", data);
}

export function buildId3Tag(meta: Id3Meta): Uint8Array {
  const frames: Uint8Array[] = [];
  if (meta.title?.trim()) frames.push(textFrame("TIT2", meta.title.trim().slice(0, 200)));
  if (meta.artist?.trim()) frames.push(textFrame("TPE1", meta.artist.trim().slice(0, 200)));
  if (meta.album?.trim()) frames.push(textFrame("TALB", meta.album.trim().slice(0, 200)));
  if (meta.cover && meta.cover.bytes.length) {
    frames.push(apicFrame(meta.cover.mime, meta.cover.bytes));
  }
  const chapters = (meta.chapters ?? []).filter((c) => c.end > c.start);
  if (chapters.length) {
    const ids = chapters.map((_, i) => chapId(i));
    frames.push(ctocFrame(ids));
    chapters.forEach((c, i) => {
      frames.push(chapFrame(ids[i]!, c.start * 1000, c.end * 1000, c.title || `Глава ${i + 1}`));
    });
  }
  if (!frames.length) return new Uint8Array(0);
  const body = concatBytes(frames);
  return concatBytes([encUtf8("ID3"), Uint8Array.of(0x04, 0x00, 0x00), synchsafe(body.length), body]);
}

export function stripId3(mp3: Uint8Array): Uint8Array {
  if (mp3.length >= 10 && mp3[0] === 0x49 && mp3[1] === 0x44 && mp3[2] === 0x33) {
    const size =
      ((mp3[6]! & 0x7f) << 21) |
      ((mp3[7]! & 0x7f) << 14) |
      ((mp3[8]! & 0x7f) << 7) |
      (mp3[9]! & 0x7f);
    const start = 10 + size;
    if (start > 10 && start < mp3.length) return mp3.subarray(start);
  }
  return mp3;
}

export function tagMp3(mp3: Uint8Array, meta: Id3Meta): Uint8Array {
  const tag = buildId3Tag(meta);
  if (!tag.length) return mp3;
  const audio = stripId3(mp3);
  return concatBytes([tag, audio]);
}

export async function tagMp3Blob(blob: Blob, meta: Id3Meta): Promise<Blob> {
  const src = new Uint8Array(await blob.arrayBuffer());
  const tagged = tagMp3(src, meta);
  const copy = new Uint8Array(tagged.byteLength);
  copy.set(tagged);
  return new Blob([copy], { type: "audio/mpeg" });
}
