# iZothop Voice Studio — voice proxy (Cloudflare Worker)

English first, Russian below.

This Worker forwards speech and chat jobs from the app to `https://api.x.ai`. The xAI API key stays on the Worker and is never shipped in the APK.

The default Wrangler project name in `wrangler.toml` is `sonara-voice-proxy`. You may rename the Worker in your Cloudflare account; the app only needs the public URL and the app token.

## Secrets

Set these with Wrangler. Do not put them in the repo or in the APK.

| Name | Purpose |
| --- | --- |
| `XAI_API_KEY` | xAI API key. Worker-only. |
| `SONARA_APP_TOKEN` | Shared app token. The APK sends it as `X-Sonara-Token` (or `Authorization: Bearer`). |

```bash
cd worker
npx wrangler secret put XAI_API_KEY
npx wrangler secret put SONARA_APP_TOKEN
npx wrangler deploy
```

The default URL looks like `https://sonara-voice-proxy.<your-account>.workers.dev`. A custom route is optional.

Then, in the app: Settings → xAI connection → “Your proxy”, and paste the Worker URL and the same token. Never put `XAI_API_KEY`, the Worker URL, or the app token in Vite env or in the APK.

## Routes

| Method | Path | Upstream |
| --- | --- | --- |
| GET | `/health` or `/` | local, no token |
| OPTIONS | any allowed path | CORS preflight |
| POST | `/v1/tts` | `https://api.x.ai/v1/tts` |
| POST | `/v1/stt` | `https://api.x.ai/v1/stt` |
| POST | `/v1/custom-voices` | `https://api.x.ai/v1/custom-voices` |
| DELETE | `/v1/custom-voices/:id` | `https://api.x.ai/v1/custom-voices/:id` |
| POST | `/v1/spell` | Yandex Speller (no xAI key in the response) |
| POST | `/v1/proofread` | xAI chat (`grok-4.3`) |
| POST | `/v1/stress` | xAI chat: add stress marks only |
| POST | `/v1/translate` | xAI chat: translate text |
| POST | `/v1/summarize` | xAI chat: summary, tasks, chapter quotes |

Request body cap is 15 MB. TTS text is accepted up to 50,000 characters. Anything else returns 404. Missing or wrong token returns 401. Rate limit is 30 requests / 60 seconds per token (optional `SONARA_RATE_LIMIT` binding in `wrangler.toml`).

---

# Прокси голоса iZothop Voice Studio (Cloudflare Worker)

Worker пересылает задачи речи и чата в `https://api.x.ai`. Ключ xAI живёт только на Worker и не попадает в APK.

Имя проекта в `wrangler.toml` по умолчанию — `sonara-voice-proxy`. Его можно сменить; приложению нужны только публичный URL и токен.

## Секреты

Задаются через Wrangler, не в репозитории и не в APK.

| Имя | Назначение |
| --- | --- |
| `XAI_API_KEY` | ключ xAI, только на Worker |
| `SONARA_APP_TOKEN` | общий токен приложения (`X-Sonara-Token` или `Authorization: Bearer`) |

```bash
cd worker
npx wrangler secret put XAI_API_KEY
npx wrangler secret put SONARA_APP_TOKEN
npx wrangler deploy
```

Адрес по умолчанию: `https://sonara-voice-proxy.<ваш-аккаунт>.workers.dev`. Затем в приложении: Настройки → «Подключение к xAI» → «Свой прокси». `XAI_API_KEY`, адрес Worker и токен приложения в Vite и в APK класть нельзя.
