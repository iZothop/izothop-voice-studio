import assert from "node:assert/strict";
import { test } from "node:test";
// mirror of extractVoiceId (kept in sync with src/lib/native/xai-console.ts)
function extractVoiceId(raw) {
  const text = String(raw ?? "").trim();
  if (!text || text.length > 200) return null;
  const whole = text.toLowerCase();
  if (/^[a-z0-9]{8}$/.test(whole)) return whole;
  const hits = whole.match(/(?<![a-z0-9_-])[a-z0-9]{8}(?![a-z0-9_-])/g) ?? [];
  const uniq = [...new Set(hits)];
  return uniq.length === 1 ? uniq[0] : null;
}
test("plain id", () => assert.equal(extractVoiceId(" nlbqfwie\n"), "nlbqfwie"));
test("uppercase", () => assert.equal(extractVoiceId("NLBQFWIE"), "nlbqfwie"));
test("embedded", () => assert.equal(extractVoiceId("Voice ID: nlbqfwie"), "nlbqfwie"));
test("too long", () => assert.equal(extractVoiceId("nlbqfwiex"), null));
test("ambiguous", () => assert.equal(extractVoiceId("abcdefgh 12345678"), null));
test("empty", () => assert.equal(extractVoiceId(""), null));
