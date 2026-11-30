import { fadeBuffer } from "@/lib/audio/dsp";
import { concatBuffers } from "@/lib/audio/edit";
import { encodeWav } from "@/lib/audio/encode";
import { getEngine } from "@/lib/audio/engine";
import { normalizeLoudness } from "@/lib/audio/lufs";
import { MAX_TEXT_CHARS, TTS_CHUNK_CHARS } from "./limits";
import { splitTtsChunks } from "./tts-chunks";
import { synthesizeSpeech } from "@/lib/voice/api";
import { clampTtsSpeed, prepareTtsSegments, type TtsMarkupOptions } from "./tts-markup";
import { applyAutoStress } from "./auto-stress";

export type TtsProgress = {
  current: number;
  total: number;
  label: string;
};

const CROSSFADE = 0.02;
const TARGET_LUFS = -16;

function decodeBase64Audio(audio: string, mime: string): Blob {
  const bin = Uint8Array.from(atob(audio), (c) => c.charCodeAt(0));
  return new Blob([bin], { type: mime || "audio/mpeg" });
}

function crossfadeJoin(a: AudioBuffer, b: AudioBuffer, fadeSec = CROSSFADE): AudioBuffer {
  const left = fadeBuffer(a, 0, fadeSec);
  const right = fadeBuffer(b, fadeSec, 0);
  return concatBuffers(left, right);
}

function makeSilence(seconds: number, like: AudioBuffer): AudioBuffer {
  const frames = Math.max(1, Math.round(Math.max(0, seconds) * like.sampleRate));
  const channels = Math.max(1, like.numberOfChannels);
  try {
    const ctx = new OfflineAudioContext(channels, frames, like.sampleRate);
    return ctx.createBuffer(channels, frames, like.sampleRate);
  } catch {
    return new AudioBuffer({
      length: frames,
      numberOfChannels: channels,
      sampleRate: like.sampleRate,
    });
  }
}

async function hold(kind: "stt" | "tts", run: (report: (text: string) => void) => Promise<unknown>) {
  let work: typeof import("@/lib/native/sonara-work").withBackgroundWork | null = null;
  try {
    work = (await import("@/lib/native/sonara-work")).withBackgroundWork;
  } catch {
    work = null;
  }
  if (!work) return run(() => undefined);
  return work(kind, run);
}

/**
 * Synthesize up to MAX_TEXT_CHARS, splitting on sentence/paragraph boundaries
 * into requests within the xAI per-request cap. Parts are normalized to the
 * same loudness and joined with a short fade so the clip has no clicks.
 * Ellipsis, empty lines and poetry line breaks become exact silences.
 */
export async function synthesizeLongText(opts: {
  text: string;
  voiceId: string;
  language: string;
  speed?: number;
  poetry?: boolean;
  pauseSec?: number;
  autoStress?: boolean;
  onProgress?: (p: TtsProgress) => void;
}): Promise<{ ok: true; blob: Blob; mime: string } | { ok: false; error: string }> {
  const text = opts.text.trim();
  if (!text) return { ok: false, error: "Введите текст" };
  if (text.length > MAX_TEXT_CHARS) {
    return { ok: false, error: `Максимум ${MAX_TEXT_CHARS} символов` };
  }
  const markup: TtsMarkupOptions = { poetry: opts.poetry, pauseSec: opts.pauseSec };
  const prepared = opts.autoStress ? applyAutoStress(text).text : text;
  const segments = prepareTtsSegments(prepared, markup);
  const textChunks: string[] = [];
  const plan: Array<{ kind: "text"; index: number } | { kind: "silence"; seconds: number }> = [];
  for (const seg of segments) {
    if (seg.kind === "silence") {
      plan.push(seg);
      continue;
    }
    const bits = splitTtsChunks(seg.text, TTS_CHUNK_CHARS);
    for (const bit of bits) {
      plan.push({ kind: "text", index: textChunks.length });
      textChunks.push(bit);
    }
  }
  if (!textChunks.length) return { ok: false, error: "Введите текст" };

  const speed = clampTtsSpeed(opts.speed);

  return (await hold("tts", async (report) => {
    const engine = getEngine();
    await engine.ensure();

    const pieces: Array<{ kind: "audio"; buffer: AudioBuffer } | { kind: "silence"; seconds: number }> = [];
    let done = 0;
    for (const step of plan) {
      if (step.kind === "silence") {
        pieces.push(step);
        continue;
      }
      done += 1;
      const label =
        textChunks.length > 1 ? `Фрагмент ${done} из ${textChunks.length}` : "Синтез…";
      report(label);
      opts.onProgress?.({ current: done, total: textChunks.length, label });
      const res = await synthesizeSpeech({
        data: {
          text: textChunks[step.index]!,
          voiceId: opts.voiceId,
          language: opts.language,
          speed,
        },
      });
      if (!res.ok) return res;
      const blob = decodeBase64Audio(res.audio, res.mime);
      const raw = await engine.decodeBlob(blob);
      const { buffer } = normalizeLoudness(raw, TARGET_LUFS);
      pieces.push({ kind: "audio", buffer });
    }

    const audioParts = pieces.filter((p): p is { kind: "audio"; buffer: AudioBuffer } => p.kind === "audio");
    if (!audioParts.length) return { ok: false, error: "Пустой ответ синтеза" };

    let mixed: AudioBuffer | null = null;
    let lastWasAudio = false;
    const like = audioParts[0]!.buffer;
    for (const piece of pieces) {
      if (piece.kind === "silence") {
        const silence = makeSilence(piece.seconds, like);
        mixed = mixed ? concatBuffers(mixed, silence) : silence;
        lastWasAudio = false;
        continue;
      }
      if (!mixed) {
        mixed = piece.buffer;
      } else if (lastWasAudio) {
        mixed = crossfadeJoin(mixed, piece.buffer);
      } else {
        mixed = concatBuffers(mixed, piece.buffer);
      }
      lastWasAudio = true;
    }
    const { buffer } = normalizeLoudness(mixed!, TARGET_LUFS);
    const out = encodeWav(buffer);
    return { ok: true, blob: out, mime: "audio/wav" };
  })) as { ok: true; blob: Blob; mime: string } | { ok: false; error: string };
}
