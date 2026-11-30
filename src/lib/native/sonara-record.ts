import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type NativePermState = "granted" | "denied" | "prompt";

export type MetersEvent = {
  peak: number;
  frames: number;
  capturing: boolean;
  paused: boolean;
  waveform: string;
};

export type StoppedEvent = {
  reason: "user" | "notification" | "error" | string;
  path: string;
  sampleRate: number;
  channels: number;
  frames: number;
  wasCapturing: boolean;
  markers?: number[];
};

export type MarkerEvent = {
  time: number;
  markers?: number[];
};

export type RecordStatus = {
  running: boolean;
  capturing: boolean;
  paused: boolean;
  sampleRate: number;
  channels: number;
  frames: number;
  pendingStartRecord?: boolean;
  markers?: number[];
};

export type LaunchAction = {
  startRecord?: boolean;
  running: boolean;
  capturing: boolean;
  paused: boolean;
  sampleRate: number;
  channels: number;
  frames?: number;
  pendingStartRecord?: boolean;
  markers?: number[];
};

export interface SonaraRecordPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  requestPermissions(): Promise<{
    recordAudio: NativePermState;
    notifications: NativePermState;
  }>;
  start(options: { sampleRate: number; channels: number; capturing?: boolean }): Promise<{
    sampleRate: number;
    channels: number;
  }>;
  setCapturing(options: { capturing: boolean; prerollMs?: number }): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  setMonitor(options: { gain: number }): Promise<void>;
  stop(): Promise<{
    path: string;
    sampleRate: number;
    channels: number;
    frames: number;
    wasCapturing: boolean;
  }>;
  readPcm(options: {
    path: string;
    channels: number;
    frameOffset: number;
    frames: number;
  }): Promise<{ pcm: string; bytes: number }>;
  addListener(
    eventName: "meters",
    listener: (event: MetersEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "stopped",
    listener: (event: StoppedEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "error",
    listener: (event: { message: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "marker",
    listener: (event: MarkerEvent) => void,
  ): Promise<PluginListenerHandle>;
  addMarker(): Promise<{ markers?: number[] }>;
  status(): Promise<RecordStatus>;
  consumeLaunch(): Promise<LaunchAction>;
  removeAllListeners(): Promise<void>;
}

const SonaraRecord = registerPlugin<SonaraRecordPlugin>("SonaraRecord");

export function isNativeRecordPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function isNativeRecordAvailable(): Promise<boolean> {
  if (!isNativeRecordPlatform()) return false;
  try {
    const res = await SonaraRecord.isAvailable();
    return Boolean(res.available);
  } catch {
    return false;
  }
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = view.getInt16(i * 2, true);
    out[i] = s < 0 ? s / 0x8000 : s / 0x7fff;
  }
  return out;
}

export { SonaraRecord };
