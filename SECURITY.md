# Security

Please report vulnerabilities in iZothop Voice Studio privately. If the project is on GitHub,
use **Security → Report a vulnerability** (a private advisory) instead
of a public issue.

Do not attach API keys, proxy tokens, or keystore files to reports.

## What to include

- App version (`versionName` / `versionCode`)
- Device and OS (for example Huawei Pura 80, HarmonyOS / Android)
- Steps to reproduce, and which release APK was used

## Scope

In scope: credential storage, the in-app proxy/direct connection, the
sample Cloudflare Worker, build and signing scripts in this repository.

Out of scope: the xAI service itself, and servers that you deploy with
your own keys.

## Secrets in this project

- The xAI API key must never be placed in the APK, Vite env, or git.
- Public APKs must not contain a Worker URL or app token.
- `*.jks` and `keystore.properties` are gitignored.
