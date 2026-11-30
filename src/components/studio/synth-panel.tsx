"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NeedsConnectionBanner } from "./settings-panel";
import { isNeedsConnection } from "@/lib/voice/connection";
import { openSettings } from "@/lib/voice/settings-events";
import { AudioLines, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { TTS_VOICES, markStressWithModel } from "@/lib/voice/api";
import { MAX_TEXT_CHARS } from "@/lib/voice/limits";
import { synthesizeLongText } from "@/lib/voice/synthesize-long";
import { ProofPanel } from "./proof-panel";
import { useStudioStore } from "@/store/studio-store";
import { VoiceClone } from "./voice-clone";
import { DialoguePanel } from "./dialogue-panel";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { TTS_SPEED_MIN, TTS_SPEED_MAX, applyStressMarkup } from "@/lib/voice/tts-markup";
import {
  acceptStressMarkup,
  applyAutoStress,
  findHomographs,
  replaceHomograph,
  savePersonalStress,
  type HomographHit,
} from "@/lib/voice/auto-stress";
import { StressReview } from "./stress-review";

export function SynthPanel({
  onAudio,
  onVoiceSample,
  keyboardOpen = false,
}: {
  onAudio: (blob: Blob, name: string) => void;
  onVoiceSample?: (blob: Blob, name: string) => void;
  keyboardOpen?: boolean;
}) {
  const [text, setText] = useState(
    "Голос — это инструмент. iZothop Voice Studio собирает его в студии: запись, синтез и тонкая обработка.",
  );
  const voiceId = useStudioStore((s) => s.ttsVoiceId);
  const setVoiceId = useStudioStore((s) => s.setTtsVoiceId);
  const clones = useStudioStore((s) => s.clones);
  const mine = clones.find((c) => c.id === voiceId) ?? null;
  const [language, setLanguage] = useState<"ru" | "en">("ru");
  const [busy, setBusy] = useState(false);
  const [needConnection, setNeedConnection] = useState(false);
  const [progress, setProgress] = useState("");
  const [toneHz, setToneHz] = useState(220);
  const [speed, setSpeed] = useState(1);
  const [pauseSec, setPauseSec] = useState(0.6);
  const [poetry, setPoetry] = useState(false);
  const [prosodyReady, setProsodyReady] = useState(false);
  const [autoStress, setAutoStress] = useState(true);
  const [hits, setHits] = useState<HomographHit[]>([]);
  const [marking, setMarking] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("sonara-tts-prosody");
      if (raw) {
        const saved = JSON.parse(raw) as { speed?: number; pauseSec?: number; poetry?: boolean; autoStress?: boolean };
        if (typeof saved.speed === "number") setSpeed(saved.speed);
        if (typeof saved.pauseSec === "number") setPauseSec(saved.pauseSec);
        if (typeof saved.poetry === "boolean") setPoetry(saved.poetry);
        if (typeof saved.autoStress === "boolean") setAutoStress(saved.autoStress);
      }
    } catch {
      /* ignore */
    }
    setProsodyReady(true);
  }, []);

  useEffect(() => {
    if (!prosodyReady) return;
    try {
      localStorage.setItem("sonara-tts-prosody", JSON.stringify({ speed, pauseSec, poetry, autoStress }));
    } catch {
      /* ignore */
    }
  }, [prosodyReady, speed, pauseSec, poetry, autoStress]);


  async function markStresses() {
    const source = text;
    if (!source.trim()) {
      toast.error("Введите текст");
      return;
    }
    setMarking(true);
    try {
      const local = applyAutoStress(source);
      let next = local.text;
      const model = await markStressWithModel({ data: { text: next } });
      if (model.ok) {
        const accepted = acceptStressMarkup(next, model.text);
        if (accepted) next = accepted;
        else toast.message("Контекстные ударения не прошли проверку, оставлен словарь");
      } else if (model.error) {
        toast.message(model.error);
      }
      setText(next);
      setHits(findHomographs(next));
      if (next !== source || local.hits.length) toast.success("Ударения расставлены");
    } finally {
      setMarking(false);
    }
  }

  function chooseHomograph(hit: HomographHit, form: string) {
    const next = replaceHomograph(text, hit, form);
    savePersonalStress(hit.bare, form);
    setText(next);
    setHits(findHomographs(next));
  }

  const outgoing = applyStressMarkup((autoStress ? applyAutoStress(text).text : text).replace(/\r\n/g, "\n"));

  async function runTts() {
    const trimmed = text.trim();
    if (!trimmed) {
      toast.error("Введите текст");
      return;
    }
    setBusy(true);
    setProgress("Синтез…");
    try {
      const res = await synthesizeLongText({
        text: trimmed,
        voiceId,
        language,
        speed,
        poetry,
        pauseSec,
        autoStress,
        onProgress: (p) => setProgress(p.label),
      });
      setNeedConnection(false);
      if (!res.ok) {
        if (isNeedsConnection(res.error)) {
          setNeedConnection(true);
          openSettings("connection");
        } else toast.error(res.error);

        return;
      }
      const voice = mine?.name ?? TTS_VOICES.find((v) => v.id === voiceId)?.name ?? voiceId;
      onAudio(res.blob, `Синтез · ${voice}`);
      toast.success("Голос сохранён в файлы");
    } catch (e) {
      const message = e instanceof Error && e.message.trim() ? e.message : "Сбой синтеза";
      toast.error(message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  function previewBrowser() {
    if (!("speechSynthesis" in window)) {
      toast.error("Синтез браузера недоступен");
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = language === "ru" ? "ru-RU" : "en-US";
    window.speechSynthesis.speak(u);
  }

  async function generateTone() {
    const sr = 44100;
    const duration = 3;
    const ctx = new OfflineAudioContext(1, sr * duration, sr);
    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = toneHz;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1800;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, 0);
    gain.gain.linearRampToValueAtTime(0.2, 0.08);
    gain.gain.setValueAtTime(0.2, duration - 0.2);
    gain.gain.linearRampToValueAtTime(0, duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(duration);
    const buffer = await ctx.startRendering();
    const { encodeWav } = await import("@/lib/audio/encode");
    const blob = encodeWav(buffer);
    onAudio(blob, `Тон ${Math.round(toneHz)} Гц`);
    toast.success("Тестовый тон добавлен");
  }

  return (
    <div className={cn("flex flex-col pb-4", keyboardOpen ? "gap-3" : "gap-5")}>
      {needConnection ? <NeedsConnectionBanner /> : null}
      {keyboardOpen ? (
        <p className="font-display text-base text-foreground">Синтез</p>
      ) : (
        <div>
          <p className="font-display text-lg text-foreground">Синтез</p>
          <p className="text-sm text-muted-foreground">
            Текст своим голосом или голосом студии — затем эквалайзер и экспорт
          </p>
        </div>
      )}

      {keyboardOpen ? null : (
        <VoiceClone
          language={language}
          onSampleReady={onVoiceSample ? (p) => onVoiceSample(p.blob, p.name) : undefined}
        />
      )}

      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, MAX_TEXT_CHARS))}
        maxLength={MAX_TEXT_CHARS}
        aria-label="Текст для синтеза"
        className={keyboardOpen ? "min-h-24" : undefined}
      />
      {outgoing !== text ? (
        <p className="text-2xs text-muted-foreground">
          В синтез уйдёт: {outgoing}
        </p>
      ) : null}
      <StressReview hits={hits} onChoose={chooseHomograph} />

      <div className="grid gap-3 rounded-2xl bg-card p-4 shadow-border">
        <label className="grid gap-1">
          <span className="flex justify-between text-2xs text-muted-foreground">
            Темп
            <span className="font-mono tabular-nums">{speed.toFixed(2)}×</span>
          </span>
          <Slider
            min={TTS_SPEED_MIN}
            max={TTS_SPEED_MAX}
            step={0.05}
            value={[speed]}
            onValueChange={(v) => setSpeed(v[0] ?? 1)}
            aria-label="Темп речи"
          />
        </label>
        <label className="grid gap-1">
          <span className="flex justify-between text-2xs text-muted-foreground">
            Пауза
            <span className="font-mono tabular-nums">{pauseSec.toFixed(1)} с</span>
          </span>
          <Slider
            min={0.2}
            max={2}
            step={0.1}
            value={[pauseSec]}
            onValueChange={(v) => setPauseSec(v[0] ?? 0.6)}
            aria-label="Длина паузы"
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm text-foreground">
          <span>Стихи — удлинённые паузы между строками и строфами</span>
          <Switch checked={poetry} onCheckedChange={setPoetry} aria-label="Режим стихов" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm text-foreground">
          <span>Автоударения — словарь и личные правки, ручной «+» и заглавная важнее</span>
          <Switch checked={autoStress} onCheckedChange={setAutoStress} aria-label="Автоударения" />
        </label>
        <Button type="button" variant="outline" disabled={busy || marking} onClick={() => void markStresses()}>
          {marking ? "Расстановка…" : "Расставить ударения"}
        </Button>
        <p className="text-2xs text-muted-foreground">
          Ударение на слоге: «вид+енье», «видЕнье» или «виде́нье». В запрос уходит заглавная ударная гласная со знаком ударения (видЕ́нье). Многоточие, пустая строка и разрыв строфы становятся паузой выбранной длины. Теги xAI вроде [pause] тоже принимаются.
        </p>
      </div>
      <ProofPanel text={text} onApplyText={setText} disabled={busy} />
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{text.trim().length} / {MAX_TEXT_CHARS}</span>
        <div className="flex gap-2">
          {(["ru", "en"] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setLanguage(lang)}
              className={cn(
                "rounded-full px-2.5 py-1",
                language === lang
                  ? "bg-primary text-primary-foreground"
                  : "bg-elevated text-muted-foreground",
              )}
            >
              {lang.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground">
          Голоса студии
        </p>
        <div className="grid grid-cols-2 gap-2">
        {TTS_VOICES.map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => setVoiceId(v.id)}
            className={cn(
              "rounded-xl border px-3 py-2.5 text-left transition-colors duration-150",
              voiceId === v.id
                ? "border-primary bg-elevated"
                : "border-border bg-card hover:bg-elevated",
            )}
          >
            <p className="text-sm font-medium text-foreground">{v.name}</p>
            <p className="text-2xs text-muted-foreground">{v.hint}</p>
          </button>
        ))}
        </div>
      </div>

      <div
        className={cn(
          "grid gap-2",
          keyboardOpen && "sticky bottom-0 z-10 -mx-1 bg-background px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]",
        )}
      >
        {mine && !keyboardOpen ? (
          <p className="text-2xs text-muted-foreground">
            Читает «{mine.name}». Паузы и ударения задаются разметкой выше.
          </p>
        ) : null}
        <Button onClick={() => void runTts()} disabled={busy}>
          <AudioLines />
          {busy ? progress || "Синтез…" : mine ? "Синтезировать моим голосом" : "Синтезировать"}
        </Button>
        {keyboardOpen ? null : (
          <Button variant="outline" onClick={previewBrowser}>
            <Volume2 />
            Прослушать в браузере
          </Button>
        )}
      </div>

      {keyboardOpen ? null : (
      <div className="rounded-2xl bg-card p-4 shadow-border">
        <Label>Тестовый тон для эквалайзера</Label>
        <div className="mt-3 flex items-center gap-3">
          <Slider
            min={80}
            max={880}
            step={1}
            value={[toneHz]}
            onValueChange={(v) => setToneHz(v[0] ?? 220)}
          />
          <span className="w-16 font-mono text-xs tabular-nums text-muted-foreground">
            {toneHz} Гц
          </span>
        </div>
        <Button
          variant="secondary"
          className="mt-3 w-full"
          onClick={() => void generateTone()}
        >
          Добавить тон
        </Button>
      </div>
      )}
      {keyboardOpen ? null : <DialoguePanel onAudio={onAudio} />}
    </div>
  );
}
