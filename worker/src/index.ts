const UPSTREAM = "https://api.x.ai";
const RATE_LIMIT = 30;
const RATE_WINDOW_SEC = 60;
const MAX_BODY = 15_000_000;
const MAX_TTS_CHARS = 50_000;
const YANDEX_SPELL = "https://speller.yandex.net/services/spellservice.json/checkText";
const YANDEX_CHUNK = 10_000;
const PROOF_MODEL = "grok-4.3";

type RateLimiter = { limit: (opts: { key: string }) => Promise<{ success: boolean }> };

export interface Env {
  XAI_API_KEY: string;
  SONARA_APP_TOKEN: string;
  SONARA_RATE_LIMIT?: RateLimiter;
}

const ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: "POST", pattern: /^\/v1\/tts$/ },
  { method: "POST", pattern: /^\/v1\/stt$/ },
  { method: "POST", pattern: /^\/v1\/custom-voices$/ },
  { method: "DELETE", pattern: /^\/v1\/custom-voices\/[a-z0-9]{8}$/ },
  { method: "POST", pattern: /^\/v1\/spell$/ },
  { method: "POST", pattern: /^\/v1\/proofread$/ },
  { method: "POST", pattern: /^\/v1\/stress$/ },
  { method: "POST", pattern: /^\/v1\/translate$/ },
  { method: "POST", pattern: /^\/v1\/summarize$/ },
];

