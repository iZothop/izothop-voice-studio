import { defaultEq, type EqState } from "./types";

export interface EqPreset {
  id: string;
  name: string;
  group: "voice" | "space" | "character";
  apply: () => EqState;
}

const base = defaultEq;

function withPatch(patch: (eq: EqState) => void): EqState {
  const eq = base();
  patch(eq);
  return eq;
}

export const EQ_PRESETS: EqPreset[] = [
  {
    id: "clean",
    name: "Чистый",
    group: "voice",
    apply: () => base(),
  },
  {
    id: "podcast",
    name: "Подкаст",
    group: "voice",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-2, -1, 0, 1, 2, 3, 2, 1, 2, 1];
        eq.lowShelf = -1.5;
        eq.presence = 2.5;
        eq.air = 1.5;
        eq.compressor.enabled = true;
        eq.compressor.threshold = -20;
        eq.compressor.ratio = 3.5;
        eq.compressor.makeup = 3;
        eq.deesser.enabled = true;
        eq.deesser.amount = 4;
        eq.limiter = true;
      }),
  },
  {
    id: "radio",
    name: "Радио",
    group: "voice",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-6, -4, -1, 2, 4, 5, 3, 1, -1, -3];
        eq.lowShelf = -4;
        eq.highShelf = -2;
        eq.presence = 4;
        eq.compressor.enabled = true;
        eq.compressor.threshold = -16;
        eq.compressor.ratio = 6;
        eq.compressor.makeup = 4;
        eq.warmth = 0.25;
      }),
  },
  {
    id: "broadcast",
    name: "Эфир",
    group: "voice",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-3, -1, 1, 2, 1, 2, 3, 2, 3, 2];
        eq.presence = 3;
        eq.air = 2.5;
        eq.compressor.enabled = true;
        eq.compressor.threshold = -18;
        eq.compressor.ratio = 4;
        eq.compressor.makeup = 2;
        eq.limiter = true;
        eq.normalize = true;
      }),
  },
  {
    id: "studio",
    name: "Студия",
    group: "voice",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [0, 0, 1, 0, -1, 1, 2, 1, 2, 3];
        eq.air = 3;
        eq.presence = 1.5;
        eq.compressor.enabled = true;
        eq.compressor.threshold = -22;
        eq.compressor.ratio = 2.5;
        eq.reverb.mix = 0.08;
        eq.reverb.size = 0.25;
      }),
  },
  {
    id: "phone",
    name: "Телефон",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-12, -12, -8, 2, 6, 8, 4, -6, -12, -12];
        eq.lowShelf = -8;
        eq.highShelf = -10;
        eq.compressor.enabled = true;
        eq.compressor.ratio = 8;
        eq.warmth = 0.4;
        eq.width = 0;
      }),
  },
  {
    id: "deep",
    name: "Глубокий",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.pitch = -5;
        eq.formant = -4;
        eq.bands = [3, 4, 3, 1, 0, -1, -1, 0, 1, 0];
        eq.lowShelf = 3;
        eq.warmth = 0.35;
      }),
  },
  {
    id: "bright",
    name: "Яркий",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.pitch = 3;
        eq.formant = 3;
        eq.bands = [-2, -1, 0, 1, 1, 2, 3, 4, 5, 4];
        eq.air = 4;
        eq.presence = 3;
      }),
  },
  {
    id: "child",
    name: "Детский",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.pitch = 7;
        eq.formant = 8;
        eq.speed = 1.05;
        eq.bands = [-3, -1, 1, 2, 3, 2, 2, 3, 2, 1];
        eq.presence = 2;
      }),
  },
  {
    id: "robot",
    name: "Робот",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-4, 2, -3, 5, -2, 4, -1, 3, 0, 2];
        eq.formant = -6;
        eq.delay.mix = 0.18;
        eq.delay.time = 0.08;
        eq.delay.feedback = 0.45;
        eq.width = 1.4;
        eq.warmth = 0.55;
      }),
  },
  {
    id: "monster",
    name: "Монстр",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.pitch = -8;
        eq.formant = -10;
        eq.bands = [6, 5, 3, 1, 0, -2, -3, -2, -1, 0];
        eq.lowShelf = 5;
        eq.reverb.mix = 0.22;
        eq.reverb.size = 0.7;
        eq.warmth = 0.5;
      }),
  },
  {
    id: "whisper",
    name: "Шёпот",
    group: "character",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-6, -4, -2, 0, 1, 3, 5, 6, 5, 3];
        eq.presence = 4;
        eq.air = 5;
        eq.outputGain = -4;
        eq.reverb.mix = 0.16;
        eq.gate.enabled = true;
        eq.gate.threshold = -42;
      }),
  },
  {
    id: "cinema",
    name: "Кино",
    group: "space",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [2, 1, 0, 0, 1, 2, 1, 2, 3, 2];
        eq.reverb.mix = 0.28;
        eq.reverb.size = 0.75;
        eq.reverb.decay = 0.7;
        eq.width = 1.5;
        eq.lowShelf = 1.5;
        eq.air = 2;
      }),
  },
  {
    id: "hall",
    name: "Зал",
    group: "space",
    apply: () =>
      withPatch((eq) => {
        eq.reverb.mix = 0.42;
        eq.reverb.size = 0.9;
        eq.reverb.decay = 0.82;
        eq.width = 1.6;
        eq.bands = [0, 0, 0, 0, 0, 1, 1, 2, 2, 1];
      }),
  },
  {
    id: "lofi",
    name: "Лоу-фай",
    group: "space",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-8, -4, 1, 3, 2, 0, -2, -6, -10, -12];
        eq.warmth = 0.6;
        eq.highShelf = -6;
        eq.width = 0.7;
        eq.delay.mix = 0.12;
        eq.delay.time = 0.33;
      }),
  },
  {
    id: "asmr",
    name: "ASMR",
    group: "space",
    apply: () =>
      withPatch((eq) => {
        eq.bands = [-2, 0, 1, 2, 1, 2, 3, 5, 6, 5];
        eq.air = 6;
        eq.presence = 3;
        eq.reverb.mix = 0.12;
        eq.reverb.size = 0.2;
        eq.width = 1.7;
        eq.compressor.enabled = true;
        eq.compressor.threshold = -24;
        eq.compressor.ratio = 2;
      }),
  },
];
