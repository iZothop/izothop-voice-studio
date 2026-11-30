import { dbToGain } from "./dsp";
import type { RecordSettings } from "./record-settings";

/** Replays the live input filters on a finished native take. */
export async function applyInputChain(
  buffer: AudioBuffer,
  settings: RecordSettings | null,
): Promise<AudioBuffer> {
  if (!settings) return buffer;
  const offline = new OfflineAudioContext(
    buffer.numberOfChannels,
    Math.max(1, buffer.length),
    buffer.sampleRate,
  );
  const src = offline.createBufferSource();
  src.buffer = buffer;
  const hpf = offline.createBiquadFilter();
  hpf.type = "highpass";
  hpf.frequency.value = settings.hpf || 20;
  hpf.Q.value = 0.7;
  const rumble = offline.createBiquadFilter();
  rumble.type = "highpass";
  rumble.frequency.value = settings.rumble ? 40 : 20;
  const wind = offline.createBiquadFilter();
  wind.type = "highpass";
  wind.frequency.value = settings.wind ? 180 : 20;
  wind.Q.value = 0.7;
  const gain = offline.createGain();
  gain.gain.value = dbToGain(settings.inputGainDb) * (settings.phaseInvert ? -1 : 1);
  const limiter = offline.createDynamicsCompressor();
  limiter.threshold.value = settings.limiter ? -2 : 0;
  limiter.knee.value = 0;
  limiter.ratio.value = settings.limiter ? 20 : 1;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  src.connect(hpf);
  hpf.connect(rumble);
  rumble.connect(wind);
  wind.connect(gain);
  gain.connect(limiter);
  limiter.connect(offline.destination);
  src.start();
  let out = await offline.startRendering();
  if (settings.gate) out = applyGate(out, settings.gateThreshold);
  return out;
}

function applyGate(buffer: AudioBuffer, threshold: number): AudioBuffer {
  const ctx = new OfflineAudioContext(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate,
  );
  const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  const ch0 = buffer.getChannelData(0);
  let env = 1;
  const hop = Math.max(1, Math.floor(buffer.sampleRate / 200));
  const envelopes = new Float32Array(buffer.length);
  for (let i = 0; i < ch0.length; i += hop) {
    let sum = 0;
    const end = Math.min(ch0.length, i + hop);
    for (let j = i; j < end; j++) sum += ch0[j]! * ch0[j]!;
    const rms = Math.sqrt(sum / Math.max(1, end - i));
    const target = rms >= threshold ? 1 : 0;
    env += (target - env) * (target ? 0.4 : 0.1);
    for (let j = i; j < end; j++) envelopes[j] = env;
  }
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < src.length; i++) dst[i] = src[i]! * (envelopes[i] ?? 1);
  }
  return out;
}
