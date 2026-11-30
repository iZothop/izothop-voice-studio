"use client";

import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type PromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type PhoneFamily = "huawei" | "ios" | "other";

function isStandalone() {
  if (typeof window === "undefined") return false;
  try {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      nav.standalone === true
    );
  } catch {
    return false;
  }
}

function detectFamily(): PhoneFamily {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (
    /HuaweiBrowser|HarmonyOS|OpenHarmony|PetalBrowser|\bHBPC\b|HUAWEI/i.test(ua)
  ) {
    return "huawei";
  }
  return "other";
}

function Step({ n, title, body }: { n: number; title: string; body: string }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-elevated text-2xs font-medium text-foreground shadow-border">
        {n}
      </span>
      <div className="min-w-0">
        <p className="text-sm leading-snug text-foreground">{title}</p>
        <p className="mt-0.5 text-2xs leading-relaxed text-muted-foreground">
          {body}
        </p>
      </div>
    </li>
  );
}

export function InstallButton() {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [deferred, setDeferred] = useState<PromptEvent | null>(null);
  const [family, setFamily] = useState<PhoneFamily>("other");

  useEffect(() => {
    let cancelled = false;
    void import("@capacitor/core")
      .then(({ Capacitor }) => {
        if (!cancelled && Capacitor.isNativePlatform()) setHidden(true);
      })
      .catch(() => {
        /* web build without Capacitor */
      });
    setFamily(detectFamily());
    if (isStandalone()) {
      setHidden(true);
      return;
    }

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as PromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);

    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (hidden) return null;

  async function addToHome() {
    if (deferred) {
      try {
        await deferred.prompt();
        const { outcome } = await deferred.userChoice;
        if (outcome === "accepted") {
          setDeferred(null);
          setOpen(false);
        }
        return;
      } catch {
        /* fall through to the sheet */
      }
    }
    setOpen(true);
  }

  const huaweiFirst = family !== "ios";

  return (
    <>
      <Button
        size="icon-sm"
        variant="secondary"
        aria-label="На экран Домой"
        onClick={() => void addToHome()}
      >
        <Smartphone />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-3">
          <DialogHeader>
            <DialogTitle>На рабочий стол</DialogTitle>
            <DialogDescription>
              {huaweiFirst
                ? "Chrome не нужен. На Pura 80 ярлык ставит браузер Huawei."
                : "Иконка iZothop Voice на экране Домой — студия открывается как приложение."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3 rounded-xl bg-elevated p-3 shadow-border">
            <img
              src="/icon-192.png"
              alt=""
              width={56}
              height={56}
              className="size-14 rounded-xl"
            />
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">iZothop Voice Studio</p>
              <p className="text-2xs uppercase tracking-logo text-muted-foreground">
                Студия голоса
              </p>
            </div>
          </div>
          {deferred ? (
            <Button
              onClick={() => {
                void addToHome();
              }}
            >
              Добавить на экран
            </Button>
          ) : (
            <ol className="grid gap-2.5">
              {huaweiFirst ? (
                <>
                  <Step
                    n={1}
                    title="Браузер Huawei"
                    body="Откройте iZothop Voice Studio в нём — не из чата. Браузер уже стоит на Pura 80."
                  />
                  <Step
                    n={2}
                    title="Меню ∷ или ⋮"
                    body="HarmonyOS 5: ∷ справа внизу. Старше: ⋮. Дальше «Добавить к рабочему столу» или «Добавить на главный экран»."
                  />
                  <Step
                    n={3}
                    title="Подтвердите √"
                    body="Иконка iZothop Voice появится на рабочем столе и откроет студию без адресной строки."
                  />
                  <li className="rounded-xl bg-elevated px-3 py-2 text-2xs leading-relaxed text-muted-foreground shadow-border">
                    <span className="text-foreground">Нет пункта в меню?</span>{" "}
                    AppGallery → Яндекс Браузер → «Установить».
                  </li>
                </>
              ) : (
                <Step
                  n={1}
                  title="iPhone"
                  body="Поделиться → «На экран „Домой“»."
                />
              )}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
