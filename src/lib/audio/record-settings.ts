export type CaptureFormat = "wav" | "mp3" | "aac" | "webm";
export type ChannelMode = "mono" | "stereo";
export type SampleRateOpt = 44100 | 48000;
export type BitDepth = 16 | 24;
export type Bitrate = 96 | 128 | 192;
export type InputMode = "voice" | "ambient";
export type HpfHz = 0 | 80 | 120;
export type MonitorPath = "dry" | "fx" | "mix";

export interface RecordSettings {
  deviceId: string;
  channels: ChannelMode;
  sampleRate: SampleRateOpt;
  bitDepth: BitDepth;
  format: CaptureFormat;
  bitrate: Bitrate;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  rnnoise: boolean;
  autoGain: boolean;
  inputGainDb: number;
  limiter: boolean;
  rumble: boolean;
  hpf: HpfHz;
  wind: boolean;
  phaseInvert: boolean;
  gate: boolean;
  gateThreshold: number;
  inputMode: InputMode;
  countdown: boolean;
  metronome: boolean;
  bpm: number;
  vad: boolean;
  vadThreshold: number;
  preroll: number;
  nameTemplate: string;
  maxDuration: number;
  monitor: boolean;
  monitorGain: number;
  monitorPath: MonitorPath;
  speakerProtect: boolean;
  autoStopSilence: boolean;
  silenceSeconds: number;
  tail: number;
  keepAwake: boolean;
  autoTrim: boolean;
  autoNormalize: boolean;
  takeFade: number;
  punchIn: boolean;
  haptic: boolean;
  skipReview: boolean;
}

export const defaultRecordSettings = (): RecordSettings => ({
  deviceId: "",
  channels: "mono",
  sampleRate: 48000,
  bitDepth: 16,
  format: "wav",
  bitrate: 192,
  echoCancellation: false,
  noiseSuppression: false,
  rnnoise: true,
  autoGain: false,
  inputGainDb: 0,
  limiter: true,
  rumble: true,
  hpf: 80,
  wind: false,
  phaseInvert: false,
  gate: false,
  gateThreshold: 0.04,
  inputMode: "voice",
  countdown: true,
  metronome: false,
  bpm: 90,
  vad: false,
  vadThreshold: 0.08,
  preroll: 0.4,
  nameTemplate: "Запись {n}",
  maxDuration: 0,
  monitor: false,
  monitorGain: 0.7,
  monitorPath: "fx",
  speakerProtect: true,
  autoStopSilence: false,
  silenceSeconds: 2,
  tail: 0.4,
  keepAwake: true,
  autoTrim: false,
  autoNormalize: false,
  takeFade: 0,
  punchIn: false,
  haptic: true,
  skipReview: false,
});

export function applyInputMode(mode: InputMode): Partial<RecordSettings> {
  if (mode === "voice") {
    return {
      inputMode: "voice",
      echoCancellation: true,
      noiseSuppression: true,
      rnnoise: true,
      autoGain: false,
      hpf: 80,
      rumble: true,
      wind: false,
      channels: "mono",
      limiter: true,
      gate: false,
    };
  }
  return {
    inputMode: "ambient",
    echoCancellation: false,
    noiseSuppression: false,
    rnnoise: false,
    autoGain: false,
    hpf: 0,
    rumble: false,
    wind: false,
    channels: "stereo",
    limiter: false,
    gate: false,
  };
}

export const REOPEN_KEYS: (keyof RecordSettings)[] = [
  "deviceId",
  "channels",
  "sampleRate",
  "echoCancellation",
  "noiseSuppression",
  "autoGain",
];

export function formatTakeName(template: string, n: number, mode: InputMode): string {
  const now = new Date();
  const date = now.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  const time = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return (
    template
      .replaceAll("{n}", String(n))
      .replaceAll("{date}", date)
      .replaceAll("{time}", time)
      .replaceAll("{mode}", mode === "voice" ? "голос" : "окружение")
      .trim()
      .slice(0, 80) || `Запись ${n}`
  );
}