function corsHeaders(req: Request): Headers {
  const headers = new Headers();
  const origin = req.headers.get("Origin") ?? "*";
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Vary", "Origin");
  headers.set(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Sonara-Token, Authorization",
  );
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

function json(req: Request, body: unknown, status = 200): Response {
  const headers = corsHeaders(req);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

function allowed(method: string, path: string): boolean {
  return ALLOWED.some((r) => r.method === method && r.pattern.test(path));
}

function appTokenFrom(req: Request): string {
  const header = req.headers.get("X-Sonara-Token")?.trim() ?? "";
  if (header) return header;
  const auth = req.headers.get("Authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return m?.[1]?.trim() ?? "";
}

async function rateLimitOk(env: Env, key: string, ctx: ExecutionContext): Promise<boolean> {
  if (env.SONARA_RATE_LIMIT) {
    const { success } = await env.SONARA_RATE_LIMIT.limit({ key });
    return success;
  }
  const cache = caches.default;
  const id = `https://sonara-rate-limit.local/${encodeURIComponent(key)}`;
  const now = Date.now();
  const cached = await cache.match(id);
  let stamps: number[] = [];
  if (cached) {
    try {
      stamps = (await cached.json()) as number[];
    } catch {
      stamps = [];
    }
  }
  const windowStart = now - RATE_WINDOW_SEC * 1000;
  stamps = stamps.filter((t) => t > windowStart);
  if (stamps.length >= RATE_LIMIT) return false;
  stamps.push(now);
  const res = new Response(JSON.stringify(stamps), {
    headers: { "Cache-Control": `max-age=${RATE_WINDOW_SEC}`, "Content-Type": "application/json" },
  });
  ctx.waitUntil(cache.put(id, res));
  return true;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(req) });
    }

    if (req.method === "GET" && (path === "/health" || path === "/")) {
      return json(req, { ok: true, service: "sonara-voice-proxy" });
    }

    const method = req.method.toUpperCase();
    if (!allowed(method, path)) {
      return json(req, { error: "Not found" }, 404);
    }

    const provided = appTokenFrom(req);
    if (!env.SONARA_APP_TOKEN || provided !== env.SONARA_APP_TOKEN) {
      return json(req, { error: "Unauthorized" }, 401);
    }

    const limited = await rateLimitOk(env, provided.slice(0, 16), ctx);
    if (!limited) {
      return json(req, { error: "Too many requests" }, 429);
    }

    if (!env.XAI_API_KEY) {
      return json(req, { error: "Server is not configured" }, 503);
    }

    const len = Number(req.headers.get("Content-Length") ?? "0");
    if (len > MAX_BODY) {
      return json(req, { error: "Payload too large" }, 413);
    }

    const body =
      method === "GET" || method === "HEAD" ? undefined : await req.arrayBuffer();
    if (body && body.byteLength > MAX_BODY) {
      return json(req, { error: "Payload too large" }, 413);
    }

    if (method === "POST" && path === "/v1/spell") {
      return spellCheck(req, body);
    }
    if (method === "POST" && path === "/v1/proofread") {
      return proofread(req, env, body);
    }
    if (method === "POST" && path === "/v1/stress") {
      return stressMark(req, env, body);
    }
    if (method === "POST" && path === "/v1/translate") {
      return translateText(req, env, body);
    }
    if (method === "POST" && path === "/v1/summarize") {
      return summarizeText(req, env, body);
    }

    if (method === "POST" && path === "/v1/tts" && body) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(body)) as { text?: unknown };
        const text = typeof parsed.text === "string" ? parsed.text : "";
        if (text.length > MAX_TTS_CHARS) {
          return json(req, { error: `Текст длиннее ${MAX_TTS_CHARS} символов` }, 400);
        }
      } catch {
        return json(req, { error: "Некорректный запрос синтеза" }, 400);
      }
    }

    const headers = new Headers();
    const contentType = req.headers.get("Content-Type");
    if (contentType) headers.set("Content-Type", contentType);
    headers.set("Authorization", `Bearer ${env.XAI_API_KEY}`);

    const timeout =
      path.includes("custom-voices") && method === "POST"
        ? 150_000
        : path.includes("/stt") || path.includes("/tts")
          ? 120_000
          : 60_000;
    const upstream = await fetch(`${UPSTREAM}${path}${url.search}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(timeout),
    });

    const outHeaders = corsHeaders(req);
    const pass = ["content-type", "content-length", "cache-control"];
    for (const name of pass) {
      const v = upstream.headers.get(name);
      if (v) outHeaders.set(name, v);
    }
    return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
  },
};

const PROOF_SYSTEM =
  "Ты корректор русского и английского текста. Исправь только пунктуацию, заглавные буквы и очевидные опечатки. Не меняй, не добавляй и не удаляй слова, не перефразируй. Сохрани порядок слов. Верни только исправленный текст, без кавычек и пояснений.";

async function spellCheck(req: Request, body: ArrayBuffer | undefined): Promise<Response> {
  let text = "";
  let lang = "ru";
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body ?? new ArrayBuffer(0))) as {
      text?: unknown;
      lang?: unknown;
    };
    text = typeof parsed.text === "string" ? parsed.text : "";
    if (parsed.lang === "uk" || parsed.lang === "en") lang = parsed.lang;
  } catch {
    return json(req, { error: "Некорректный запрос проверки" }, 400);
  }
  if (!text.trim()) return json(req, { hits: [] });
  const hits: unknown[] = [];
  for (let offset = 0; offset < text.length; offset += YANDEX_CHUNK) {
    const chunk = text.slice(offset, offset + YANDEX_CHUNK);
    const form = new URLSearchParams();
    form.set("text", chunk);
    form.set("lang", lang);
    form.set("options", "6");
    const res = await fetch(YANDEX_SPELL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      return json(req, { error: "Сервис проверки орфографии недоступен" }, 502);
    }
    const rows = (await res.json()) as Array<{ pos?: number; [k: string]: unknown }>;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        hits.push({ ...row, pos: (row.pos ?? 0) + offset });
      }
    }
  }
  return json(req, { hits });
}

async function proofread(req: Request, env: Env, body: ArrayBuffer | undefined): Promise<Response> {
  let text = "";
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body ?? new ArrayBuffer(0))) as { text?: unknown };
    text = typeof parsed.text === "string" ? parsed.text : "";
  } catch {
    return json(req, { error: "Некорректный запрос правки" }, 400);
  }
  if (!text.trim()) return json(req, { text: "" });
  if (text.length > MAX_TTS_CHARS) {
    return json(req, { error: `Текст длиннее ${MAX_TTS_CHARS} символов` }, 400);
  }
  const upstream = await fetch(`${UPSTREAM}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.XAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: PROOF_MODEL,
      temperature: 0,
      reasoning_effort: "none",
      messages: [
        { role: "system", content: PROOF_SYSTEM },
        { role: "user", content: text },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!upstream.ok) {
    return json(req, { error: "Не удалось проверить пунктуацию" }, upstream.status);
  }
  const payload = (await upstream.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const out = payload.choices?.[0]?.message?.content?.trim() ?? "";
  return json(req, { text: out || text });
}



const STRESS_SYSTEM =
  "Ты расставляешь русские словесные ударения в готовом тексте. Не меняй, не добавляй и не удаляй слова, буквы, цифры, знаки препинания, пробелы и переводы строк. Не исправляй орфографию и пунктуацию. Для неоднозначных и поэтических слов поставь ударение: комбинирующий знак U+0301 сразу после ударной гласной или заглавную ударную гласную (видЕнье). Слова с буквой ё не трогай. Верни только размеченный текст, без кавычек, без markdown и без пояснений.";

const TRANSLATE_SYSTEM =
  "Переведи текст на язык, который указал пользователь. Сохрани абзацы и смысл. Верни только перевод, без кавычек, без markdown и без пояснений.";

const SUMMARIZE_SYSTEM =
  'По расшифровке речи составь конспект на языке оригинала. Верни только JSON без markdown и без пояснений: {"summary":"кратко 2-6 предложений","tasks":["поручения и договорённости, если есть"],"chapters":[{"title":"короткий заголовок","quote":"точная короткая цитата из текста в начале главы"}]}';

function parseTextBody(body: ArrayBuffer | undefined): Record<string, unknown> {
  const parsed = JSON.parse(new TextDecoder().decode(body ?? new ArrayBuffer(0))) as Record<string, unknown>;
  return parsed && typeof parsed === "object" ? parsed : {};
}

function identityKey(text: string): string {
  return text
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([A-Za-zА-Яа-яЁёІіЇїЄєҐґ])\+([A-Za-zА-Яа-яЁёІіЇїЄєҐґ])/g, "$1$2")
    .toLocaleLowerCase("ru-RU");
}

