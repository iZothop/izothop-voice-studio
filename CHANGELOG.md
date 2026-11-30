# Changelog

All notable releases of iZothop Voice Studio (previously developed under the working name SONARA). Dates are in Europe/Moscow.

## 1.9.1 — 2026-12-01

- App icon: periodic-table tile (iZ / 238) with a vintage ribbon microphone, acid lime field and a black frame.

## 1.9.0 — 2026-12-01

- Display name is **iZothop Voice Studio** (launcher label **iZothop Voice**). The package id is unchanged, so this update replaces the existing install. Earlier versions used the working name SONARA.
- Settings → “xAI connection”: add, change, or delete a direct xAI API key or your own proxy URL and token, with a connection test. Secrets go in Android Keystore / encrypted storage.
- The APK ships without a preset Worker URL or token. Add a connection in Settings.
- English interface, with a language switcher (system / Russian / English).
- Native HTTPS for direct xAI calls (avoids WebView CORS).
- Project files for a public GitHub release: GPL-3.0, privacy, security, contributing, CI.

## 1.8.1 — 2026-12-01

- Stop the transcript view from freezing and crashing the WebView on long transcripts while scrolling.

## 1.8.0 — 2026-12-01

- Automatic Russian stress marks, a review button for homographs, and a personal dictionary.
- Translate a transcript and speak the translation; recording brief (summary, tasks, chapters).
- Copy, paste, and repeat on the track. Dialogue voicing uses long-form synthesis.

## 1.7.3 — 2026-12-01

- Stress marks are sent as a capital vowel plus a combining acute, as WAV, matching the verified samples.

## 1.7.2 — 2026-11-30

- First attempt at syllable stress with U+0301 (superseded by 1.7.3).

## 1.7.1 — 2026-11-30

- Do not let the background work service hang text-to-speech.

## 1.7.0 — 2026-11-29

- Background STT/TTS, diarization, word seek, export, prosody, library search.

## 1.6.4

- Chunked STT, 50k TTS, spelling and punctuation check.

## 1.6.3

- “Done” on the in-app console, and no stale transcript on a new recording.

## 1.6.2

- Create a voice in the xAI console (Custom Tabs / in-app WebView), voice ID from the clipboard.

## 1.6.1

- Bind the transcript to the active clip; localize custom-voice errors.

## 1.6

- Fillers, recording meters, revoice, library search, chapters, templates.

## 1.5

- Library backup, timed STT, dialogue, voice presets, widget, markers.

## 1.3 – 1.4

- Compact mini-player and editor chrome; additional studio voices.

## 1.1

- First APK packaging: background record, RNNoise, LUFS, editor, music bed, Worker proxy.
