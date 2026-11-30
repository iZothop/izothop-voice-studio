import { floatTo16 } from "./dsp";
import type { ExportFormat } from "./types";

type Mp3Enc = {
  encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array;
  flush(): Int8Array;
};

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function encodeWav(buffer: AudioBuffer, bitDepth: 16 | 24 = 16): Blob {
  const numCh = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = length * blockAlign;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numCh; ch++) channels.push(buffer.getChannelData(ch));

  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch]![i] ?? 0));
      if (bitDepth === 16) {
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      } else {
        const v = Math.floor(s * 0x7fffff);
        view.setUint8(offset, v & 0xff);
        view.setUint8(offset + 1, (v >> 8) & 0xff);
        view.setUint8(offset + 2, (v >> 16) & 0xff);
        offset += 3;
      }
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}

async function encodeMp3(buffer: AudioBuffer, kbps = 192): Promise<Blob> {
  const mod = (await import("lamejs")) as {
    default?: { Mp3Encoder: new (c: number, s: number, k: number) => Mp3Enc };
    Mp3Encoder?: new (c: number, s: number, k: number) => Mp3Enc;
  };
  const Ctor = mod.default?.Mp3Encoder ?? mod.Mp3Encoder;
  if (!Ctor) throw new Error("MP3 encoder missing");
  const channels = Math.min(2, buffer.numberOfChannels);
  const encoder = new Ctor(channels, buffer.sampleRate, kbps);
  const left = floatTo16(buffer.getChannelData(0));
  const right =
    channels > 1 ? floatTo16(buffer.getChannelData(1)) : undefined;
  const frame = 1152;
  const parts: Int8Array[] = [];
  for (let i = 0; i < left.length; i += frame) {
    const l = left.subarray(i, i + frame);
    const r = right?.subarray(i, i + frame);
    const out = channels === 1 ? encoder.encodeBuffer(l) : encoder.encodeBuffer(l, r);
    if (out.length) parts.push(out);
  }
  const end = encoder.flush();
  if (end.length) parts.push(end);
  const copies = parts.map((p) => Uint8Array.from(p));
  return new Blob(copies, { type: "audio/mpeg" });
}

function mimeFor(format: ExportFormat): string[] {
  switch (format) {
    case "mp3":
      return ["audio/mpeg"];
    case "ogg":
      return ["audio/ogg;codecs=opus", "audio/ogg"];
    case "aac":
      return ["audio/mp4", "audio/aac"];
    case "webm":
      return ["audio/webm;codecs=opus", "audio/webm"];
    default:
      return ["audio/wav"];
  }
}

function pickMime(format: ExportFormat): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const mime of mimeFor(format)) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return null;
}

async function captureEncoded(
  buffer: AudioBuffer,
  format: ExportFormat,
  bitrate?: number,
): Promise<Blob> {
  const mime = pickMime(format);
  if (!mime) throw new Error("Формат не поддерживается в этом браузере");
  const ctx = new AudioContext({ sampleRate: buffer.sampleRate });
  try {
    const dest = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(dest);
    const rec = new MediaRecorder(dest.stream, {
      mimeType: mime,
      ...(bitrate ? { audioBitsPerSecond: bitrate * 1000 } : {}),
    });
    const chunks: BlobPart[] = [];
    const done = new Promise<Blob>((resolve, reject) => {
      rec.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onerror = () => reject(new Error("Ошибка кодирования"));
      rec.onstop = () => resolve(new Blob(chunks, { type: mime }));
    });
    rec.start(100);
    src.start();
    await new Promise<void>((resolve) => {
      src.onended = () => resolve();
    });
    await new Promise((r) => setTimeout(r, 60));
    rec.stop();
    const blob = await done;
    return blob;
  } finally {
    await ctx.close();
  }
}

export async function encodeAudio(
  buffer: AudioBuffer,
  format: ExportFormat,
  opts?: { bitDepth?: 16 | 24; bitrate?: number },
): Promise<{ blob: Blob; mime: string; ext: string }> {
  if (format === "wav") {
    const blob = encodeWav(buffer, opts?.bitDepth === 24 ? 24 : 16);
    return { blob, mime: "audio/wav", ext: "wav" };
  }
  if (format === "mp3") {
    try {
      const blob = await encodeMp3(buffer, opts?.bitrate ?? 192);
      return { blob, mime: "audio/mpeg", ext: "mp3" };
    } catch {
      const blob = await captureEncoded(buffer, "mp3");
      return { blob, mime: blob.type || "audio/mpeg", ext: "mp3" };
    }
  }
  const ext = format === "aac" ? "m4a" : format;
  try {
    const blob = await captureEncoded(buffer, format, opts?.bitrate);
    return { blob, mime: blob.type, ext };
  } catch {
    return { blob: encodeWav(buffer, opts?.bitDepth === 24 ? 24 : 16), mime: "audio/wav", ext: "wav" };
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("read error"));
    reader.readAsDataURL(blob);
  });
}

function anchorDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

/** Saves a file. In the Capacitor APK writes to Documents and opens the share sheet. */
export async function downloadBlob(blob: Blob, filename: string) {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor.isNativePlatform()) {
      const { Filesystem, Directory } = await import("@capacitor/filesystem");
      const { Share } = await import("@capacitor/share");
      const safe = filename.replace(/[\\/:*?"<>|]+/g, "_");
      const written = await Filesystem.writeFile({
        path: `SONARA/${safe}`,
        data: await blobToBase64(blob),
        directory: Directory.Documents,
        recursive: true,
      });
      try {
        await Share.share({ title: safe, files: [written.uri] });
      } catch {
        /* user cancelled the sheet; the file is already saved */
      }
      return;
    }
  } catch {
    /* no Capacitor runtime — fall through */
  }
  anchorDownload(blob, filename);
}
