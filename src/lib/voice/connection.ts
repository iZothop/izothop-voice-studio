import { secureClearPrefix, secureGet, secureSet } from "../native/sonara-secure.ts";
import { decodeText, header, nativeRequest } from "../native/sonara-http.ts";

export const CONNECTION_PREFIX = "sonara.xai.";
export const XAI_API_BASE = "https://api.x.ai";

const PRESET_URL = String(import.meta.env?.VITE_SONARA_API_URL ?? "").replace(/\/+$/, "");
const PRESET_TOKEN = String(import.meta.env?.VITE_SONARA_API_TOKEN ?? "");
const PRESET_ON = String(import.meta.env?.VITE_SONARA_PRESET ?? "") === "1" && Boolean(PRESET_URL && PRESET_TOKEN);

export type ConnectionMode = "proxy" | "direct";

export type SavedConnection =
  | { mode: "proxy"; proxyUrl: string; proxyToken: string }
  | { mode: "direct"; apiKey: string };

export type ResolvedConnection =
  | { mode: "proxy"; proxyUrl: string; proxyToken: string; source: "saved" | "preset" }
  | { mode: "direct"; apiKey: string; source: "saved" }
  | { mode: "none" };

export const NEEDS_CONNECTION = "NEEDS_CONNECTION";

export function isNeedsConnection(error: string | undefined | null): boolean {
  return typeof error === "string" && error.startsWith(NEEDS_CONNECTION);
}

export function hasPresetConnection(): boolean {
  return PRESET_ON;
}

export function presetProxyUrl(): string {
  return PRESET_ON ? PRESET_URL : "";
}

export function normalizeProxyUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export function looksLikeHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export async function loadConnection(): Promise<ResolvedConnection> {
  const mode = (await secureGet(CONNECTION_PREFIX + "mode"))?.trim();
  if (mode === "direct") {
    const apiKey = (await secureGet(CONNECTION_PREFIX + "apiKey"))?.trim() ?? "";
    if (apiKey) return { mode: "direct", apiKey, source: "saved" };
  }
  if (mode === "proxy") {
    const proxyUrl = normalizeProxyUrl((await secureGet(CONNECTION_PREFIX + "proxyUrl")) ?? "");
    const proxyToken = (await secureGet(CONNECTION_PREFIX + "proxyToken"))?.trim() ?? "";
    if (proxyUrl && proxyToken) return { mode: "proxy", proxyUrl, proxyToken, source: "saved" };
  }
  if (PRESET_ON) {
    return { mode: "proxy", proxyUrl: PRESET_URL, proxyToken: PRESET_TOKEN, source: "preset" };
  }
  return { mode: "none" };
}

export async function saveConnection(saved: SavedConnection): Promise<void> {
  if (saved.mode === "direct") {
    const apiKey = saved.apiKey.trim();
    if (!apiKey) throw new Error("empty key");
    await secureSet(CONNECTION_PREFIX + "mode", "direct");
    await secureSet(CONNECTION_PREFIX + "apiKey", apiKey);
    await secureSet(CONNECTION_PREFIX + "proxyUrl", "");
    await secureSet(CONNECTION_PREFIX + "proxyToken", "");
    return;
  }
  const proxyUrl = normalizeProxyUrl(saved.proxyUrl);
  const proxyToken = saved.proxyToken.trim();
  if (!looksLikeHttpUrl(proxyUrl) || !proxyToken) throw new Error("empty proxy");
  await secureSet(CONNECTION_PREFIX + "mode", "proxy");
  await secureSet(CONNECTION_PREFIX + "proxyUrl", proxyUrl);
  await secureSet(CONNECTION_PREFIX + "proxyToken", proxyToken);
  await secureSet(CONNECTION_PREFIX + "apiKey", "");
}

export async function deleteConnection(): Promise<void> {
  await secureClearPrefix(CONNECTION_PREFIX);
}

export type ConnectionTestResult =
  | { ok: true; detail: string }
  | { ok: false; error: string };

export async function testConnection(saved: SavedConnection): Promise<ConnectionTestResult> {
  try {
    if (saved.mode === "proxy") {
      const url = normalizeProxyUrl(saved.proxyUrl);
      const token = saved.proxyToken.trim();
      if (!looksLikeHttpUrl(url) || !token) return { ok: false, error: "missing" };
      const health = await nativeRequest({ url: `${url}/health`, method: "GET", timeoutMs: 20_000 });
      if (health.status !== 200) {
        return { ok: false, error: `health ${health.status}` };
      }
      const spell = await nativeRequest({
        url: `${url}/v1/spell`,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Sonara-Token": token,
        },
        body: JSON.stringify({ text: "тест", lang: "ru" }),
        timeoutMs: 25_000,
      });
      if (spell.status === 401) return { ok: false, error: "unauthorized" };
      if (spell.status >= 400) return { ok: false, error: `spell ${spell.status}` };
      return { ok: true, detail: "proxy" };
    }
    const apiKey = saved.apiKey.trim();
    if (!apiKey) return { ok: false, error: "missing" };
    const res = await nativeRequest({
      url: `${XAI_API_BASE}/v1/models`,
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      timeoutMs: 25_000,
    });
    if (res.status === 401 || res.status === 403) return { ok: false, error: "unauthorized" };
    if (res.status >= 400) return { ok: false, error: `models ${res.status}` };
    return { ok: true, detail: "direct" };
  } catch {
    return { ok: false, error: "network" };
  }
}

export async function describeConnection(): Promise<{
  mode: ResolvedConnection["mode"];
  source: "saved" | "preset" | "none";
  proxyHost: string;
  hasKey: boolean;
}> {
  const cfg = await loadConnection();
  if (cfg.mode === "none") return { mode: "none", source: "none", proxyHost: "", hasKey: false };
  if (cfg.mode === "direct") return { mode: "direct", source: cfg.source, proxyHost: "", hasKey: true };
  let host = "";
  try {
    host = new URL(cfg.proxyUrl).host;
  } catch {
    host = "";
  }
  return { mode: "proxy", source: cfg.source, proxyHost: host, hasKey: false };
}

/** Keep this empty in source: the compile-time preset is the only baked default. */
export function connectionForRequest(cfg: ResolvedConnection): {
  kind: "proxy" | "direct";
  base: string;
  token?: string;
  apiKey?: string;
} | null {
  if (cfg.mode === "proxy") return { kind: "proxy", base: cfg.proxyUrl, token: cfg.proxyToken };
  if (cfg.mode === "direct") return { kind: "direct", base: XAI_API_BASE, apiKey: cfg.apiKey };
  return null;
}

export function jsonHeaders(cfg: Exclude<ReturnType<typeof connectionForRequest>, null>, json = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json; charset=utf-8";
  if (cfg.kind === "proxy" && cfg.token) headers["X-Sonara-Token"] = cfg.token;
  if (cfg.kind === "direct" && cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  return headers;
}

export { decodeText, header };