async function grokComplete(
  env: Env,
  system: string,
  user: string,
  timeoutMs: number,
): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  const upstream = await fetch(`${UPSTREAM}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.XAI_API_KEY}`,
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
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!upstream.ok) return { ok: false, status: upstream.status };
  const payload = (await upstream.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const out = payload.choices?.[0]?.message?.content?.trim() ?? "";
  return { ok: true, text: out };
}

async function stressMark(req: Request, env: Env, body: ArrayBuffer | undefined): Promise<Response> {
  let text = "";
  try {
    const parsed = parseTextBody(body);
    text = typeof parsed.text === "string" ? parsed.text : "";
  } catch {
    return json(req, { error: "Некорректный запрос ударений" }, 400);
  }
  if (!text.trim()) return json(req, { text: "" });
  if (text.length > MAX_TTS_CHARS) {
    return json(req, { error: `Текст длиннее ${MAX_TTS_CHARS} символов` }, 400);
  }
  const res = await grokComplete(env, STRESS_SYSTEM, text, 90_000);
  if (!res.ok) return json(req, { error: "Не удалось расставить ударения" }, res.status);
  const marked = res.text.replace(/^\s*```(?:text)?\s*|\s*```\s*$/g, "").replace(/^\s*"|"\s*$/g, "");
  if (!marked.trim() || identityKey(text) !== identityKey(marked)) {
    return json(req, { error: "Модель изменила текст, ударения не применены", text }, 422);
  }
  return json(req, { text: marked });
}

async function translateText(req: Request, env: Env, body: ArrayBuffer | undefined): Promise<Response> {
  let text = "";
  let target = "en";
  try {
    const parsed = parseTextBody(body);
    text = typeof parsed.text === "string" ? parsed.text : "";
    if (typeof parsed.target === "string" && parsed.target.trim()) {
      target = parsed.target.trim().slice(0, 16);
    }
  } catch {
    return json(req, { error: "Некорректный запрос перевода" }, 400);
  }
  if (!text.trim()) return json(req, { text: "" });
  if (text.length > MAX_TTS_CHARS) {
    return json(req, { error: `Текст длиннее ${MAX_TTS_CHARS} символов` }, 400);
  }
  const user = `Язык перевода: ${target}\n\n${text}`;
  const res = await grokComplete(env, TRANSLATE_SYSTEM, user, 90_000);
  if (!res.ok) return json(req, { error: "Не удалось перевести текст" }, res.status);
  const out = res.text.replace(/^\s*```(?:\w+)?\s*|\s*```\s*$/g, "").trim();
  return json(req, { text: out || text, target });
}

async function summarizeText(req: Request, env: Env, body: ArrayBuffer | undefined): Promise<Response> {
  let text = "";
  try {
    const parsed = parseTextBody(body);
    text = typeof parsed.text === "string" ? parsed.text : "";
  } catch {
    return json(req, { error: "Некорректный запрос конспекта" }, 400);
  }
  if (!text.trim()) return json(req, { summary: "", tasks: [], chapters: [] });
  if (text.length > MAX_TTS_CHARS) {
    return json(req, { error: `Текст длиннее ${MAX_TTS_CHARS} символов` }, 400);
  }
  const res = await grokComplete(env, SUMMARIZE_SYSTEM, text, 90_000);
  if (!res.ok) return json(req, { error: "Не удалось составить конспект" }, res.status);
  const raw = res.text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "").trim();
  try {
    const data = JSON.parse(raw) as { summary?: unknown; tasks?: unknown; chapters?: unknown };
    const summary = typeof data.summary === "string" ? data.summary.trim() : "";
    const tasks = Array.isArray(data.tasks)
      ? data.tasks.map((t) => String(t ?? "").trim()).filter(Boolean).slice(0, 24)
      : [];
    const chapters = Array.isArray(data.chapters)
      ? data.chapters
          .map((row) => {
            if (!row || typeof row !== "object") return null;
            const c = row as { title?: unknown; quote?: unknown; start?: unknown };
            const title = String(c.title ?? "").trim().slice(0, 80);
            if (!title) return null;
            return {
              title,
              quote: typeof c.quote === "string" ? c.quote.trim() : undefined,
              start: typeof c.start === "number" ? c.start : undefined,
            };
          })
          .filter(Boolean)
          .slice(0, 40)
      : [];
    return json(req, { summary, tasks, chapters });
  } catch {
    return json(req, { summary: raw, tasks: [], chapters: [] });
  }
}
