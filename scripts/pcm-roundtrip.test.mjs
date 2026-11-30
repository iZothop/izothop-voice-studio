import assert from "node:assert/strict";
import test from "node:test";

function pcm16ToFloat32(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = view.getInt16(i * 2, true);
    out[i] = s < 0 ? s / 0x8000 : s / 0x7fff;
  }
  return out;
}

function floatTo16(data) {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

test("pcm16 roundtrip near 0 and full scale", () => {
  const src = new Float32Array([0, 0.5, -0.5, 1, -1, 0.001]);
  const i16 = floatTo16(src);
  const bytes = new Uint8Array(i16.buffer, i16.byteOffset, i16.byteLength);
  const back = pcm16ToFloat32(bytes);
  for (let i = 0; i < src.length; i++) {
    assert.ok(Math.abs(src[i] - back[i]) < 2 / 32768, `${src[i]} vs ${back[i]}`);
  }
});
