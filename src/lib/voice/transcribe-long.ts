import { encodeWav } from "@/lib/audio/encode";
import { mergeChunkTranscripts, planSttRanges } from "./stt-chunks";
import { prepareSttBuffer, sliceSttRange } from "@/lib/audio/stt-prep";
import { transcribeSpeech, type SttResult } from "@/lib/voice/api";
import type { Transcript } from "./transcript.ts";
import { STT_OVERLAP_SEC } from "./limits";

export type SttProgress = {
  current: number;
  total: number;
  label: string;
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? "");
      const i = s.indexOf(",");
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsDataURL(blob);
  });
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

/** Downmix, resample, split into ~90 s windows, transcribe, merge timestamps. */
export async function transcribeAudio(
  buffer: AudioBuffer,
  opts?: { onProgress?: (p: SttProgress) => void },
): Promise<SttResult> {
  return (await hold("stt", async (report) => {
    const prepared = prepareSttBuffer(buffer);
    const ranges = planSttRanges(prepared.duration);
    const total = ranges.length;
    const parts: Array<{ range: (typeof ranges)[number]; transcript: Transcript }> = [];

    for (const range of ranges) {
      const label = total > 1 ? `Фрагмент ${range.index + 1} из ${total}` : "Расшифровка…";
      report(label);
      opts?.onProgress?.({ current: range.index + 1, total, label });
      const slice = sliceSttRange(prepared, range);
      const blob = encodeWav(slice, 16);
      const audioBase64 = await blobToBase64(blob);
      const res = await transcribeSpeech({ data: { audioBase64, mime: "audio/wav" } });
      if (!res.ok) return res;
      parts.push({ range, transcript: res.transcript });
    }

    const transcript = mergeChunkTranscripts(parts, STT_OVERLAP_SEC, prepared.duration);
    return { ok: true, text: transcript.text, transcript };
  })) as SttResult;
}
