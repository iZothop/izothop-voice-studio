import { parseSttBody, type Transcript } from "./transcript";
import { isCloneDisabledError, localizeVoiceError } from "./errors";
import {
  NEEDS_CONNECTION,
  connectionForRequest,
  jsonHeaders,
  loadConnection,
  type ResolvedConnection,
} from "./connection";
import { PROOF_SYSTEM, STRESS_SYSTEM, SUMMARIZE_SYSTEM, TRANSLATE_SYSTEM, grokComplete, identityKey, stripFence } from "./direct-jobs";
import { buildMultipart, bytesToBase64, decodeText, header, nativeRequest, type HttpResponse } from "../native/sonara-http.ts";
export { TTS_VOICES } from "./voices";
export type { Transcript, TranscriptWord } from "./transcript";

export type TtsResult =
  | { ok: true; mime: string; audio: string }
  | { ok: false; error: string };

export type SttResult =
  | { ok: true; text: string; transcript: Transcript }
  | { ok: false; error: string };

export type CloneCode = "gated" | "region" | "bad" | "other";

export type CloneResult =
  | { ok: true; voiceId: string; name: string }
  | { ok: false; error: string; code: CloneCode };

type DataArg<T> = T | { data: T };

function clampSpeed(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const n = Math.round(Math.min(1.5, Math.max(0.7, value)) * 100) / 100;
  return n;
}

function unwrap<T>(input: DataArg<T>): T {
  if (input && typeof input === "object" && "data" in (input as object)) {
    return (input as { data: T }).data;
  }
  return input as T;
}

function missing(): string {
  return NEEDS_CONNECTION;
}

async function resolveRoute() {
  const cfg = await loadConnection();
  const route = connectionForRequest(cfg);
  return { cfg, route };
}

function parseErrorBody(res: HttpResponse, fallback: string): string {
  if (res.status === 401) return "Нет доступа. Проверьте ключ xAI или токен прокси в настройках.";
  if (res.status === 429) return "Слишком много запросов. Подождите минуту.";
  if (res.status === 413) return "Файл слишком большой.";
  const type = header(res, "content-type");
  const text = decodeText(res.body).replace(/\s+/g, " ").trim();
  if (type.includes("application/json") && text) {
    try {
      const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      if (typeof body.error === "string") return body.error;
      if (body.error && typeof body.error === "object" && body.error.message) return body.error.message;
      if (body.message) return body.message;
    } catch {
      /* fallback */
    }
  }
  if (text) return text.slice(0, 240);
  return `${fallback} ${res.status}`;
}

async function callJson(
  route: NonNullable<ReturnType<typeof connectionForRequest>>,
  path: string,
  body: unknown,
  timeoutMs = 90_000,
): Promise<HttpResponse> {
  return nativeRequest({
    url: `${route.base}${path}`,
    method: "POST",
    headers: jsonHeaders(route, true),
    body: JSON.stringify(body),
    timeoutMs,
  });
}

function audioBytesFromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function synthesizeSpeech(
  input: DataArg<{ text: string; voiceId: string; language: string; speed?: number }>,
): Promise<TtsResult> {
  const data = unwrap(input);
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing() };
  try {
    const res = await callJson(
      route,
      "/v1/tts",
      {
        text: data.text,
        voice_id: data.voiceId,
        language: data.language,
        ...(clampSpeed(data.speed) !== undefined ? { speed: clampSpeed(data.speed) } : {}),
        output_format: { codec: "wav", sample_rate: 44100 },
      },
      120_000,
    );
    if (res.status >= 400) return { ok: false, error: localizeVoiceError(parseErrorBody(res, "Ошибка синтеза"), "tts") };
    const mime = header(res, "content-type") || "audio/mpeg";
    return { ok: true, mime, audio: bytesToBase64(res.body) };
  } catch {
    return { ok: false, error: localizeVoiceError("Не удалось связаться с xAI или прокси", "tts") };
  }
}

export async function transcribeSpeech(
  input: DataArg<{ audioBase64: string; mime: string }>,
): Promise<SttResult> {
  const data = unwrap(input);
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing() };
  try {
    const bytes = audioBytesFromBase64(data.audioBase64);
    const mime = data.mime || "audio/wav";
    const fileName = mime.includes("mpeg") ? "clip.mp3" : "clip.wav";
    const form = buildMultipart([
      { name: "model", value: "grok-voice-transcribe-2.0" },
      { name: "language", value: "ru" },
      { name: "format", value: "true" },
      { name: "diarize", value: "true" },
      { name: "file", value: bytes, fileName, mime },
    ]);
    const res = await nativeRequest({
      url: `${route.base}/v1/stt`,
      method: "POST",
      headers: { ...jsonHeaders(route, false), "Content-Type": form.contentType },
      body: form.body,
      timeoutMs: 120_000,
    });
    if (res.status >= 400) return { ok: false, error: localizeVoiceError(parseErrorBody(res, "Ошибка расшифровки"), "stt") };
    const body: unknown = JSON.parse(decodeText(res.body));
    const transcript = parseSttBody(body);
    return { ok: true, text: transcript.text, transcript };
  } catch {
    return { ok: false, error: localizeVoiceError("Не удалось связаться с xAI или прокси", "stt") };
  }
}

