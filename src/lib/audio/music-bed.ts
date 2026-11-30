export interface LoadedBed {
  name: string;
  buffer: AudioBuffer;
}

let bed: LoadedBed | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function getMusicBed(): LoadedBed | null {
  return bed;
}

export function setMusicBed(next: LoadedBed | null) {
  bed = next;
  emit();
}

export function subscribeMusicBed(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
