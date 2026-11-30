import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = "/tmp/sonara-edit-js";
if (existsSync(outDir)) rmSync(outDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

class FakeOffline {
  constructor(ch, length, sr) {
    this.ch = ch;
    this.length = length;
    this.sampleRate = sr;
  }
  createBuffer(ch, length, sr) {
    const channels = Array.from({ length: ch }, () => new Float32Array(length));
    return {
      numberOfChannels: ch,
      length,
      sampleRate: sr,
      duration: length / sr,
      getChannelData(i) {
        return channels[i];
      },
      copyToChannel(src, i) {
        channels[i].set(src);
      },
    };
  }
}
globalThis.OfflineAudioContext = FakeOffline;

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
    "src/lib/audio/edit.ts",
    "src/lib/audio/ducking.ts",
    "src/lib/audio/dsp.ts",
  ],
  { cwd: root, encoding: "utf8" },
);
if (tsc.status !== 0) throw new Error(tsc.stdout + tsc.stderr);
function walkJs(dir) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, name.name);
    if (name.isDirectory()) walkJs(file);
    else if (name.name.endsWith(".js")) {
      writeFileSync(
        file,
        readFileSync(file, "utf8").replaceAll(/from "(\.\.?\/[^"]+?)(?:\.js)?"/g, 'from "$1.js"'),
      );
    }
  }
}
walkJs(outDir);

const edit = await import(pathToFileURL(path.join(outDir, "audio/edit.js")).href);
const duck = await import(pathToFileURL(path.join(outDir, "audio/ducking.js")).href);

function buf(samples, sr = 48000, ch = 1) {
  const ctx = new FakeOffline(ch, samples.length, sr);
  const b = ctx.createBuffer(ch, samples.length, sr);
  for (let c = 0; c < ch; c++) b.getChannelData(c).set(samples);
  return b;
}

test("slice keeps the selected range", () => {
  const src = buf(Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7]), 8);
  const out = edit.sliceBuffer(src, 0.25, 0.75);
  assert.equal(out.length, 4);
  assert.deepEqual([...out.getChannelData(0)], [2, 3, 4, 5]);
});

test("deleteRegion removes the middle", () => {
  const src = buf(Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7]), 8);
  const out = edit.deleteRegion(src, 0.25, 0.75);
  assert.deepEqual([...out.getChannelData(0)], [0, 1, 6, 7]);
});

test("splitBuffer yields two parts", () => {
  const src = buf(Float32Array.from([1, 2, 3, 4]), 4);
  const [l, r] = edit.splitBuffer(src, 0.5);
  assert.deepEqual([...l.getChannelData(0)], [1, 2]);
  assert.deepEqual([...r.getChannelData(0)], [3, 4]);
});

test("concatBuffers joins and resamples", () => {
  const a = buf(Float32Array.from([1, 1]), 4);
  const b = buf(Float32Array.from([9, 9]), 4);
  const out = edit.concatBuffers(a, b);
  assert.deepEqual([...out.getChannelData(0)], [1, 1, 9, 9]);
});

test("EditHistory undo returns previous", () => {
  const hist = new edit.EditHistory(4);
  hist.push({
    buffer: buf(Float32Array.from([1, 2]), 2),
    markers: [],
    transcript: null,
    chapters: [],
  });
  const prev = hist.undo();
  assert.deepEqual([...prev.buffer.getChannelData(0)], [1, 2]);
  assert.equal(hist.canUndo, false);
});

test("insertAt splices a piece into the destination", () => {
  const dest = buf(Float32Array.from([1, 2, 5, 6]), 4);
  const piece = buf(Float32Array.from([3, 4]), 4);
  const out = edit.insertAt(dest, 0.5, piece);
  assert.deepEqual([...out.getChannelData(0)], [1, 2, 3, 4, 5, 6]);
});

test("ducking lowers music under a loud voice", () => {
  const n = 4800;
  const voice = new Float32Array(n);
  const music = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    music[i] = 0.5;
    if (i > n * 0.3 && i < n * 0.7) voice[i] = 0.8;
  }
  const mixed = duck.mixWithDuck(buf(voice), buf(music), {
    ...duck.defaultDuckSettings(),
    depthDb: 12,
    musicGain: 1,
    voiceGain: 0,
    attack: 0.01,
    release: 0.05,
    threshold: 0.05,
  });
  const data = mixed.getChannelData(0);
  const mid = Math.abs(data[Math.floor(n * 0.5)]);
  const edge = Math.abs(data[Math.floor(n * 0.1)]);
  assert.ok(mid < edge * 0.6, `mid ${mid} vs edge ${edge}`);
});
