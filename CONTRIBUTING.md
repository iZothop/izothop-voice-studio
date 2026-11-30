# Contributing

Thank you for considering a contribution to iZothop Voice Studio.

## Development

```bash
npm install
npm run dev
```

Open http://localhost:8080. Synthesis and transcription need a
connection: in the Android app, **Settings → xAI connection**. For a
local web preview, direct calls to `api.x.ai` may be blocked by CORS;
use a Worker or the APK’s native HTTP path.

```bash
npx tsc --noEmit
npm test
```

## Android

The native Java sources live in `native/android`. After `npx cap add android`:

```bash
chmod +x scripts/sync-native-android.sh
ANDROID_DIR=./android scripts/sync-native-android.sh
```

Release APK (no baked-in URL or token; users connect in Settings):

```bash
scripts/build-apk.sh 23 1.9.1 ./iZothop-Voice-Studio-1.9.1.apk
```

Never commit keystores or real tokens.

## Pull requests

- Keep the existing GPL-3.0 license.
- Do not add analytics or third-party trackers.
- Do not hard-code server URLs or secrets.
- Add or update tests when you change logic.
- Use the PR template.

The code of conduct is simple: be respectful, and do not include anyone’s
credentials in patches or screenshots.
