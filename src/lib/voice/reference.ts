export const MIN_REFERENCE_SECONDS = 12;
export const MAX_REFERENCE_SECONDS = 75;
const TARGET_RATE = 16000;

export async function audioBufferToReferenceWav(
  buffer: AudioBuffer,
): Promise<{ blob: Blob; seconds: number }> {
  if (buffer.duration < MIN_REFERENCE_SECONDS) {
    throw new Error("Нужно хотя бы 12 секунд речи, лучше около минуты");
  }
  const seconds = Math.min(buffer.duration, MAX_REFERENCE_SECONDS);
  const length = Math.max(1, Math.floor(seconds * TARGET_RATE));
  const offline = new OfflineAudioContext(1, length, TARGET_RATE);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  const data = rendered.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < data.length; i += 32) {
    const amp = Math.abs(data[i] ?? 0);
    if (amp > peak) peak = amp;
  }
  if (peak < 0.01) throw new Error("В записи почти тишина — проверьте микрофон");
  return { blob: encodeMonoWav(data, TARGET_RATE), seconds };
}

function encodeMonoWav(data: Float32Array, sampleRate: number): Blob {
  const length = data.length;
  const bytes = length * 2;
  const ab = new ArrayBuffer(44 + bytes);
  const view = new DataView(ab);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, bytes, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s = Math.max(-1, Math.min(1, data[i] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([ab], { type: "audio/wav" });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