export async function createCustomVoice(
  input: DataArg<{ audioBase64: string; name: string; language: string }>,
): Promise<CloneResult> {
  const data = unwrap(input);
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing(), code: "other" };
  try {
    const bytes = audioBytesFromBase64(data.audioBase64);
    const form = buildMultipart([
      { name: "name", value: data.name },
      { name: "language", value: data.language },
      { name: "use_case", value: "narration" },
      { name: "file", value: bytes, fileName: "voice.wav", mime: "audio/wav" },
    ]);
    const res = await nativeRequest({
      url: `${route.base}/v1/custom-voices`,
      method: "POST",
      headers: { ...jsonHeaders(route, false), "Content-Type": form.contentType },
      body: form.body,
      timeoutMs: 150_000,
    });
    if (res.status >= 400) {
      const error = parseErrorBody(res, "Не удалось создать голос");
      const code: CloneCode = isCloneDisabledError(error, res.status)
        ? "gated"
        : /illinois|region|not available/i.test(error)
          ? "region"
          : "other";
      return { ok: false, error: localizeVoiceError(error, "clone"), code };
    }
    const body = JSON.parse(decodeText(res.body)) as { voice_id?: string; name?: string };
    const voiceId = body.voice_id?.trim().toLowerCase() ?? "";
    if (!/^[a-z0-9]{8}$/.test(voiceId)) {
      return { ok: false, error: "Сервер не вернул голос", code: "other" };
    }
    return { ok: true, voiceId, name: body.name?.trim() || data.name };
  } catch {
    return { ok: false, error: localizeVoiceError("Не удалось связаться с xAI или прокси", "clone"), code: "other" };
  }
}

export async function deleteCustomVoice(
  input: DataArg<{ voiceId: string }>,
): Promise<{ ok: true; remote: boolean } | { ok: false; error: string }> {
  const data = unwrap(input);
  const { route } = await resolveRoute();
  if (!route) return { ok: true, remote: false };
  try {
    const res = await nativeRequest({
      url: `${route.base}/v1/custom-voices/${data.voiceId}`,
      method: "DELETE",
      headers: jsonHeaders(route, false),
      timeoutMs: 30_000,
    });
    if (res.status < 400 || res.status === 404) return { ok: true, remote: res.status < 400 };
    return { ok: false, error: parseErrorBody(res, "Не удалось удалить голос") };
  } catch {
    return { ok: false, error: "Не удалось связаться с xAI или прокси" };
  }
}

export type SpellHit = { word: string; s?: string[]; pos: number; len: number; code?: number };
export type SpellResult = { ok: true; hits: SpellHit[] } | { ok: false; error: string };
export type ProofResult = { ok: true; text: string } | { ok: false; error: string };

export async function checkSpelling(input: DataArg<{ text: string; lang?: string }>): Promise<SpellResult> {
  const data = unwrap(input);
  const text = data.text ?? "";
  if (!text.trim()) return { ok: true, hits: [] };
  const { route } = await resolveRoute();
  if (route?.kind === "proxy") {
    try {
      const res = await callJson(route, "/v1/spell", { text, lang: data.lang || "ru" }, 25_000);
      if (res.status < 400) {
        const body = JSON.parse(decodeText(res.body)) as { hits?: SpellHit[] };
        return { ok: true, hits: Array.isArray(body.hits) ? body.hits : [] };
      }
    } catch {
      /* fall through to Yandex */
    }
  }
  try {
    const hits: SpellHit[] = [];
    const chunk = 10_000;
    for (let offset = 0; offset < text.length; offset += chunk) {
      const piece = text.slice(offset, offset + chunk);
      const form = new URLSearchParams();
      form.set("text", piece);
      form.set("lang", data.lang || "ru");
      form.set("options", "6");
      const res = await nativeRequest({
        url: "https://speller.yandex.net/services/spellservice.json/checkText",
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: form.toString(),
        timeoutMs: 20_000,
      });
      if (res.status >= 400) return { ok: false, error: "Сервис проверки орфографии недоступен" };
      const rows = JSON.parse(decodeText(res.body)) as SpellHit[];
      if (Array.isArray(rows)) {
        for (const row of rows) hits.push({ ...row, pos: (row.pos ?? 0) + offset });
      }
    }
    return { ok: true, hits };
  } catch {
    return { ok: false, error: "Не удалось проверить орфографию" };
  }
}

export type TranslateResult = { ok: true; text: string; target: string } | { ok: false; error: string };
export type StressJobResult = { ok: true; text: string } | { ok: false; error: string };
export type SummarizeJobResult =
  | { ok: true; summary: string; tasks: string[]; chapters: Array<{ title: string; quote?: string; start?: number }> }
  | { ok: false; error: string };