export function sanitizeRecordSettings(raw: unknown): RecordSettings {
  const d = defaultRecordSettings();
  if (!raw || typeof raw !== "object") return d;
  const p = raw as Partial<RecordSettings>;
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  return {
    deviceId: typeof p.deviceId === "string" ? p.deviceId : d.deviceId,
    channels: p.channels === "stereo" ? "stereo" : "mono",
    sampleRate: p.sampleRate === 44100 ? 44100 : 48000,
    bitDepth: p.bitDepth === 24 ? 24 : 16,
    format: p.format === "aac" || p.format === "webm" || p.format === "mp3" ? p.format : "wav",
    bitrate: p.bitrate === 96 || p.bitrate === 128 ? p.bitrate : 192,
    echoCancellation: bool(p.echoCancellation, d.echoCancellation),
    noiseSuppression: bool(p.noiseSuppression, d.noiseSuppression),
    rnnoise: bool(p.rnnoise, d.rnnoise),
    autoGain: bool(p.autoGain, d.autoGain),
    inputGainDb: clamp(Number(p.inputGainDb ?? d.inputGainDb), -12, 24),
    limiter: bool(p.limiter, d.limiter),
    rumble: bool(p.rumble, d.rumble),
    hpf: p.hpf === 120 || p.hpf === 80 || p.hpf === 0 ? p.hpf : d.hpf,
    wind: bool(p.wind, d.wind),
    phaseInvert: bool(p.phaseInvert, d.phaseInvert),
    gate: bool(p.gate, d.gate),
    gateThreshold: clamp(Number(p.gateThreshold ?? d.gateThreshold), 0.01, 0.3),
    inputMode: p.inputMode === "ambient" ? "ambient" : "voice",
    countdown: bool(p.countdown, d.countdown),
    metronome: bool(p.metronome, d.metronome),
    bpm: clamp(Math.round(Number(p.bpm ?? d.bpm)), 40, 200),
    vad: bool(p.vad, d.vad),
    vadThreshold: clamp(Number(p.vadThreshold ?? d.vadThreshold), 0.02, 0.4),
    preroll: clamp(Number(p.preroll ?? d.preroll), 0, 1),
    nameTemplate: String(p.nameTemplate ?? d.nameTemplate).slice(0, 80),
    maxDuration: clamp(Number(p.maxDuration ?? 0), 0, 600),
    monitor: bool(p.monitor, d.monitor),
    monitorGain: clamp(Number(p.monitorGain ?? d.monitorGain), 0, 1),
    monitorPath: p.monitorPath === "dry" || p.monitorPath === "mix" ? p.monitorPath : "fx",
    speakerProtect: bool(p.speakerProtect, d.speakerProtect),
    autoStopSilence: bool(p.autoStopSilence, d.autoStopSilence),
    silenceSeconds: clamp(Number(p.silenceSeconds ?? d.silenceSeconds), 0.5, 8),
    tail: clamp(Number(p.tail ?? d.tail), 0, 1.5),
    keepAwake: bool(p.keepAwake, d.keepAwake),
    autoTrim: bool(p.autoTrim, d.autoTrim),
    autoNormalize: bool(p.autoNormalize, d.autoNormalize),
    takeFade: clamp(Number(p.takeFade ?? d.takeFade), 0, 1.5),
    punchIn: bool(p.punchIn, d.punchIn),
    haptic: bool(p.haptic, d.haptic),
    skipReview: bool(p.skipReview, d.skipReview),
  };
}

export const FORMAT_OPTIONS: { id: CaptureFormat; label: string }[] = [
  { id: "wav", label: "WAV" },
  { id: "mp3", label: "MP3" },
  { id: "aac", label: "AAC" },
  { id: "webm", label: "WebM" },
];
