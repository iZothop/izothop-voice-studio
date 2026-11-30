"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, Shield, Trash2, Unplug, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n, type LocalePreference } from "@/lib/i18n";
import {
  deleteConnection,
  describeConnection,
  hasPresetConnection,
  saveConnection,
  testConnection,
  type SavedConnection,
} from "@/lib/voice/connection";

export function SettingsPanel({
  open,
  initialTab = "connection",
  onClose,
}: {
  open: boolean;
  initialTab?: "connection" | "language";
  onClose: () => void;
}) {
  const { t, preference, setPreference, locale } = useI18n();
  const [tab, setTab] = useState<"connection" | "language">(initialTab);
  const [mode, setMode] = useState<"proxy" | "direct">("proxy");
  const [proxyUrl, setProxyUrl] = useState("");
  const [proxyToken, setProxyToken] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "delete" | null>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    void (async () => {
      const info = await describeConnection();
      if (info.mode === "direct") setMode("direct");
      else setMode("proxy");
      if (info.mode === "none") setStatus(t("connection.empty"));
      else if (info.mode === "direct") setStatus(t("connection.usingDirect"));
      else if (info.source === "preset") setStatus(t("connection.usingPreset"));
      else setStatus(t("connection.usingSaved"));
    })();
  }, [open, t, locale]);

  if (!open) return null;

  function currentPayload(): SavedConnection | null {
    if (mode === "direct") {
      if (!apiKey.trim()) return null;
      return { mode: "direct", apiKey: apiKey.trim() };
    }
    if (!proxyUrl.trim() || !proxyToken.trim()) return null;
    return { mode: "proxy", proxyUrl, proxyToken };
  }

  async function onSave() {
    const payload = currentPayload();
    if (!payload) {
      toast.error(t("connection.failMissing"));
      return;
    }
    setBusy("save");
    try {
      await saveConnection(payload);
      toast.success(t("connection.saved"));
      setProxyToken("");
      setApiKey("");
      const info = await describeConnection();
      setStatus(info.mode === "direct" ? t("connection.usingDirect") : t("connection.usingSaved"));
    } catch {
      toast.error(t("connection.fail"));
    } finally {
      setBusy(null);
    }
  }

  async function onTest() {
    const payload = currentPayload();
    if (!payload) {
      toast.error(t("connection.failMissing"));
      return;
    }
    setBusy("test");
    try {
      const res = await testConnection(payload);
      if (res.ok) toast.success(res.detail === "direct" ? t("connection.okDirect") : t("connection.okProxy"));
      else if (res.error === "unauthorized") toast.error(t("connection.failAuth"));
      else if (res.error === "missing") toast.error(t("connection.failMissing"));
      else toast.error(t("connection.fail"));
    } finally {
      setBusy(null);
    }
  }

  async function onDelete() {
    setBusy("delete");
    try {
      await deleteConnection();
      setProxyUrl("");
      setProxyToken("");
      setApiKey("");
      toast.success(t("connection.deleted"));
      setStatus(hasPresetConnection() ? t("connection.usingPreset") : t("connection.empty"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/50 p-0 sm:place-items-center sm:p-4">
      <section className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-card shadow-border sm:rounded-3xl">
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <p className="font-display text-lg text-foreground">{t("settings.title")}</p>
          <Button size="icon-sm" variant="ghost" aria-label={t("settings.close")} onClick={onClose}>
            <X />
          </Button>
        </header>
        <div className="flex gap-1 px-5 pt-3">
          <Button size="sm" variant={tab === "connection" ? "default" : "outline"} onClick={() => setTab("connection")}>
            <Unplug />
            {t("settings.connection")}
          </Button>
          <Button size="sm" variant={tab === "language" ? "default" : "outline"} onClick={() => setTab("language")}>
            {t("settings.language")}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === "language" ? (
            <div className="grid gap-2">
              {(["system", "ru", "en"] as LocalePreference[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPreference(id)}
                  className="flex items-center justify-between rounded-xl bg-elevated px-3 py-2 text-left text-sm text-foreground"
                >
                  <span>
                    {id === "system" ? t("settings.languageSystem") : id === "ru" ? t("settings.languageRu") : t("settings.languageEn")}
                  </span>
                  {preference === id ? <Check className="size-4 text-[#7d9b86]" /> : null}
                </button>
              ))}
            </div>
          ) : (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">{t("connection.lead")}</p>
              <p className="text-2xs text-muted-foreground">{status}</p>
              <fieldset className="grid gap-2">
                <legend className="text-2xs text-muted-foreground">{t("connection.mode")}</legend>
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name="xai-mode" checked={mode === "proxy"} onChange={() => setMode("proxy")} />
                  {t("connection.modeProxy")}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name="xai-mode" checked={mode === "direct"} onChange={() => setMode("direct")} />
                  {t("connection.modeDirect")}
                </label>
              </fieldset>
              {mode === "proxy" ? (
                <>
                  <label className="grid gap-1 text-2xs text-muted-foreground">
                    {t("connection.proxyUrl")}
                    <Input
                      value={proxyUrl}
                      onChange={(e) => setProxyUrl(e.target.value)}
                      placeholder={t("connection.placeholderUrl")}
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                    />
                  </label>
                  <label className="grid gap-1 text-2xs text-muted-foreground">
                    {t("connection.proxyToken")}
                    <Input
                      type="password"
                      value={proxyToken}
                      onChange={(e) => setProxyToken(e.target.value)}
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                    />
                  </label>
                </>
              ) : (
                <label className="grid gap-1 text-2xs text-muted-foreground">
                  {t("connection.apiKey")}
                  <Input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                  />
                </label>
              )}
              <p className="flex items-start gap-2 text-2xs text-muted-foreground">
                <Shield className="mt-0.5 size-3.5 shrink-0" />
                {t("connection.secureNote")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy !== null} onClick={() => void onSave()}>
                  {busy === "save" ? <LoaderCircle className="animate-spin" /> : null}
                  {busy === "save" ? t("connection.saving") : t("connection.save")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void onTest()}>
                  {busy === "test" ? <LoaderCircle className="animate-spin" /> : null}
                  {busy === "test" ? t("connection.testing") : t("connection.test")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void onDelete()}>
                  <Trash2 />
                  {t("connection.delete")}
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export function NeedsConnectionBanner({ error }: { error?: string | null }) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <div className="mb-3 rounded-2xl bg-elevated p-3">
      <p className="font-medium text-foreground">{t("connection.needTitle")}</p>
      <p className="mt-1 text-sm text-muted-foreground">{t("connection.needBody")}</p>
      <Button
        size="sm"
        className="mt-2"
        onClick={() => {
          const ev = new CustomEvent("sonara:open-settings", { detail: "connection" });
          window.dispatchEvent(ev);
        }}
      >
        {t("connection.needOpen")}
      </Button>
    </div>
  );
}
