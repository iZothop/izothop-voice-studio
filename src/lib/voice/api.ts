import { localizeVoiceError } from "./errors";
import { createServerFn } from "@tanstack/react-start";
import { parseSttBody, type Transcript } from "./transcript";

export { TTS_VOICES } from "./voices";
export type { Transcript, TranscriptWord } from "./transcript";

const MAX_TTS_CHARS = 50_000;
const MAX_STT_BYTES = 8_000_000;

export type TtsResult =
  | { ok: true; mime: string; audio: string }
  | { ok: false; error: string };

export const synthesizeSpeech = createServerFn({ method: "POST" })
  .validator((input: { text: string; voiceId: string; language: string; speed?: number }) => {
    const text = input.text.trim();
    if (!text) throw new Error("Введите текст");
    if (text.length > MAX_TTS_CHARS) {
      throw new Error(`Максимум ${MAX_TTS_CHARS} символов`);
    }
    const voiceId = input.voiceId || "eve";
    const language = input.language || "ru";
    const speed =
      typeof input.speed === "number" && Number.isFinite(input.speed)
        ? Math.round(Math.min(1.5, Math.max(0.7, input.speed)) * 100) / 100
        : undefined;
    return { text, voiceId, language, speed };
  })
  .handler(async ({ data }): Promise<TtsResult> => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "Синтез Grok сейчас недоступен" };
    }
    const res = await fetch("https://api.x.ai/v1/tts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        text: data.text,
        voice_id: data.voiceId,
        language: data.language,
        ...(data.speed !== undefined ? { speed: data.speed } : {}),
        output_format: { codec: "wav", sample_rate: 44100 },
      }),
    });
    if (!res.ok) {
      let detail = `Ошибка синтеза ${res.status}`;
      try {
        const body = (await res.json()) as { error?: { message?: string } | string };
        if (typeof body.error === "string") detail = body.error;
        else if (body.error?.message) detail = body.error.message;
      } catch {
        /* keep status */
      }
      return { ok: false, error: detail };
    }
    const buf = await res.arrayBuffer();
    const mime = res.headers.get("content-type") || "audio/mpeg";
    return {
      ok: true,
      mime,
      audio: Buffer.from(buf).toString("base64"),
    };
  });

export type SttResult =
  | { ok: true; text: string; transcript: Transcript }
  | { ok: false; error: string };

export const transcribeSpeech = createServerFn({ method: "POST" })
  .validator((input: { audioBase64: string; mime: string }) => {
    if (!input.audioBase64) throw new Error("Нет аудио");
    if (input.audioBase64.length > MAX_STT_BYTES * 1.4) {
      throw new Error("Файл слишком большой для расшифровки");
    }
    return { audioBase64: input.audioBase64, mime: input.mime || "audio/wav" };
  })
  .handler(async ({ data }): Promise<SttResult> => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "Расшифровка сейчас недоступна" };
    }
    const bin = Buffer.from(data.audioBase64, "base64");
    const form = new FormData();
    form.append("model", "grok-voice-transcribe-2.0");
    form.append("language", "ru");
    form.append("format", "true");
    form.append("diarize", "true");
    form.append(
      "file",
      new Blob([bin], { type: data.mime }),
      data.mime.includes("mpeg") ? "clip.mp3" : "clip.wav",
    );
    const res = await fetch("https://api.x.ai/v1/stt", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!res.ok) {
      return { ok: false, error: `Ошибка расшифровки ${res.status}` };
    }
    const body: unknown = await res.json();
    const transcript = parseSttBody(body);
    return { ok: true, text: transcript.text, transcript };
  });

const MAX_CLONE_BYTES = 3_200_000;

export type CloneCode = "gated" | "region" | "bad" | "other";

export type CloneResult =
  | { ok: true; voiceId: string; name: string }
  | { ok: false; error: string; code: CloneCode };

