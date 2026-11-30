import { Capacitor, registerPlugin } from "@capacitor/core";

type SonaraHttpPlugin = {
  request(options: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    bodyText?: string;
    bodyBase64?: string;
    timeoutMs?: number;
  }): Promise<{ status: number; headers: Record<string, string>; bodyBase64: string }>;
};

const SonaraHttp = registerPlugin<SonaraHttpPlugin>("SonaraHttp");

export type HttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
};

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function header(res: HttpResponse, name: string): string {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(res.headers ?? {})) {
    if (k.toLowerCase() === want) return v;
  }
  return "";
}

export function decodeText(body: Uint8Array): string {
  return new TextDecoder().decode(body);
}

/**
 * HTTPS request that bypasses WebView CORS on Android (used for api.x.ai).
 * On the web preview this falls back to fetch.
 */
export async function nativeRequest(opts: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string;
  timeoutMs?: number;
}): Promise<HttpResponse> {
  const method = (opts.method ?? "GET").toUpperCase();
  if (Capacitor.isNativePlatform()) {
    const payload: Parameters<SonaraHttpPlugin["request"]>[0] = {
      url: opts.url,
      method,
      headers: opts.headers,
      timeoutMs: opts.timeoutMs ?? 90_000,
    };
    if (typeof opts.body === "string") payload.bodyText = opts.body;
    else if (opts.body) payload.bodyBase64 = bytesToBase64(opts.body);
    const res = await SonaraHttp.request(payload);
    return {
      status: res.status,
      headers: res.headers ?? {},
      body: res.bodyBase64 ? b64ToBytes(res.bodyBase64) : new Uint8Array(),
    };
  }
  let body: BodyInit | undefined;
  if (typeof opts.body === "string") body = opts.body;
  else if (opts.body) body = Uint8Array.from(opts.body);
  const res = await fetch(opts.url, {
    method,
    headers: opts.headers,
    body,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 90_000),
  });
  const buf = new Uint8Array(await res.arrayBuffer());
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    headers[k] = v;
  });
  return { status: res.status, headers, body: buf };
}

export function buildMultipart(
  fields: Array<{ name: string; value: string | Uint8Array; fileName?: string; mime?: string }>,
): { contentType: string; body: Uint8Array } {
  const boundary = "sonara" + Math.random().toString(16).slice(2) + "boundary";
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const field of fields) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"`;
    if (field.fileName) head += `; filename="${field.fileName}"`;
    head += "\r\n";
    if (field.mime) head += `Content-Type: ${field.mime}\r\n`;
    head += "\r\n";
    chunks.push(encoder.encode(head));
    if (typeof field.value === "string") chunks.push(encoder.encode(field.value));
    else chunks.push(field.value);
    chunks.push(encoder.encode("\r\n"));
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  let len = 0;
  for (const c of chunks) len += c.length;
  const body = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    body.set(c, off);
    off += c.length;
  }
  return { contentType: `multipart/form-data; boundary=${boundary}`, body };
}

export { SonaraHttp };
