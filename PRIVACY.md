# Privacy policy

iZothop Voice Studio is a voice studio that runs on your device. This document describes
what the app does with audio, text, and credentials.

## What stays on the device

Recordings, the clip library, transcripts, personal stress dictionary,
language preference, and editor state are stored locally on the device.
Secrets (your xAI API key, or the URL and token of your own proxy) are
stored in Android encrypted storage backed by the Android Keystore. They
are not written into the APK, logs, or crash reports by the app.

## What leaves the device

Nothing is sent anywhere until you configure a connection in
**Settings → xAI connection** and then use a feature that needs it
(synthesis, transcription, custom voice, translation, brief, or
model-assisted stress marks).

- **Direct key mode.** The app talks to `https://api.x.ai` from the device.
  The audio or text you submit for that request is sent to xAI together
  with your key. The app does not add a third-party relay.
- **Proxy mode.** The app talks only to the HTTPS URL you entered. The
  bundled Worker in this repository is an optional relay you can host
  yourself; it keeps the xAI key on the server and accepts a separate
  app token.

Optional spelling checks may call Yandex Speller with the text you asked
to check.

The project has no analytics, advertising, or crash-reporting SDK, and
it does not require Google Mobile Services (GMS).

## Connection

The APK ships with no server URL and no token. You add a direct xAI API key
or your own proxy in Settings. Secrets are stored in Android encrypted storage.


## Deleting data

Use in-app controls to delete clips and to delete saved connection
credentials. Uninstalling the app removes local storage on the device.

## Contact

If this project is published on GitHub, use the repository’s security
advisory flow or an issue for privacy questions.
