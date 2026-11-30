"use client";

import { useEffect, useState } from "react";

const KEYBOARD_THRESHOLD_PX = 80;
const SHOT_KEYBOARD_PX = 320;

function shotKeyboard(): boolean {
  if (typeof document === "undefined") return false;
  if (document.documentElement.dataset.sonaraShot === "keyboard") return true;
  return typeof location !== "undefined" && location.hash === "#shot-keyboard";
}

export function useVisualViewport() {
  const [height, setHeight] = useState(() =>
    typeof window === "undefined"
      ? 800
      : (window.visualViewport?.height ?? window.innerHeight),
  );
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    let pluginOpen: boolean | null = null;
    let showHandle: { remove: () => Promise<void> } | undefined;
    let hideHandle: { remove: () => Promise<void> } | undefined;
    let willHideHandle: { remove: () => Promise<void> } | undefined;

    const apply = () => {
      const vv = window.visualViewport;
      const raw = vv?.height ?? window.innerHeight;
      const inset = Math.max(0, window.innerHeight - raw - (vv?.offsetTop ?? 0));
      if (shotKeyboard()) {
        setHeight(Math.min(raw, window.innerHeight - SHOT_KEYBOARD_PX));
        setKeyboardOpen(true);
        return;
      }
      setHeight(raw);
      if (pluginOpen !== null) {
        setKeyboardOpen(pluginOpen);
        return;
      }
      setKeyboardOpen(inset > KEYBOARD_THRESHOLD_PX);
    };

    apply();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", apply);
    vv?.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    window.addEventListener("hashchange", apply);
    window.addEventListener("sonara-shot", apply);

    void import("@capacitor/keyboard")
      .then(async ({ Keyboard }) => {
        showHandle = await Keyboard.addListener("keyboardWillShow", () => {
          pluginOpen = true;
          apply();
        });
        willHideHandle = await Keyboard.addListener("keyboardWillHide", () => {
          pluginOpen = false;
          apply();
        });
        hideHandle = await Keyboard.addListener("keyboardDidHide", () => {
          pluginOpen = false;
          apply();
        });
      })
      .catch(() => {
        /* web preview: visualViewport is enough */
      });

    return () => {
      vv?.removeEventListener("resize", apply);
      vv?.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
      window.removeEventListener("hashchange", apply);
      window.removeEventListener("sonara-shot", apply);
      void showHandle?.remove();
      void hideHandle?.remove();
      void willHideHandle?.remove();
    };
  }, []);

  return { height, keyboardOpen };
}
