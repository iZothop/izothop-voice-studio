/** User-facing Russian copy for Worker / xAI voice errors. Never log secrets here. */

export type TranscriptTiming = {
  duration?: number;
  words?: Array<{ end: number }>;
};

/** Seconds of slack when comparing a transcript's timing to the audio in the player. */
export function transcriptDurationTolerance(audioDuration: number): number {
  return Math.max(1, Math.abs(audioDuration) * 0.2);
}

/** Declared STT duration, or the last word's end if duration is missing. */
export function transcriptDurationSec(tr: TranscriptTiming | null | undefined): number | null {
  if (!tr) return null;
  if (typeof tr.duration === "number" && Number.isFinite(tr.duration) && tr.duration > 0) {
    return tr.duration;
  }
  const words = tr.words ?? [];
  if (words.length) {
    const end = words[words.length - 1]!.end;
    if (typeof end === "number" && Number.isFinite(end) && end > 0) return end;
  }
  return null;
}

/**
 * A transcript belongs to this audio only if its timing fits the clip duration.
 * Words ending before the clip (trailing silence) are fine; a 1:30 transcript
 * on a 1:09 recording is not.
 */
export function transcriptFitsAudio(
  tr: TranscriptTiming | null | undefined,
  audioDuration: number,
): boolean {
  if (!tr) return false;
  if (!(audioDuration > 0) || !Number.isFinite(audioDuration)) return true;
  const tol = transcriptDurationTolerance(audioDuration);
  const declared = typeof tr.duration === "number" && tr.duration > 0 ? tr.duration : null;
  if (declared !== null && Math.abs(declared - audioDuration) > tol) return false;
  const words = tr.words ?? [];
  if (words.length) {
    const last = words[words.length - 1]!.end;
    if (typeof last === "number" && last > audioDuration + tol) return false;
  }
  return true;
}

export function visibleTranscript<T extends TranscriptTiming>(
  activeId: string | null,
  transcriptClipId: string | null,
  transcript: T | null,
  audioDuration?: number,
): T | null {
  if (!activeId || !transcript || activeId !== transcriptClipId) return null;
  if (typeof audioDuration === "number" && Number.isFinite(audioDuration) && audioDuration > 0) {
    if (!transcriptFitsAudio(transcript, audioDuration)) return null;
  }
  return transcript;
}

export function localizeVoiceError(raw: string, kind: "stt" | "tts" | "clone" = "stt"): string {
  const text = (raw || "").replace(/\s+/g, " ").trim();
  const blob = text.toLowerCase();

  if (
    /custom voices are not enabled for this team/.test(blob) ||
    (/not enabled for this team/.test(blob) && /voice/.test(blob)) ||
    /without an enterprise contract/.test(blob) ||
    (blob.includes("enterprise") && /custom voice|create api|gated/.test(blob))
  ) {
    return [
      "Клонирование голоса не включено в аккаунте xAI.",
      "Через API создать голос можно только на тарифе Enterprise.",
      "Сделайте голос в консоли xAI (до 30 бесплатно), скопируйте Voice ID в меню карточки и вставьте его сюда — синтез по ID работает.",
      "Чтобы включить создание через API, напишите в отдел продаж xAI.",
      "По документации функция сейчас доступна только в США, кроме Иллинойса.",
    ].join(" ");
  }

  if (/illinois/.test(blob) || /not available in your (region|country)/.test(blob)) {
    return "Клонирование голоса по документации xAI сейчас доступно только в США, кроме Иллинойса.";
  }

  if (
    /failed to fetch|networkerror|load failed|err_internet|offline|econnreset|etimedout|network request failed/.test(
      blob,
    ) ||
    /не удалось связаться/.test(blob)
  ) {
    return "Нет связи с голосовым сервером. Проверьте интернет и попробуйте ещё раз.";
  }

  if (/too many requests|rate limit|429/.test(blob)) {
    return "Слишком много запросов. Подождите минуту и попробуйте ещё раз.";
  }

  if (/401|unauthorized|нет доступа к голосовому прокси/.test(blob)) {
    return "Нет доступа к голосовому прокси. Проверьте сборку приложения.";
  }

  if (!text) {
    return kind === "clone"
      ? "Не удалось создать голос."
      : kind === "tts"
        ? "Не удалось синтезировать речь."
        : "Не удалось расшифровать запись.";
  }

  // Keep already-Russian messages; don't pass raw English stack traces through.
  if (/[а-яё]/i.test(text) && !/custom voices are not enabled/i.test(text)) return text;
  if (kind === "clone") {
    return `Не удалось создать голос: ${text.slice(0, 200)}`;
  }
  if (kind === "stt") {
    return `Не удалось расшифровать запись: ${text.slice(0, 200)}`;
  }
  return `Ошибка синтеза: ${text.slice(0, 200)}`;
}

export function isCloneDisabledError(raw: string, status?: number): boolean {
  const blob = `${status ?? ""} ${raw}`.toLowerCase();
  return (
    /custom voices are not enabled for this team/.test(blob) ||
    /without an enterprise contract/.test(blob) ||
    ((status === 401 || status === 403) && /voice|enterprise|gated|forbidden/.test(blob))
  );
}
