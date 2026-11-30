export const EQ_BANDS = [
  { freq: 31, label: "31" },
  { freq: 62, label: "62" },
  { freq: 125, label: "125" },
  { freq: 250, label: "250" },
  { freq: 500, label: "500" },
  { freq: 1000, label: "1k" },
  { freq: 2000, label: "2k" },
  { freq: 4000, label: "4k" },
  { freq: 8000, label: "8k" },
  { freq: 16000, label: "16k" },
] as const;

export type ClipSource = "record" | "import" | "tts" | "demo";

export interface Marker {
  t: number;
  label?: string;
}

export type { Transcript, TranscriptWord } from "../voice/transcript";
export type { Chapter } from "./chapters";

export type ExportFormat = "wav" | "mp3" | "ogg" | "aac" | "webm";

export interface ClipMeta {
  id: string;
  name: string;
  createdAt: number;
  duration: number;
  sampleRate: number;
  channels: number;
  bytes: number;
  source: ClipSource;
  mime: string;
  notes?: string;
  artist?: string;
  markers?: Marker[];
  chapters?: import("./chapters").Chapter[];
  transcript?: import("../voice/transcript").Transcript;
}

export interface StoredClip extends ClipMeta {
  blob: Blob;
}

export interface CompressorState {
  enabled: boolean;
  threshold: number;
  ratio: number;
  attack: number;
  release: number;
  makeup: number;
}

export interface GateState {
  enabled: boolean;
  threshold: number;
}

export interface DeesserState {
  enabled: boolean;
  amount: number;
}

export interface ReverbState {
  mix: number;
  size: number;
  decay: number;
}

export interface DelayState {
  mix: number;
  time: number;
  feedback: number;
}

export interface EqState {
  bands: number[];
  lowShelf: number;
  highShelf: number;
  presence: number;
  air: number;
  pitch: number;
  formant: number;
  speed: number;
  compressor: CompressorState;
  gate: GateState;
  deesser: DeesserState;
  reverb: ReverbState;
  delay: DelayState;
  warmth: number;
  width: number;
  outputGain: number;
  bypass: boolean;
  limiter: boolean;
  fadeIn: number;
  fadeOut: number;
  normalize: boolean;
  loudnessTarget: number;
}

export const defaultEq = (): EqState => ({
  bands: EQ_BANDS.map(() => 0),
  lowShelf: 0,
  highShelf: 0,
  presence: 0,
  air: 0,
  pitch: 0,
  formant: 0,
  speed: 1,
  compressor: {
    enabled: false,
    threshold: -18,
    ratio: 4,
    attack: 12,
    release: 120,
    makeup: 0,
  },
  gate: { enabled: false, threshold: -48 },
  deesser: { enabled: false, amount: 0 },
  reverb: { mix: 0, size: 0.45, decay: 0.5 },
  delay: { mix: 0, time: 0.22, feedback: 0.28 },
  warmth: 0,
  width: 1,
  outputGain: 0,
  bypass: false,
  limiter: true,
  fadeIn: 0,
  fadeOut: 0,
  normalize: false,
  loudnessTarget: -16,
});

export type StudioTab = "studio" | "record" | "synth" | "library";

export const IMPORT_ACCEPT =
  "audio/*,.wav,.mp3,.aac,.m4a,.ogg,.oga,.flac,.webm,.aiff,.aif,.opus,.caf,.3gp";

export const EXPORT_FORMATS: {
  id: ExportFormat;
  label: string;
  ext: string;
  hint: string;
}[] = [
  { id: "wav", label: "WAV", ext: "wav", hint: "Без потерь, 16 бит PCM" },
  { id: "mp3", label: "MP3", ext: "mp3", hint: "192 кбит/с, универсальный" },
  { id: "ogg", label: "OGG", ext: "ogg", hint: "Opus/Vorbis, компактный" },
  { id: "aac", label: "AAC", ext: "m4a", hint: "AAC в контейнере M4A" },
  { id: "webm", label: "WebM", ext: "webm", hint: "Opus, для веба" },
];