async function runChatJob(
  route: NonNullable<ReturnType<typeof connectionForRequest>>,
  path: string,
  payload: unknown,
  system: string,
  user: string,
): Promise<{ ok: true; text: string } | { ok: false; error: string; status?: number }> {
  if (route.kind === "direct" && route.apiKey) {
    const res = await grokComplete(route.apiKey, system, user);
    if (!res.ok) return { ok: false, error: res.error || "model error", status: res.status };
    return { ok: true, text: res.text };
  }
  const res = await callJson(route, path, payload);
  if (res.status >= 400) return { ok: false, error: parseErrorBody(res, "Ошибка запроса"), status: res.status };
  return { ok: true, text: decodeText(res.body) };
}

export async function proofreadText(input: DataArg<{ text: string }>): Promise<ProofResult> {
  const data = unwrap(input);
  const text = data.text ?? "";
  if (!text.trim()) return { ok: true, text: "" };
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing() };
  try {
    const res = await runChatJob(route, "/v1/proofread", { text }, PROOF_SYSTEM, text);
    if (!res.ok) return { ok: false, error: localizeVoiceError(res.error, "tts") };
    if (route.kind === "direct") return { ok: true, text: stripFence(res.text) };
    const body = JSON.parse(res.text) as { text?: string; error?: string };
    if (typeof body.text === "string") return { ok: true, text: body.text };
    return { ok: false, error: body.error || "Пустой ответ проверки" };
  } catch {
    return { ok: false, error: "Не удалось проверить пунктуацию" };
  }
}

export async function markStressWithModel(input: DataArg<{ text: string }>): Promise<StressJobResult> {
  const data = unwrap(input);
  const text = data.text ?? "";
  if (!text.trim()) return { ok: true, text: "" };
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing() };
  try {
    const res = await runChatJob(route, "/v1/stress", { text }, STRESS_SYSTEM, text);
    if (!res.ok) return { ok: false, error: localizeVoiceError(res.error, "tts") };
    const marked =
      route.kind === "direct"
        ? stripFence(res.text)
        : String((JSON.parse(res.text) as { text?: string }).text ?? "");
    if (!marked) return { ok: false, error: "Пустой ответ ударений" };
    if (identityKey(text) !== identityKey(marked)) {
      return { ok: false, error: "Модель изменила текст, ударения не применены" };
    }
    return { ok: true, text: marked };
  } catch {
    return { ok: false, error: "Не удалось расставить ударения" };
  }
}

export async function translateSpeechText(
  input: DataArg<{ text: string; target?: string }>,
): Promise<TranslateResult> {
  const data = unwrap(input);
  const text = data.text ?? "";
  const target = data.target || "en";
  if (!text.trim()) return { ok: true, text: "", target };
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing() };
  try {
    const user = `Язык перевода: ${target}\n\n${text}`;
    const res = await runChatJob(route, "/v1/translate", { text, target }, TRANSLATE_SYSTEM, user);
    if (!res.ok) return { ok: false, error: localizeVoiceError(res.error, "tts") };
    if (route.kind === "direct") return { ok: true, text: stripFence(res.text) || text, target };
    const body = JSON.parse(res.text) as { text?: string; target?: string; error?: string };
    if (typeof body.text === "string") return { ok: true, text: body.text, target: body.target || target };
    return { ok: false, error: body.error || "Пустой ответ перевода" };
  } catch {
    return { ok: false, error: "Не удалось перевести текст" };
  }
}

export async function summarizeTranscript(input: DataArg<{ text: string }>): Promise<SummarizeJobResult> {
  const data = unwrap(input);
  const text = data.text ?? "";
  if (!text.trim()) return { ok: true, summary: "", tasks: [], chapters: [] };
  const { route } = await resolveRoute();
  if (!route) return { ok: false, error: missing() };
  try {
    const res = await runChatJob(route, "/v1/summarize", { text }, SUMMARIZE_SYSTEM, text);
    if (!res.ok) return { ok: false, error: localizeVoiceError(res.error, "tts") };
    const raw = route.kind === "direct" ? stripFence(res.text) : res.text;
    const body = JSON.parse(raw) as {
      summary?: string;
      tasks?: string[];
      chapters?: Array<{ title: string; quote?: string; start?: number }>;
      error?: string;
    };
    if (body.error && !body.summary) return { ok: false, error: body.error };
    return {
      ok: true,
      summary: typeof body.summary === "string" ? body.summary : "",
      tasks: Array.isArray(body.tasks) ? body.tasks.map((t) => String(t)) : [],
      chapters: Array.isArray(body.chapters) ? body.chapters : [],
    };
  } catch {
    return { ok: false, error: "Не удалось составить конспект" };
  }
}

export type { ResolvedConnection };
