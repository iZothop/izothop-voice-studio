import assert from "node:assert/strict";
import test from "node:test";
import { wordIndexAtTime, chunkTranscriptWords, TRANSCRIPT_CHUNK_WORDS } from "../src/lib/voice/transcript-view.ts";

function makeWords(count, { dur = 0.4, speakers = [0] } = {}) {
  return Array.from({ length: count }, (_, i) => {
    const start = i * dur;
    return {
      text: `слово${i}`,
      start,
      end: start + dur * 0.85,
      speaker: speakers[Math.floor(i / Math.ceil(count / speakers.length)) % speakers.length],
    };
  });
}

test("wordIndexAtTime matches the previous linear findIndex rule", () => {
  const words = makeWords(200);
  // gap after word 50
  words[50] = { ...words[50], end: words[50].start + 0.1 };
  const samples = [0, 0.2, 20.01, 19.999, words[50].end + 0.02, words[50].end + 0.05, 79.9, 1000, -1];
  for (const t of samples) {
    const linear = words.findIndex((w) => t >= w.start && t < w.end + 0.04);
    assert.equal(wordIndexAtTime(words, t), linear, `t=${t}`);
  }
});

test("wordIndexAtTime prefers the first of two overlapping words", () => {
  const words = [
    { text: "a", start: 0, end: 1 },
    { text: "b", start: 0.5, end: 1.5 },
  ];
  assert.equal(wordIndexAtTime(words, 0.7), 0);
});

test("chunkTranscriptWords keeps global indices and speaker labels", () => {
  const words = makeWords(250, { speakers: [0, 1] });
  const chunks = chunkTranscriptWords(words, 80);
  assert.ok(chunks.length >= 4);
  const flattened = [];
  for (const chunk of chunks) {
    assert.ok(chunk.words.length <= 80);
    chunk.words.forEach((w, j) => {
      const i = chunk.startIndex + j;
      assert.equal(w, words[i]);
      flattened.push(w);
    });
  }
  assert.equal(flattened.length, words.length);
  const speakerChunks = chunks.filter((c) => c.showSpeaker);
  assert.ok(speakerChunks.length >= 2);
  // only the first slice of a turn shows the speaker chip
  for (const chunk of chunks) {
    if (chunk.startIndex > 0) {
      const prev = words[chunk.startIndex - 1];
      const first = chunk.words[0];
      if (prev && first && prev.speaker === first.speaker) {
        assert.equal(chunk.showSpeaker, false);
      }
    }
  }
});

test("default chunk size is 80 words", () => {
  assert.equal(TRANSCRIPT_CHUNK_WORDS, 80);
  const chunks = chunkTranscriptWords(makeWords(80));
  assert.equal(chunks[0].words.length, 80);
});
