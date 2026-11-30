import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = "/tmp/sonara-lufs-js";
const tsc = spawnSync(
  "npx",
  [
    "tsc",
    "--noEmit",
    "false",
    "--outDir",
    outDir,
    "--module",
    "esnext",
    "--target",
    "es2022",
    "--moduleResolution",
    "bundler",
    "--skipLibCheck",
    "src/lib/audio/lufs.ts",
  ],
  { cwd: root, encoding: "utf8" },
);
if (tsc.status !== 0) {
  throw new Error(tsc.stdout + tsc.stderr);
}
const {
  measureLoudnessChannels,
  measureTruePeakChannels,
} = await import(pathToFileURL(path.join(outDir, "lufs.js")).href);

function sine(freq, seconds, sr, amp, ch = 1) {
  const n = Math.round(seconds * sr);
  const channels = [];
  for (let c = 0; c < ch; c++) {
    const data = new Float32Array(n);
    for (let i = 0; i < n; i++) data[i] = Math.sin((2 * Math.PI * freq * i) / sr) * amp;
    channels.push(data);
  }
  return channels;
}

test("mono 1 kHz 0 dBFS is about -3.01 LUFS", () => {
  const r = measureLoudnessChannels(sine(1000, 3, 48000, 1, 1), 48000);
  assert.ok(Math.abs(r.lufs - -3.01) < 0.15, `got ${r.lufs}`);
});

test("stereo 1 kHz 0 dBFS is about 0 LUFS", () => {
  const r = measureLoudnessChannels(sine(1000, 3, 48000, 1, 2), 48000);
  assert.ok(Math.abs(r.lufs - 0) < 0.15, `got ${r.lufs}`);
});

test("+6 dB amplitude raises LUFS by 6", () => {
  const a = measureLoudnessChannels(sine(1000, 3, 48000, 0.1, 1), 48000);
  const b = measureLoudnessChannels(sine(1000, 3, 48000, 0.2, 1), 48000);
  assert.ok(Math.abs(b.lufs - a.lufs - 6) < 0.05, `${a.lufs} vs ${b.lufs}`);
});

test("mono -20 dBFS 1 kHz is about -23 LUFS", () => {
  const r = measureLoudnessChannels(sine(1000, 3, 48000, 0.1, 1), 48000);
  assert.ok(Math.abs(r.lufs - -23.01) < 0.15, `got ${r.lufs}`);
});

test("silence is -inf LUFS", () => {
  const r = measureLoudnessChannels([new Float32Array(48000)], 48000);
  assert.equal(r.lufs, Number.NEGATIVE_INFINITY);
});

test("true peak of 0 dBFS sine is near 0 dBTP", () => {
  const tp = measureTruePeakChannels(sine(1000, 0.5, 48000, 1, 1));
  const db = 20 * Math.log10(tp);
  assert.ok(db > -0.3 && db < 0.4, `true peak ${db} dBTP, lin ${tp}`);
});

test("works at 44.1 kHz too", () => {
  const r = measureLoudnessChannels(sine(1000, 3, 44100, 1, 1), 44100);
  assert.ok(Math.abs(r.lufs - -3.01) < 0.2, `got ${r.lufs}`);
});
