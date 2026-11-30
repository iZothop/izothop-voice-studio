# iZothop Voice Studio

A self-contained voice studio for Android (including devices without Google Mobile Services): record, denoise, edit, transcribe, and synthesize speech with [xAI](https://x.ai) voices.

**Language:** this file is in English. The Russian guide is in [README.ru.md](README.ru.md).

Copyright © 2026 Mikhail Shmidt. Licensed under the [GNU GPL v3](LICENSE).

## Features

- Record in the background, a home-screen shortcut/widget, loudness meters
- On-device RNNoise-style denoising, silence trim, loudness normalization
- Waveform editing: crop, cut, copy, paste, repeat, fade, undo
- Music bed with ducking under speech
- Grok text-to-speech, including long text, dialogue by role, and Russian stress marks
- Speech-to-text with word timings, speakers, search, chapters, and a brief
- Translation and dubbing of a transcript (via xAI, when connected)
- Works without GMS (Huawei / HarmonyOS-compatible Android WebView)

## Screenshots

Add real screenshots under [`docs/screenshots/`](docs/screenshots/README.md) and link them here. No mock-ups are bundled with the source.

<!--
![Studio](docs/screenshots/studio.png)
![Recording](docs/screenshots/record.png)
![Synthesis](docs/screenshots/synth.png)
![xAI connection](docs/screenshots/settings-connection.png)
-->

## Install an APK

1. Download a release APK (it ships with no server URL and no token).
2. Allow installation from the browser or file manager.
3. Open the app → **Settings** (gear) → **xAI connection**.
4. Choose one mode:
   - **Your xAI API key (direct)** — the key is stored in the Android Keystore. The app talks to `api.x.ai` through a native HTTPS call (not the WebView, so CORS is not required).
   - **Your proxy (URL and token)** — run the Worker in [`worker/`](worker/README.md), then paste its URL and `SONARA_APP_TOKEN`.
5. Use **Test connection**, then **Save**.

Until a connection is saved, synthesis and transcription show a short hint with a link to Settings.


## Requirements

- Android 7 (API 24) or later, including Huawei devices without GMS
- No Google Play Services, Chrome, or Google account are required
- A network connection only when you use xAI features
- Your own xAI API key, or a proxy you host

## Build from source

```bash
npm install
npx tsc --noEmit
npm test
```

Web preview:

```bash
npm run dev
```

Android (Capacitor 6):

```bash
npx cap add android          # first time
ANDROID_DIR=./android scripts/sync-native-android.sh
# then sign with your keystore (see keystore.properties.example)
scripts/build-apk.sh 23 1.9.1 ./iZothop-Voice-Studio-1.9.1.apk
```

Do not set `XAI_API_KEY`, a Worker URL, or an app token in Vite or in the APK. Connection is configured in the app.

More detail is in [CONTRIBUTING.md](CONTRIBUTING.md). Privacy: [PRIVACY.md](PRIVACY.md). Security: [SECURITY.md](SECURITY.md). Third-party licenses: [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
