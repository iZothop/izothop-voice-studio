import { Capacitor, registerPlugin } from "@capacitor/core";

/** Official console page where the user creates their own voice. We only show it. */
export const XAI_VOICE_LIBRARY_URL = "https://console.x.ai/team/default/voice/voice-library";

type SonaraWebPlugin = {
  customTabsAvailable(): Promise<{ available: boolean; package: string }>;
  openInApp(options: { url: string; title?: string }): Promise<void>;
  addListener(event: "closed", cb: () => void): Promise<{ remove: () => Promise<void> }>;
};

const SonaraWeb = registerPlugin<SonaraWebPlugin>("SonaraWeb");

export type ConsoleOpenMode = "custom-tabs" | "webview" | "tab";

let lastConsoleMode: ConsoleOpenMode | null = null;

/**
 * Voice ID format per docs.x.ai custom-voices: 8 lowercase letters/digits (e.g. "nlbqfwie").
 * Accepts a clipboard string that is the ID alone, or contains exactly one isolated 8-char token.
 */
export function extractVoiceId(raw: string | null | undefined): string | null {
  const text = String(raw ?? "").trim();
  if (!text || text.length > 200) return null;
  const whole = text.toLowerCase();
  if (/^[a-z0-9]{8}$/.test(whole)) return whole;
  const hits = whole.match(/(?<![a-z0-9_-])[a-z0-9]{8}(?![a-z0-9_-])/g) ?? [];
  const uniq = [...new Set(hits)].filter((h) => /[a-z]/.test(h) || /\d/.test(h));
  return uniq.length === 1 ? uniq[0] : null;
}

/** Opens the console: Custom Tabs if a provider exists, else our in-app WebView (Huawei without GMS). */
export async function openXaiConsole(): Promise<ConsoleOpenMode> {
  if (!Capacitor.isNativePlatform()) {
    window.open(XAI_VOICE_LIBRARY_URL, "_blank", "noopener");
    lastConsoleMode = "tab";
    return "tab";
  }
  let tabs = false;
  try {
    tabs = (await SonaraWeb.customTabsAvailable()).available;
  } catch {
    tabs = false;
  }
  if (tabs) {
    try {
      const { Browser } = await import("@capacitor/browser");
      await Browser.open({ url: XAI_VOICE_LIBRARY_URL, toolbarColor: "#0c0c0d" });
      lastConsoleMode = "custom-tabs";
      return "custom-tabs";
    } catch {
      /* fall through to WebView */
    }
  }
  const closed = waitForWebviewClosed();
  await SonaraWeb.openInApp({ url: XAI_VOICE_LIBRARY_URL, title: "Консоль xAI" });
  lastConsoleMode = "webview";
  await closed;
  lastConsoleMode = null;
  return "webview";
}

function waitForWebviewClosed(): Promise<void> {
  return new Promise((resolve) => {
    let handle: { remove: () => Promise<void> } | null = null;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      if (handle) void handle.remove();
      resolve();
    };
    void SonaraWeb.addListener("closed", done)
      .then((h) => {
        handle = h;
        if (settled) void h.remove();
      })
      .catch(() => done());
  });
}

export async function readClipboardText(): Promise<string> {
  try {
    if (Capacitor.isNativePlatform()) {
      const { Clipboard } = await import("@capacitor/clipboard");
      const r = await Clipboard.read();
      return typeof r.value === "string" ? r.value : "";
    }
    return (await navigator.clipboard?.readText?.()) ?? "";
  } catch {
    return "";
  }
}

/** Calls back once when the user comes back from the console (resume or browser closed). */
export async function onReturnFromConsole(cb: () => void): Promise<() => void> {
  let fired = false;
  const once = () => {
    if (fired) return;
    fired = true;
    cleanup();
    setTimeout(cb, 350);
  };
  const removers: Array<() => void> = [];
  const cleanup = () => removers.splice(0).forEach((r) => r());
  if (Capacitor.isNativePlatform()) {
    // In-app WebView emits "closed" on Готово / Назад / system back.
    // Custom Tabs emit browserFinished. Generic app resume is only used for Custom Tabs:
    // a file-picker in the WebView would otherwise fire too early.
    try {
      const c = await SonaraWeb.addListener("closed", once);
      removers.push(() => void c.remove());
    } catch {
      /* ignore */
    }
    try {
      const { Browser } = await import("@capacitor/browser");
      const b = await Browser.addListener("browserFinished", once);
      removers.push(() => void b.remove());
    } catch {
      /* ignore */
    }
    try {
      const { App } = await import("@capacitor/app");
      const h = await App.addListener("appStateChange", (s) => {
        if (s.isActive && lastConsoleMode === "custom-tabs") once();
      });
      removers.push(() => void h.remove());
    } catch {
      /* ignore */
    }
  } else {
    const vis = () => {
      if (document.visibilityState === "visible") once();
    };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("focus", once);
    removers.push(() => document.removeEventListener("visibilitychange", vis));
    removers.push(() => window.removeEventListener("focus", once));
  }
  return cleanup;
}