function readErrorMessage(raw: string): string {
  try {
    const body = JSON.parse(raw) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof body.error === "string") return body.error;
    if (body.error?.message) return body.error.message;
    if (body.message) return body.message;
  } catch {
    /* plain text */
  }
  return raw.replace(/\s+/g, " ").trim().slice(0, 240);
}

function mapCloneError(status: number, raw: string): CloneResult {
  const message = readErrorMessage(raw);
  const blob = `${status} ${message}`.toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    /enterprise|not authorized|permission|forbidden|gated|plan/.test(blob)
  ) {
    return {
      ok: false,
      code: "gated",
      error: localizeVoiceError("Custom voices are not enabled for this team.", "clone"),
    };
  }
  if (/illinois|region|country|not available in your|geo/.test(blob)) {
    return {
      ok: false,
      code: "region",
      error: localizeVoiceError("Custom Voices is currently only available in the United States, with the exception of Illinois.", "clone"),
    };
  }
  if (status === 400 || status === 413 || status === 422) {
    return {
      ok: false,
      code: "bad",
      error: message
        ? `Образец не принят: ${message}`
        : "Образец не принят. Нужна живая речь до 75 секунд.",
    };
  }
  return {
    ok: false,
    code: "other",
    error: message || `Не удалось создать голос (${status})`,
  };
}

export const createCustomVoice = createServerFn({ method: "POST" })
  .validator(
    (input: { audioBase64: string; name: string; language: string }) => {
      if (!input.audioBase64 || input.audioBase64.length < 8_000) {
        throw new Error("Образец слишком короткий");
      }
      if (input.audioBase64.length > MAX_CLONE_BYTES * 1.4) {
        throw new Error("Образец слишком большой — говорите до 75 секунд");
      }
      const name = input.name.trim().slice(0, 48) || "Мой голос";
      const language = input.language === "en" ? "en" : "ru";
      return { audioBase64: input.audioBase64, name, language };
    },
  )
  .handler(async ({ data }): Promise<CloneResult> => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false, code: "other", error: "Синтез сейчас недоступен" };
    const bin = Buffer.from(data.audioBase64, "base64");
    if (bin.byteLength < 8_000) {
      return { ok: false, code: "bad", error: "Образец слишком короткий" };
    }
    if (bin.byteLength > MAX_CLONE_BYTES) {
      return { ok: false, code: "bad", error: "Образец слишком большой" };
    }
    const form = new FormData();
    form.append("name", data.name);
    form.append("language", data.language);
    form.append("use_case", "narration");
    form.append("file", new Blob([bin], { type: "audio/wav" }), "voice.wav");
    let res: Response;
    try {
      res = await fetch("https://api.x.ai/v1/custom-voices", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(150_000),
      });
    } catch {
      return { ok: false, code: "other", error: "Сервер не ответил. Попробуйте ещё раз." };
    }
    const raw = await res.text();
    if (!res.ok) return mapCloneError(res.status, raw);
    let body: { voice_id?: string; name?: string };
    try {
      body = JSON.parse(raw) as { voice_id?: string; name?: string };
    } catch {
      return { ok: false, code: "other", error: "Непонятный ответ сервера" };
    }
    const voiceId = body.voice_id?.trim().toLowerCase() ?? "";
    if (!/^[a-z0-9]{8}$/.test(voiceId)) {
      return { ok: false, code: "other", error: "Сервер не вернул голос" };
    }
    return { ok: true, voiceId, name: body.name?.trim() || data.name };
  });

