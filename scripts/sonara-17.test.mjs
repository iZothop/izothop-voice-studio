import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSttBody, toPlainText, toSrt, renameSpeaker, defaultSpeakerLabel } from "../src/lib/voice/transcript.ts";
import { mergeChunkTranscripts, remapChunkSpeakers } from "../src/lib/voice/stt-chunks.ts";
import { applyStressMarkup, prepareTtsSegments, clampTtsSpeed, pauseDurations } from "../src/lib/voice/tts-markup.ts";
import { toVtt, toDocx, toTxt } from "../src/lib/voice/export-transcript.ts";
import { highlightParts } from "../src/lib/audio/highlight.ts";

test("parseSttBody keeps official diarize speaker ids", () => {
  const t = parseSttBody({
    text: "привет как дела",
    duration: 2.1,
    words: [
      { text: "привет", start: 0.1, end: 0.5, speaker: 0 },
      { text: "как", start: 0.6, end: 0.8, speaker: 1 },
      { text: "дела", start: 0.9, end: 1.4, speaker: 1 },
    ],
  });
  assert.equal(t.words[0].speaker, 0);
  assert.equal(t.words[2].speaker, 1);
  assert.equal(t.speakers["0"], "Спикер 1");
  assert.equal(t.speakers["1"], "Спикер 2");
  const plain = toPlainText(t);
  assert.match(plain, /Спикер 1: привет/);
  assert.match(plain, /Спикер 2: как дела/);
});

test("speaker labels stay 1-based when the API already uses 1 and 2", () => {
  assert.equal(defaultSpeakerLabel(1, [1, 2]), "Спикер 1");
  assert.equal(defaultSpeakerLabel(2, [1, 2]), "Спикер 2");
  const t = parseSttBody({
    words: [
      { text: "да", start: 0, end: 0.2, speaker: 1 },
      { text: "нет", start: 0.3, end: 0.5, speaker: 2 },
    ],
  });
  assert.equal(t.speakers["1"], "Спикер 1");
  assert.equal(t.speakers["2"], "Спикер 2");
});

test("renameSpeaker persists and appears in SRT/VTT/TXT", () => {
  let t = parseSttBody({
    words: [
      { text: "алло", start: 0, end: 0.4, speaker: 0 },
      { text: "слушаю", start: 0.5, end: 1.0, speaker: 1 },
    ],
  });
  t = renameSpeaker(t, 0, "Анна");
  assert.equal(t.speakers["0"], "Анна");
  assert.match(toTxt(t), /Анна: алло/);
  assert.match(toSrt(t), /Анна: алло/);
  assert.match(toVtt(t), /<v Анна>алло/);
  assert.match(toVtt(t), /^WEBVTT/m);
});

test("docx zip contains speaker turns", () => {
  const t = parseSttBody({
    words: [
      { text: "добрый", start: 0, end: 0.4, speaker: 0 },
      { text: "день", start: 0.4, end: 0.7, speaker: 0 },
      { text: "здравствуйте", start: 0.8, end: 1.4, speaker: 1 },
    ],
  });
  const bytes = toDocx(t, "Проверка");
  assert.ok(bytes.length > 200);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  assert.match(text, /word\/document\.xml/);
  assert.match(text, /Проверка/);
  assert.match(text, /Спикер 1/);
  assert.match(text, /добрый день/);
  assert.match(text, /Спикер 2/);
});

test("remapChunkSpeakers aligns overlap labels and allocates new ids", () => {
  const prev = [
    { text: "раз", start: 88.0, end: 88.4, speaker: 0 },
    { text: "два", start: 89.7, end: 90.0, speaker: 1 },
  ];
  const incoming = [
    { text: "два", start: 89.7, end: 90.0, speaker: 0 },
    { text: "три", start: 90.4, end: 90.8, speaker: 1 },
  ];
  const mapped = remapChunkSpeakers(prev, incoming);
  assert.equal(mapped[0].speaker, 1);
  assert.equal(mapped[1].speaker, 2);
});

test("merged chunks keep remapped speakers", () => {
  const merged = mergeChunkTranscripts([
    {
      range: { index: 0, start: 0, end: 90 },
      transcript: {
        text: "раз два",
        words: [
          { text: "раз", start: 88.0, end: 88.4, speaker: 0 },
          { text: "два", start: 89.6, end: 89.9, speaker: 1 },
        ],
      },
    },
    {
      range: { index: 1, start: 89.5, end: 179.5 },
      transcript: {
        text: "два три",
        words: [
          { text: "два", start: 0.1, end: 0.4, speaker: 0 },
          { text: "три", start: 1.0, end: 1.3, speaker: 1 },
        ],
      },
    },
  ]);
  assert.equal(merged.words.map((w) => w.text).join(" "), "раз два три");
  assert.equal(merged.words[0].speaker, 0);
  assert.equal(merged.words[1].speaker, 1);
  assert.equal(merged.words[2].speaker, 2);
  assert.equal(merged.speakers["2"], "Спикер 3");
});

