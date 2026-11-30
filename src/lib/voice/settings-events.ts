type SettingsTab = "connection" | "language";

const listeners = new Set<(tab: SettingsTab) => void>();

export function openSettings(tab: SettingsTab = "connection") {
  listeners.forEach((fn) => fn(tab));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sonara:open-settings", { detail: tab }));
  }
}

export function subscribeSettings(fn: (tab: SettingsTab) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