export const deleteCustomVoice = createServerFn({ method: "POST" })
  .validator((input: { voiceId: string }) => {
    const voiceId = input.voiceId.trim().toLowerCase();
    if (!/^[a-z0-9]{8}$/.test(voiceId)) throw new Error("Неверный ID голоса");
    return { voiceId };
  })
  .handler(async ({ data }): Promise<{ ok: true; remote: boolean } | { ok: false; error: string }> => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: true, remote: false };
    try {
      const res = await fetch(`https://api.x.ai/v1/custom-voices/${data.voiceId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok || res.status === 404) return { ok: true, remote: res.ok };
      return { ok: false, error: "Не удалось удалить голос на сервере" };
    } catch {
      return { ok: false, error: "Сервер не ответил" };
    }
  });


export type SpellHit = { word: string; s?: string[]; pos: number; len: number; code?: number };
export type SpellResult = { ok: true; hits: SpellHit[] } | { ok: false; error: string };
export type ProofResult = { ok: true; text: string } | { ok: false; error: string };

export const checkSpelling = createServerFn({ method: "POST" })
  .validator((input: { text: string; lang?: string }) => ({
    text: input.text ?? "",
    lang: input.lang || "ru",
  }))
  .handler(async ({ data }): Promise<SpellResult> => {
    const text = data.text;
    if (!text.trim()) return { ok: true, hits: [] };
    try {
      const hits: SpellHit[] = [];
      const chunk = 10_000;
      for (let offset = 0; offset < text.length; offset += chunk) {
        const piece = text.slice(offset, offset + chunk);
        const form = new URLSearchParams();
        form.set("text", piece);
        form.set("lang", data.lang);
        form.set("options", "6");
        const res = await fetch("https://speller.yandex.net/services/spellservice.json/checkText", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
          body: form,
        });
        if (!res.ok) return { ok: false, error: "Сервис проверки орфографии недоступен" };
        const rows = (await res.json()) as SpellHit[];
        if (Array.isArray(rows)) {
          for (const row of rows) hits.push({ ...row, pos: (row.pos ?? 0) + offset });
        }
      }
      return { ok: true, hits };
    } catch {
      return { ok: false, error: "Не удалось проверить орфографию" };
    }
  });

export const proofreadText = createServerFn({ method: "POST" })
  .validator((input: { text: string }) => ({ text: input.text ?? "" }))
  .handler(async ({ data }): Promise<ProofResult> => {
    const text = data.text;
    if (!text.trim()) return { ok: true, text: "" };
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false, error: "Проверка пунктуации сейчас недоступна" };
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "grok-4.3",
        temperature: 0,
        reasoning_effort: "none",
        messages: [
          {
            role: "system",
            content:
              "Ты корректор русского и английского текста. Исправь только пунктуацию, заглавные буквы и очевидные опечатки. Не меняй, не добавляй и не удаляй слова, не перефразируй. Сохрани порядок слов. Верни только исправленный текст, без кавычек и пояснений.",
          },
          { role: "user", content: text },
        ],
      }),
    });
    if (!res.ok) return { ok: false, error: "Не удалось проверить пунктуацию" };
    const payload = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return { ok: true, text: payload.choices?.[0]?.message?.content?.trim() || text };
  });

export type TranslateResult = { ok: true; text: string; target: string } | { ok: false; error: string };
export type StressJobResult = { ok: true; text: string } | { ok: false; error: string };
export type SummarizeJobResult =
  | { ok: true; summary: string; tasks: string[]; chapters: Array<{ title: string; quote?: string; start?: number }> }
  | { ok: false; error: string };

const WEB_PROXY_HINT = "Эта функция доступна в приложении iZothop Voice Studio с голосовым прокси.";

export async function markStressWithModel(
  _input: { text: string } | { data: { text: string } },
): Promise<StressJobResult> {
  return { ok: false, error: WEB_PROXY_HINT };
}

export async function translateSpeechText(
  _input: { text: string; target?: string } | { data: { text: string; target?: string } },
): Promise<TranslateResult> {
  return { ok: false, error: WEB_PROXY_HINT };
}

export async function summarizeTranscript(
  _input: { text: string } | { data: { text: string } },
): Promise<SummarizeJobResult> {
  return { ok: false, error: WEB_PROXY_HINT };
}
