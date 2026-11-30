import createRNNWasmModule from "./vendor/rnnoise.js";
import wasmUrl from "./vendor/rnnoise.wasm?url";

export const RNNOISE_RATE = 48000;
export const RNNOISE_FRAME = 480;

type WasmModule = {
  _malloc: (n: number) => number;
  _free: (p: number) => void;
  _rnnoise_create: () => number;
  _rnnoise_destroy: (state: number) => void;
  _rnnoise_process_frame: (state: number, outPtr: number, inPtr: number) => number;
  HEAPF32: Float32Array;
};

let modulePromise: Promise<WasmModule> | null = null;

export async function loadRnnoise(): Promise<WasmModule> {
  if (!modulePromise) {
    modulePromise = Promise.resolve(
      createRNNWasmModule({
        locateFile: (file: string) => (file.endsWith(".wasm") ? wasmUrl : file),
      }),
    ) as Promise<WasmModule>;
  }
  return modulePromise;
}

export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  if (input.length === 0) return input;
  const outLen = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  const last = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio;
    const i0 = Math.min(last, Math.floor(x));
    const i1 = Math.min(last, i0 + 1);
    const f = x - i0;
    out[i] = input[i0]! * (1 - f) + input[i1]! * f;
  }
  return out;
}

export class RnnoiseProcessor {
  private state: number;
  private ptr: number;
  private inTail = new Float32Array(0);
  private outQueue = new Float32Array(0);

  constructor(private mod: WasmModule) {
    this.state = mod._rnnoise_create();
    this.ptr = mod._malloc(RNNOISE_FRAME * 4);
  }

  processInPlace(data: Float32Array) {
    const merged = new Float32Array(this.inTail.length + data.length);
    merged.set(this.inTail);
    merged.set(data, this.inTail.length);
    const frames = Math.floor(merged.length / RNNOISE_FRAME);
    const used = frames * RNNOISE_FRAME;
    const produced = new Float32Array(used);
    for (let f = 0; f < frames; f++) {
      const tmp = merged.subarray(f * RNNOISE_FRAME, (f + 1) * RNNOISE_FRAME);
      this.runFrame(tmp, 0);
      produced.set(tmp, f * RNNOISE_FRAME);
    }
    this.inTail = merged.subarray(used).slice();
    const allOut = new Float32Array(this.outQueue.length + produced.length);
    allOut.set(this.outQueue);
    allOut.set(produced, this.outQueue.length);
    if (allOut.length >= data.length) {
      data.set(allOut.subarray(0, data.length));
      this.outQueue = allOut.subarray(data.length).slice();
    } else {
      data.fill(0);
      data.set(allOut, 0);
      this.outQueue = new Float32Array(0);
    }
  }

  /** Process a complete buffer (pads the last frame with zeros). */
  processBuffer(input: Float32Array): Float32Array {
    const out = new Float32Array(input.length);
    let offset = 0;
    const tmp = new Float32Array(RNNOISE_FRAME);
    while (offset < input.length) {
      tmp.fill(0);
      const n = Math.min(RNNOISE_FRAME, input.length - offset);
      tmp.set(input.subarray(offset, offset + n));
      this.runFrame(tmp, 0);
      out.set(tmp.subarray(0, n), offset);
      offset += n;
    }
    return out;
  }

  private runFrame(data: Float32Array, offset: number) {
    const heap = this.mod.HEAPF32;
    const base = this.ptr >> 2;
    for (let i = 0; i < RNNOISE_FRAME; i++) {
      heap[base + i] = (data[offset + i] ?? 0) * 0x7fff;
    }
    this.mod._rnnoise_process_frame(this.state, this.ptr, this.ptr);
    for (let i = 0; i < RNNOISE_FRAME; i++) {
      data[offset + i] = heap[base + i]! / 0x7fff;
    }
  }

  destroy() {
    try {
      this.mod._rnnoise_destroy(this.state);
      this.mod._free(this.ptr);
    } catch {
      /* */
    }
  }
}

export async function createRnnoiseProcessor(): Promise<RnnoiseProcessor> {
  const mod = await loadRnnoise();
  return new RnnoiseProcessor(mod);
}

export async function denoiseBuffer(buffer: AudioBuffer): Promise<AudioBuffer> {
  const proc = await createRnnoiseProcessor();
  try {
    const ctx = new OfflineAudioContext(
      buffer.numberOfChannels,
      buffer.length,
      buffer.sampleRate,
    );
    const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const src = buffer.getChannelData(c);
      const at48 = resample(src, buffer.sampleRate, RNNOISE_RATE);
      // new processor state per channel keeps channels independent
      const p = c === 0 ? proc : await createRnnoiseProcessor();
      const clean = p.processBuffer(at48);
      if (p !== proc) p.destroy();
      const back = resample(clean, RNNOISE_RATE, buffer.sampleRate);
      const dst = out.getChannelData(c);
      dst.set(back.subarray(0, dst.length));
    }
    return out;
  } finally {
    proc.destroy();
  }
}
