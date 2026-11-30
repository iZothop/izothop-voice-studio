import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_TEXT_CHARS, STT_CHUNK_SEC, STT_OVERLAP_SEC, STT_SAMPLE_RATE, TTS_CHUNK_CHARS, XAI_TTS_MAX_CHARS } from "../src/lib/voice/limits.ts";
import { splitTtsChunks, ttsChunkCount } from "../src/lib/voice/tts-chunks.ts";
import { mergeChunkTranscripts, pcmWavBytes, planSttRanges, wordsOwnedByChunk } from "../src/lib/voice/stt-chunks.ts";
import { alignProofToWords, applyTextChanges, hitsToChanges } from "../src/lib/voice/proof.ts";

test("a 1:24 stereo 48 kHz WAV exceeds the old 3.5 MB Worker cap", () => {
  const stereo48 = pcmWavBytes(84, 48_000, 2, 16);
  assert.ok(stereo48 > 3_500_000);
  assert.ok(stereo48 > 16_000_000 && stereo48 < 17_000_000);
});

test("the same 1:24 clip as mono 16 kHz fits well under 3.5 MB", () => {
  const mono16 = pcmWavBytes(84, STT_SAMPLE_RATE, 1, 16);
  assert.ok(mono16 < 3_000_000);
  assert.equal(Math.round(mono16 / 1000), 2688);
});

test("30 minutes is split into ~90 s windows with overlap", () => {
  const ranges = planSttRanges(30 * 60);
  assert.ok(ranges.length >= 20 && ranges.length <= 22);
  assert.equal(ranges[0].start, 0);
  assert.ok(ranges[0].end - ranges[0].start <= 120);
  assert.ok(ranges[1].start < ranges[0].end);
  assert.ok(ranges[1].start >= ranges[0].end - STT_OVERLAP_SEC - 0.01);
  assert.ok(Math.abs(ranges.at(-1).end - 1800) < 0.05);
  for (const r of ranges) {
    assert.ok(r.end - r.start <= STT_CHUNK_SEC + 0.01);
    assert.ok(pcmWavBytes(r.end - r.start) < 3_500_000);
  }
});

test("overlap words are owned by exactly one chunk", () => {
  const overlap = 0.5;
  const a = { index: 0, start: 0, end: 90 };
  const b = { index: 1, start: 89.5, end: 179.5 };
  const first = [
    { text: "раз", start: 88.0, end: 88.4 },
    { text: "два", start: 89.6, end: 89.9 },
  ];
  const second = [
    { text: "два", start: 0.1, end: 0.4 }, // global 89.6–89.9
    { text: "три", start: 1.0, end: 1.4 },
  ];
  const w1 = wordsOwnedByChunk(first, a, overlap, false);
  const w2 = wordsOwnedByChunk(second, b, overlap, true);
  const texts = [...w1, ...w2].map((w) => w.text);
  assert.deepEqual(texts, ["раз", "два", "три"]);
  assert.ok(w2.find((w) => w.text === "два").start > 89);
});

test("merged transcript offsets timestamps and drops overlap duplicates", () => {
  const merged = mergeChunkTranscripts(
    [
      {
        range: { index: 0, start: 0, end: 90 },
        transcript: {
          text: "привет мир",
          duration: 90,
          words: [
            { text: "привет", start: 1, end: 1.4 },
            { text: "мир", start: 89.8, end: 90 },
          ],
        },
      },
      {
        range: { index: 1, start: 89.5, end: 120 },
        transcript: {
          text: "мир всем",
          duration: 30.5,
          words: [
            { text: "мир", start: 0.3, end: 0.5 },
            { text: "всем", start: 2, end: 2.4 },
          ],
        },
      },
    ],
    0.5,
    120,
  );
  assert.equal(merged.words.map((w) => w.text).join(" "), "привет мир всем");
  assert.equal(merged.duration, 120);
  assert.ok(merged.words.at(-1).start > 90);
  assert.ok(merged.words[1].start > 89);
});

test("TTS splitter keeps every chunk within the official xAI cap and the app cap", () => {
  assert.ok(MAX_TEXT_CHARS === 50_000);
  assert.ok(XAI_TTS_MAX_CHARS === 60_000);
  assert.ok(MAX_TEXT_CHARS < XAI_TTS_MAX_CHARS);
  assert.ok(TTS_CHUNK_CHARS < XAI_TTS_MAX_CHARS);
  const sentence = "Это предложение номер {n}. ";
  let text = "";
  while (text.length < 50_000) text += sentence.replace("{n}", String(text.length));
  text = text.slice(0, 50_000);
  const chunks = splitTtsChunks(text, TTS_CHUNK_CHARS);
  assert.ok(chunks.length >= 12);
  assert.ok(chunks.every((c) => c.length <= TTS_CHUNK_CHARS));
  assert.ok(chunks.every((c) => c.length <= XAI_TTS_MAX_CHARS));
  assert.ok(chunks.every((c) => /[.!?…]$/.test(c.trim()) || c.length < TTS_CHUNK_CHARS));
  const joined = chunks.join("");
  assert.ok(Math.abs(joined.replace(/\s+/g, "").length - text.replace(/\s+/g, "").length) < 20);
});

test("short TTS text is a single chunk", () => {
  assert.deepEqual(splitTtsChunks("Привет, мир."), ["Привет, мир."]);
  assert.equal(ttsChunkCount("Привет"), 1);
});

test("paragraphs are preferred cut points", () => {
  const a = "А".repeat(2000);
  const b = "Б".repeat(2000);
  const chunks = splitTtsChunks(`${a}\n\n${b}`, 2500);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].includes("А") && !chunks[0].includes("Б"));
});

test("Yandex-style spelling hits apply right-to-left", () => {
  const text = "превет как дила";
  const changes = hitsToChanges([
    { word: "превет", s: ["привет"], pos: 0, len: 6 },
    { word: "дила", s: ["дела"], pos: 11, len: 4 },
  ]);
  assert.equal(applyTextChanges(text, changes), "привет как дела");
});

test("punctuation alignment keeps timings and only edits word text", () => {
  const words = [
    { text: "привет", start: 0, end: 0.4 },
    { text: "как", start: 0.5, end: 0.7 },
    { text: "дела", start: 0.8, end: 1.1 },
  ];
  const { words: next, changes } = alignProofToWords(words, "Привет, как дела?");
  assert.equal(next[0].text, "Привет,");
  assert.equal(next[2].text, "дела?");
  assert.equal(next[0].start, 0);
  assert.equal(next[2].end, 1.1);
  assert.ok(changes.length >= 2);
});
