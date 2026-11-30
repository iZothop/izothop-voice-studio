/** Shared text and media limits for the APK, the web client and the Worker. */

/** User-facing cap for synthesis, dialogue and long transcript fields. */
export const MAX_TEXT_CHARS = 50_000;

/** Official xAI TTS per-request cap (docs.x.ai /v1/tts). Never exceed this in one call. */
export const XAI_TTS_MAX_CHARS = 60_000;

/**
 * Conservative TTS chunk size. 50k fits in one official request, but a single
 * 50k call can time out and makes a huge clip; sentence-sized chunks keep
 * progress visible and let us fade/normalize between parts.
 */
export const TTS_CHUNK_CHARS = 4_000;

/** Mono 16 kHz is the native rate of grok-voice-transcribe-2.0. */
export const STT_SAMPLE_RATE = 16_000;

/** Chunk length for STT uploads (seconds). 90 s mono 16 kHz 16-bit WAV ≈ 2.9 MB. */
export const STT_CHUNK_SEC = 90;

/** Overlap between neighbouring STT chunks, to avoid cutting a word in half. */
export const STT_OVERLAP_SEC = 0.5;

/** Worker / client safety cap for one STT upload (bytes). */
export const STT_MAX_UPLOAD_BYTES = 8_000_000;

export const YANDEX_SPELL_CHUNK = 10_000;
