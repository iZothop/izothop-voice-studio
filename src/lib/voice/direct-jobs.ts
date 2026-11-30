import { XAI_API_BASE } from "./connection.ts";
import { decodeText, nativeRequest } from "../native/sonara-http.ts";

export const PROOF_MODEL = "grok-4.3";

export const PROOF_SYSTEM =
  "Ты корректор русского и английского текста. Исправь только пунктуацию, заглавные буквы и очевидные опечатки. Не меняй, не добавляй и не удаляй слова, не перефразируй. Сохрани порядок слов. Верни только исправленный текст, без кавычек и пояснений.";

export const STRESS_SYSTEM =
  "Ты расставляешь русские словесные ударения в готовом тексте. Не меняй, не добавляй и не удаляй слова, буквы, цифры, знаки препинания, пробелы и переводы строк. Не исправляй орфографию и пунктуацию. Для неоднозначных и поэтических слов поставь ударение: комбинирующий знак U+0301 сразу после ударной гласной или заглавную ударную гласную (видЕнье). Слова с буквой ё не трогай. Верни только размеченный текст, без кавычек, без markdown и без пояснений.";

export const TRANSLATE_SYSTEM =
  "Переведи текст на язык, который указал пользователь. Сохрани абзацы и смысл. Верни только перевод, без кавычек, без markdown и без пояснений.";

export const SUMMARIZE_SYSTEM =
  'По расшифровке речи составь конспект на языке оригинала. Верни только JSON без markdown и без пояснений: {"summary":"кратко 2-6 предложений","tasks":["поручения и договорённости, если есть"],"chapters":[{"title":"короткий заголовок","quote":"точная короткая цитата из текста в начале главы"}]}';

export function identityKey(text: string): string {
  return text
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([A-Za-zА-Яа-яЁёІіЇїЄєҐґ])\+([A-Za-zА-Яа-яЁёІіЇїЄєҐґ])/g, "$1$2")
    .toLocaleLowerCase("ru-RU");
}

export async function grokComplete(
  apiKey: string,
  system: string,
  user: string,
  timeoutMs = 90_000,
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const res = await nativeRequest({
    url: `${XAI_API_BASE}/v1/chat/completions`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: PROOF_MODEL,
      temperature: 0,
      reasoning_effort: "none",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
    timeoutMs,
  });
  if (res.status >= 400) {
    return { ok: false, status: res.status, error: decodeText(res.body).slice(0, 240) };
  }
  let payload: { choices?: Array<{ message?: { content?: string } }> };
  try {
    payload = JSON.parse(decodeText(res.body)) as typeof payload;
  } catch {
    return { ok: false, status: res.status, error: "bad json" };
  }
  const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
  return { ok: true, text };
}

export function stripFence(text: string): string {
  return text.replace(/^\s*```(?:\w+)?\s*|\s*```\s*$/g, "").replace(/^\s*"|"\s*$/g, "").trim();
}
