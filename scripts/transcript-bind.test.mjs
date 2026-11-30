import { test } from "node:test";
import assert from "node:assert/strict";
import { localizeVoiceError, visibleTranscript, isCloneDisabledError } from "../src/lib/voice/errors.ts";

test("stale transcript is hidden when the active clip changes", () => {
  const oldTr = { text: "Добрый вечер, как вы себя чувствуете?" };
  assert.equal(visibleTranscript("dialog-id", "dialog-id", oldTr), oldTr);
  assert.equal(visibleTranscript("new-take-id", "dialog-id", oldTr), null);
  assert.equal(visibleTranscript("new-take-id", "new-take-id", null), null);
  assert.equal(visibleTranscript(null, "dialog-id", oldTr), null);
});

test("custom voices team gate is shown in Russian", () => {
  const msg = localizeVoiceError("Custom voices are not enabled for this team.", "clone");
  assert.match(msg, /Клонирование голоса не включено в аккаунте xAI/);
  assert.match(msg, /Enterprise/);
  assert.match(msg, /консоли xAI/);
  assert.equal(isCloneDisabledError("Custom voices are not enabled for this team.", 403), true);
});

test("network errors for STT are in Russian", () => {
  const msg = localizeVoiceError("Failed to fetch", "stt");
  assert.match(msg, /Нет связи с голосовым сервером/);
});

import { transcriptFitsAudio, transcriptDurationSec } from "../src/lib/voice/errors.ts";

const longText = "Шумов Каменск длинный синтезированный текст";
const tr90 = {
  text: longText,
  duration: 90,
  words: [
    { text: "Шумов", start: 0, end: 1.2 },
    { text: "Каменск", start: 80, end: 89.5 },
  ],
};
const tr109 = {
  text: "Моя запись",
  duration: 69,
  words: [
    { text: "Моя", start: 0.2, end: 0.6 },
    { text: "запись", start: 60, end: 68 },
  ],
};

test("transcript from a 1:30 clip is hidden on 1:09 player audio", () => {
  const audio109 = 69;
  assert.equal(transcriptFitsAudio(tr90, audio109), false);
  assert.equal(visibleTranscript("clip-a", "clip-a", tr90, audio109), null);
});

test("same clip id is not enough when duration does not match the player", () => {
  // The 1.6.1 bind only checked ids; a reused/overwritten clip kept the old text.
  assert.equal(visibleTranscript("synth-altair", "synth-altair", tr90), tr90);
  assert.equal(visibleTranscript("synth-altair", "synth-altair", tr90, 69), null);
});

test("matching duration keeps the transcript", () => {
  assert.equal(transcriptFitsAudio(tr109, 69), true);
  assert.equal(visibleTranscript("rec-1", "rec-1", tr109, 69), tr109);
  assert.equal(visibleTranscript("rec-1", "other", tr109, 69), null);
});

test("words that run past the audio invalidate the transcript", () => {
  const tr = { text: "ok", words: [{ text: "ok", start: 0, end: 90 }] };
  assert.equal(transcriptFitsAudio(tr, 69), false);
  assert.equal(visibleTranscript("c", "c", tr, 69), null);
});

test("trailing silence does not invalidate a shorter transcript", () => {
  const tr = { text: "коротко", words: [{ text: "коротко", start: 0.1, end: 58 }] };
  assert.equal(transcriptFitsAudio(tr, 69), true);
  assert.equal(visibleTranscript("c", "c", tr, 69), tr);
});

test("transcriptDurationSec prefers declared duration", () => {
  assert.equal(transcriptDurationSec(tr90), 90);
  assert.equal(transcriptDurationSec({ text: "x", words: [{ text: "x", start: 0, end: 12.5 }] }), 12.5);
});
