import { Capacitor, registerPlugin } from "@capacitor/core";

type SonaraSecurePlugin = {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
  clearPrefix(options: { prefix: string }): Promise<void>;
};

const SonaraSecure = registerPlugin<SonaraSecurePlugin>("SonaraSecure");

const memory = new Map<string, string>();
const webPrefix = "sonara-secure:";

function webGet(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    return sessionStorage.getItem(webPrefix + key);
  } catch {
    return null;
  }
}

function webSet(key: string, value: string) {
  memory.set(key, value);
  try {
    sessionStorage.setItem(webPrefix + key, value);
  } catch {
    /* private mode */
  }
}

export async function secureGet(key: string): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await SonaraSecure.get({ key });
      return res.value ?? null;
    } catch {
      return null;
    }
  }
  return webGet(key);
}

export async function secureSet(key: string, value: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SonaraSecure.set({ key, value });
    return;
  }
  webSet(key, value);
}

export async function secureRemove(key: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SonaraSecure.remove({ key });
    return;
  }
  memory.delete(key);
  try {
    sessionStorage.removeItem(webPrefix + key);
  } catch {
    /* ignore */
  }
}

export async function secureClearPrefix(prefix: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await SonaraSecure.clearPrefix({ prefix });
    return;
  }
  for (const key of [...memory.keys()]) {
    if (key.startsWith(prefix)) memory.delete(key);
  }
  try {
    const drop: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(webPrefix + prefix)) drop.push(k);
    }
    drop.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

export { SonaraSecure };
