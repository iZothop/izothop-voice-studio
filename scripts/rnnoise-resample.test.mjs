import assert from "node:assert/strict";
import test from "node:test";

function resample(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  if (input.length === 0) return input;
  const outLen = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  const last = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio;
    const i0 = Math.min(last, Math.floor(x));
    const i1 = Math.min(last, i0 + 1);
    const f = x - i0;
    out[i] = input[i0] * (1 - f) + input[i1] * f;
  }
  return out;
}

test("resample 48k to 48k is identity", () => {
  const src = new Float32Array([0, 0.2, -0.4, 1]);
  const out = resample(src, 48000, 48000);
  assert.equal(out, src);
});

test("resample length scales 48k -> 44.1k -> 48k close", () => {
  const n = 4800;
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) src[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
  const down = resample(src, 48000, 44100);
  const up = resample(down, 44100, 48000);
  assert.ok(Math.abs(up.length - src.length) <= 2);
  let err = 0;
  const m = Math.min(src.length, up.length);
  for (let i = 20; i < m - 20; i++) err += Math.abs(src[i] - up[i]);
  const mean = err / (m - 40);
  assert.ok(mean < 0.02, `mean err ${mean}`);
});
