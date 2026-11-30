# iZothop Voice Studio

Автономная студия голоса для Android, в том числе без Google Mobile Services: запись, шумоподавление, монтаж, расшифровка и синтез речи голосами [xAI](https://x.ai).

**Language:** English guide — [README.md](README.md).

Copyright © 2026 Mikhail Shmidt. Лицензия: [GNU GPL v3](LICENSE).

## Возможности

- Запись в фоне, ярлык и виджет на главном экране, индикаторы уровня
- Шумоподавление на устройстве (RNNoise), обрезка тишины, нормализация громкости
- Монтаж на дорожке: вырезать, оставить, копировать, вставить, повторить, fade, undo
- Фоновая музыка с приглушением под голосом
- Синтез Grok: длинный текст, озвучка по ролям, русские ударения
- Расшифровка с таймкодами, спикерами, поиском, главами и конспектом
- Перевод расшифровки и дубляж (через xAI, если настроено подключение)
- Работает без GMS (WebView на Huawei / HarmonyOS)

## Скриншоты

Настоящие снимки экрана положите в [`docs/screenshots/`](docs/screenshots/README.md) и вставьте сюда ссылками. В исходниках макетов нет.

<!--
![Студия](docs/screenshots/studio.png)
![Запись](docs/screenshots/record.png)
![Синтез](docs/screenshots/synth.png)
![Подключение к xAI](docs/screenshots/settings-connection.png)
-->

## Установка APK

1. Скачайте APK (в нём нет адреса сервера и токена).
2. Разрешите установку из браузера или файлового менеджера.
3. Откройте приложение → **Настройки** (шестерёнка) → **Подключение к xAI**.
4. Выберите режим:
   - **Свой ключ xAI напрямую** — ключ хранится в Android Keystore. Запросы к `api.x.ai` идут через нативный HTTPS, не через WebView (CORS не нужен).
   - **Свой прокси (URL и токен)** — разверните Worker из [`worker/`](worker/README.md), затем укажите его URL и `SONARA_APP_TOKEN`.
5. Нажмите **Проверить соединение**, затем **Сохранить**.

Пока подключение не сохранено, синтез и расшифровка показывают подсказку со ссылкой в настройки.

Личная сборка может содержать преднастроенный прокси по умолчанию, чтобы уже установленное приложение не сломалось. Его по-прежнему можно сменить или удалить в настройках.

## Требования

- Android 7 (API 24) и новее, включая устройства Huawei без GMS
- Google Play Services, Chrome и аккаунт Google не нужны
- Сеть нужна только для функций xAI
- Свой ключ API xAI или свой прокси

## Сборка из исходников

```bash
npm install
npx tsc --noEmit
npm test
```

Веб-просмотр:

```bash
npm run dev
```

Android (Capacitor 6):

```bash
npx cap add android          # первый раз
ANDROID_DIR=./android scripts/sync-native-android.sh
# подпись — свой keystore (см. keystore.properties.example)
scripts/build-apk.sh 23 1.9.1 ./iZothop-Voice-Studio-1.9.1.apk
```

Не задавайте `XAI_API_KEY`, адрес Worker или токен приложения в Vite и не вшивайте их в APK. Подключение настраивается в самом приложении.

Подробности: [CONTRIBUTING.md](CONTRIBUTING.md), [PRIVACY.md](PRIVACY.md), [SECURITY.md](SECURITY.md), [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
