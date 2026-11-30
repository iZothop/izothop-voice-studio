import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptStressMarkup,
  applyAutoStress,
  bareWord,
  findHomographs,
  hasManualStress,
  identityKey,
  replaceHomograph,
  textsMatchWithoutStress,
} from "../src/lib/voice/auto-stress.ts";
import { applyStressMarkup, prepareTtsSegments } from "../src/lib/voice/tts-markup.ts";
import { chaptersFromBrief, parseBriefPayload, parseDialogueLines } from "../src/lib/voice/brief.ts";

test("unique poetic words get stress and manual marks win", () => {
  const auto = applyAutoStress("Как мимолетное виденье и торты на столе, договор подписан, красивее сада.", {
    personal: {},
  });
  assert.match(auto.text, /видЕнье/);
  assert.match(auto.text, /мимолЕтное/);
  assert.match(auto.text, /тОрты/);
  assert.match(auto.text, /договОр/);
  assert.match(auto.text, /красИвее/);
  const manual = applyAutoStress("Как мимолетное вид+енье", { personal: {} });
  assert.match(manual.text, /вид\+енье/);
  assert.ok(hasManualStress("вид+енье"));
  assert.ok(hasManualStress("виде\u0301нье"));
  assert.ok(hasManualStress("видЕнье"));
  assert.ok(!hasManualStress("виденье"));
  assert.ok(!hasManualStress("Эта"));
});

test("homographs are flagged, not auto-picked, unless in the personal lexicon", () => {
  const auto = applyAutoStress("На горе стоял старый замок.", { personal: {} });
  assert.equal(auto.text, "На горе стоял старый замок.");
  assert.equal(auto.hits.length, 1);
  assert.equal(auto.hits[0].bare, "замок");
  assert.ok(auto.hits[0].forms.includes("зАмок"));
  assert.ok(auto.hits[0].forms.includes("замОк"));
  const chosen = replaceHomograph(auto.text, auto.hits[0], "зАмок");
  assert.equal(chosen, "На горе стоял старый зАмок.");
  const personal = applyAutoStress("На горе стоял старый замок.", { personal: { замок: "замОк" } });
  assert.equal(personal.text, "На горе стоял старый замОк.");
  assert.equal(personal.hits.length, 0);
});

test("identity check rejects a model that changed a word", () => {
  const src = "Как мимолетное виденье";
  assert.ok(textsMatchWithoutStress(src, "Как мимолЕтное видЕнье"));
  assert.ok(textsMatchWithoutStress(src, "Как мимолетное виде\u0301нье"));
  assert.equal(acceptStressMarkup(src, "Как мимолЕтное видЕнье"), "Как мимолЕтное видЕнье");
  assert.equal(acceptStressMarkup(src, "Как мимолетное видение"), null);
  assert.equal(identityKey("вид+енье"), identityKey("видЕнье"));
  assert.equal(bareWord("видЕнье"), "виденье");
});

test("wire markup still turns plus and capitals into capital+acute", () => {
  const marked = applyAutoStress("Я помню чудное мгновенье. Как мимолетное вид+енье.", { personal: {} });
  const segs = prepareTtsSegments(marked.text);
  const joined = segs.filter((s) => s.kind === "text").map((s) => s.text).join(" ");
  assert.match(joined, /мгновЕ/);
  assert.match(joined, /видЕ/);
  assert.ok(joined.includes("\u0301"));
  assert.ok(!joined.includes("+"));
  assert.equal(applyStressMarkup("Эта мукА."), "Эта мукА\u0301.");
  assert.equal(applyStressMarkup("ЗвонИт телефон."), "ЗвонИ\u0301т телефон.");
});

test("homograph finder skips already marked words", () => {
  const hits = findHomographs("Это зАмок, а не замок.");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].word, "замок");
});

test("dialogue parser splits Name: lines", () => {
  const lines = parseDialogueLines("Анна: Привет.\nИван: Здравствуй, как дела?\nПросто реплика");
  assert.equal(lines.length, 3);
  assert.equal(lines[0].role, "Анна");
  assert.equal(lines[1].role, "Иван");
  assert.equal(lines[2].role, "Роль");
});

test("brief payload parses JSON and maps chapter quotes to word times", () => {
  const parsed = parseBriefPayload({
    summary: "Коротко о встрече.",
    tasks: ["Позвонить клиенту"],
    chapters: [{ title: "Начало разговора", quote: "добрый вечер" }, { title: "Пусто" }],
  });
  assert.ok(parsed);
  assert.equal(parsed.summary, "Коротко о встрече.");
  assert.deepEqual(parsed.tasks, ["Позвонить клиенту"]);
  const transcript = {
    text: "добрый вечер как дела",
    duration: 4,
    words: [
      { text: "добрый", start: 0.2, end: 0.6 },
      { text: "вечер", start: 0.7, end: 1.1 },
      { text: "как", start: 1.4, end: 1.6 },
      { text: "дела", start: 1.7, end: 2.2 },
    ],
  };
  const chapters = chaptersFromBrief(parsed, transcript, 4);
  assert.ok(chapters.length >= 1);
  assert.equal(chapters[0].start, 0);
  const named = chapters.find((c) => c.title === "Начало разговора");
  assert.ok(named);
  assert.ok(named.start <= 0.2 + 1e-6);
});

test("fenced model JSON is accepted by the brief parser", () => {
  const parsed = parseBriefPayload('```json\n{"summary":"Ок","tasks":[],"chapters":[]}\n```');
  assert.equal(parsed?.summary, "Ок");
});
