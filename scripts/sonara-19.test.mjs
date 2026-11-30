import assert from "node:assert/strict";
import test from "node:test";
import {
  NEEDS_CONNECTION,
  connectionForRequest,
  isNeedsConnection,
  looksLikeHttpUrl,
  normalizeProxyUrl,
} from "../src/lib/voice/connection.ts";
import { identityKey, stripFence } from "../src/lib/voice/direct-jobs.ts";
import { buildMultipart, bytesToBase64 } from "../src/lib/native/sonara-http.ts";
import { formatMessage, resolveLocale, translate } from "../src/lib/i18n/core.ts";

test("proxy URL is trimmed and required to be http(s)", () => {
  assert.equal(normalizeProxyUrl(" https://example.com/v1/ "), "https://example.com/v1");
  assert.equal(looksLikeHttpUrl("https://sonara-voice-proxy.example.workers.dev"), true);
  assert.equal(looksLikeHttpUrl("javascript:alert(1)"), false);
  assert.equal(looksLikeHttpUrl("not-a-url"), false);
});

test("connectionForRequest maps proxy and direct, and none is null", () => {
  assert.equal(connectionForRequest({ mode: "none" }), null);
  const proxy = connectionForRequest({
    mode: "proxy",
    proxyUrl: "https://example.com",
    proxyToken: "t",
    source: "saved",
  });
  assert.equal(proxy?.kind, "proxy");
  assert.equal(proxy?.base, "https://example.com");
  const direct = connectionForRequest({ mode: "direct", apiKey: "k", source: "saved" });
  assert.equal(direct?.kind, "direct");
  assert.equal(direct?.base, "https://api.x.ai");
});

test("needs-connection errors are detected without leaking details", () => {
  assert.equal(isNeedsConnection(NEEDS_CONNECTION), true);
  assert.equal(isNeedsConnection("oops"), false);
  assert.equal(isNeedsConnection(null), false);
});

test("identityKey and fence stripping stay stable", () => {
  assert.equal(identityKey("видЕ́нье"), identityKey("виденье"));
  assert.equal(stripFence('```text\nпривет\n```'), "привет");
});

test("multipart body contains the file and fields", () => {
  const { contentType, body } = buildMultipart([
    { name: "model", value: "grok-voice-transcribe-2.0" },
    { name: "file", value: new Uint8Array([1, 2, 3]), fileName: "clip.wav", mime: "audio/wav" },
  ]);
  assert.match(contentType, /multipart\/form-data; boundary=/);
  const text = new TextDecoder().decode(body);
  assert.match(text, /name="model"/);
  assert.match(text, /filename="clip.wav"/);
  assert.ok(bytesToBase64(new Uint8Array([1, 2, 3])).length > 0);
});

test("system locale maps ru*, otherwise en", () => {
  assert.equal(resolveLocale("ru"), "ru");
  assert.equal(resolveLocale("en"), "en");
  assert.equal(translate("en", "tabs.synth"), "Synthesize");
  assert.equal(translate("ru", "tabs.synth"), "Синтез");
  assert.equal(formatMessage("Proxy: {host}", { host: "example.com" }), "Proxy: example.com");
});