test("stress markup sends a capital vowel plus U+0301 and drops plus and emphasis", () => {
  const wire = "видЕ\u0301нье";
  assert.equal(applyStressMarkup("вид+енье"), wire);
  assert.equal(applyStressMarkup("видЕнье"), wire);
  assert.equal(applyStressMarkup("виде\u0301нье"), wire);
  assert.equal(applyStressMarkup("замОк"), "замО\u0301к");
  assert.equal(applyStressMarkup("зАмок"), "зА\u0301мок");
  assert.equal(applyStressMarkup("мукА"), "мукА\u0301");
  assert.equal(applyStressMarkup("Это вид+енье, не видение."), "Это видЕ\u0301нье, не видение.");
  assert.equal(applyStressMarkup("Эта мука."), "Эта мука.");
  assert.ok(!applyStressMarkup("вид+енье").includes("+"));
  assert.ok(!applyStressMarkup("видЕнье").includes("<emphasis>"));
  assert.equal(applyStressMarkup("Видение простое."), "Видение простое.");
  const poem = "Я помню чудное мгновенье… Как мимолетное вид+енье";
  const segs = prepareTtsSegments(poem, { poetry: true, pauseSec: 0.6 });
  const last = segs.filter((x) => x.kind === "text").at(-1);
  assert.equal(last?.text.trim(), "Как мимолетное видЕ\u0301нье");
  const body = JSON.stringify({
    text: applyStressMarkup("Как мимолетное вид+енье"),
    voice_id: "ara",
    language: "ru",
    speed: 1,
  });
  const parsed = JSON.parse(body);
  assert.equal(parsed.text, "Как мимолетное видЕ\u0301нье");
  assert.ok(parsed.text.includes("Е"));
  assert.ok(parsed.text.includes("\u0301"));
  assert.ok(!parsed.text.includes("+"));
});

test("ellipsis, blank line and poetry breaks become silences", () => {
  const a = prepareTtsSegments("Привет... как дела", { pauseSec: 0.8 });
  assert.equal(a[0].kind, "text");
  assert.match(a[0].text, /Привет/);
  assert.equal(a[1].kind, "silence");
  assert.equal(a[1].seconds, 0.8);
  assert.match(a[2].text, /как дела/);

  const b = prepareTtsSegments("Первый абзац.\n\nВторой абзац.", { pauseSec: 0.6 });
  const silence = b.find((s) => s.kind === "silence");
  assert.ok(silence && silence.seconds >= 0.8);

  const poem = prepareTtsSegments("Белеет парус одинокий\nВ тумане моря голубом\n\nИграют волны", {
    poetry: true,
    pauseSec: 0.7,
  });
  const pauses = poem.filter((s) => s.kind === "silence").map((s) => s.seconds);
  const d = pauseDurations({ poetry: true, pauseSec: 0.7 });
  assert.ok(pauses.includes(d.line));
  assert.ok(pauses.includes(d.stanza));
  assert.ok(pauses.includes(d.stanza) && d.stanza > d.line);
});

test("tts speed is clamped to the official 0.7–1.5 range", () => {
  assert.equal(clampTtsSpeed(0.2), 0.7);
  assert.equal(clampTtsSpeed(3), 1.5);
  assert.equal(clampTtsSpeed(1.25), 1.25);
});

test("full-text highlight marks the query inside a snippet", () => {
  const parts = highlightParts("добрый день, коллеги", "день");
  assert.deepEqual(
    parts.map((p) => p.hit),
    [false, true, false],
  );
  assert.equal(parts[1].text, "день");
});

import { withTimeout } from "../src/lib/native/with-timeout.ts";

test("withTimeout rejects a hanging promise quickly", async () => {
  const hung = new Promise(() => {});
  const t0 = Date.now();
  await assert.rejects(() => withTimeout(hung, 40, "sonara-work-start"), /sonara-work-start/);
  assert.ok(Date.now() - t0 < 400);
});

test("a timed-out background start still lets the TTS job run", async () => {
  async function bestEffort(run) {
    let active = false;
    try {
      await withTimeout(new Promise(() => {}), 30, "sonara-work-start");
      active = true;
    } catch {
      active = false;
    }
    const result = await run();
    return { active, result };
  }
  const out = await bestEffort(async () => "synthesized");
  assert.equal(out.active, false);
  assert.equal(out.result, "synthesized");
});

test("default synth text still produces a single speech segment", () => {
  const text = "Голос — это инструмент. SONARA собирает его в студии: запись, синтез и тонкая обработка.";
  const segs = prepareTtsSegments(text, { poetry: false, pauseSec: 0.6 });
  const texts = segs.filter((s) => s.kind === "text");
  assert.equal(texts.length, 1);
  assert.match(texts[0].text, /Голос/);
});
