"use client";

import { useMemo, useState } from "react";
import { AudioLines } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MAX_TEXT_CHARS } from "@/lib/voice/limits";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { TTS_VOICES } from "@/lib/voice/api";
import { synthesizeLongText } from "@/lib/voice/synthesize-long";
import { concatBuffers } from "@/lib/audio/edit";
import { encodeWav } from "@/lib/audio/encode";
import { getEngine } from "@/lib/audio/engine";
import { cn } from "@/lib/utils";

type Line = { id: string; role: string; text: string };

function parseScript(text: string): Line[] {
  const lines: Line[] = [];
  for (const raw of text.split(/\n+/)) {
    const row = raw.trim();
    if (!row) continue;
    const m = /^([^:]{1,40}):\s*(.+)$/u.exec(row);
    if (m) lines.push({ id: crypto.randomUUID(), role: m[1]!.trim(), text: m[2]!.trim() });
    else lines.push({ id: crypto.randomUUID(), role: "Роль", text: row });
  }
  return lines;
}

function silence(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.round(ctx.sampleRate * Math.max(0, seconds)));
  return ctx.createBuffer(1, len, ctx.sampleRate);
}

export function DialoguePanel({
  onAudio,
}: {
  onAudio: (blob: Blob, name: string) => void;
}) {
  const [script, setScript] = useState(
    "Анна: Добрый вечер. Как вы себя чувствуете?\nИван: Гораздо лучше. Спасибо, что зашли.",
  );
  const lines = useMemo(() => parseScript(script), [script]);
  const roles = useMemo(() => {
    const names: string[] = [];
    for (const l of lines) if (!names.includes(l.role)) names.push(l.role);
    return names;
  }, [lines]);
  const [voices, setVoices] = useState<Record<string, string>>({
    Анна: "liora",
    Иван: "leo",
  });
  const [pauseMs, setPauseMs] = useState(400);
  const [language, setLanguage] = useState<"ru" | "en">("ru");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");

  function voiceFor(role: string): string {
    return voices[role] || (role === roles[1] ? "leo" : "liora");
  }

  async function run() {
    if (!lines.length) {
      toast.error("Введите реплики в формате «Имя: текст»");
      return;
    }
    setBusy(true);
    try {
      const engine = getEngine();
      await engine.ensure();
      const ctx = engine.ctx;
      if (!ctx) throw new Error("Нет аудиоконтекста");
      const parts: AudioBuffer[] = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        setProgress(`${i + 1} / ${lines.length} · ${line.role}`);
        let autoStress = true;
        let speed = 1;
        try {
          const raw = localStorage.getItem("sonara-tts-prosody");
          if (raw) {
            const saved = JSON.parse(raw) as { autoStress?: boolean; speed?: number };
            if (typeof saved.autoStress === "boolean") autoStress = saved.autoStress;
            if (typeof saved.speed === "number") speed = saved.speed;
          }
        } catch {
          /* defaults */
        }
        const res = await synthesizeLongText({
          text: line.text,
          voiceId: voiceFor(line.role),
          language,
          speed,
          autoStress,
        });
        if (!res.ok) {
          toast.error(`${line.role}: ${res.error}`);
          return;
        }
        const buf = await engine.decodeBlob(res.blob);
        parts.push(buf);
        if (i < lines.length - 1 && pauseMs > 0) {
          parts.push(silence(ctx, pauseMs / 1000));
        }
      }
      let mixed = parts[0]!;
      for (let i = 1; i < parts.length; i++) mixed = concatBuffers(mixed, parts[i]!);
      const wav = encodeWav(mixed);
      onAudio(wav, "Диалог");
      toast.success("Диалог сохранён в файлы");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Сбой синтеза диалога");
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-border">
      <p className="font-display text-base text-foreground">Синтез по ролям</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Каждая строка — «Имя: реплика». Голос назначается роли, паузы склеивают сцену в одну запись.
      </p>
      <Textarea
        className="mt-3 min-h-32"
        value={script}
        onChange={(e) => setScript(e.target.value.slice(0, MAX_TEXT_CHARS))}
        aria-label="Текст диалога"
      />
      <div className="mt-3 grid gap-2">
        {roles.map((role) => (
          <div key={role} className="flex items-center gap-2">
            <p className="w-24 shrink-0 truncate text-sm text-foreground">{role}</p>
            <select
              className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-elevated px-2 text-2xs text-foreground"
              value={voiceFor(role)}
              onChange={(e) => setVoices((v) => ({ ...v, [role]: e.target.value }))}
              aria-label={`Голос для ${role}`}
            >
              {TTS_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.hint}
                </option>
              ))}
            </select>
          </div>
        ))}
        {!roles.length ? (
          <p className="text-2xs text-muted-foreground">Добавьте хотя бы одну реплику</p>
        ) : null}
      </div>
      <div className="mt-3">
        <Label>Пауза между репликами: {(pauseMs / 1000).toFixed(2).replace(".", ",")} с</Label>
        <Slider
          className="mt-2"
          min={0}
          max={2000}
          step={50}
          value={[pauseMs]}
          onValueChange={(v) => setPauseMs(v[0] ?? 400)}
        />
      </div>
      <div className="mt-3 flex gap-2">
        {(["ru", "en"] as const).map((lang) => (
          <button
            key={lang}
            type="button"
            onClick={() => setLanguage(lang)}
            className={cn(
              "rounded-full px-2.5 py-1 text-xs",
              language === lang ? "bg-primary text-primary-foreground" : "bg-elevated text-muted-foreground",
            )}
          >
            {lang.toUpperCase()}
          </button>
        ))}
      </div>
      <Button className="mt-3 w-full" onClick={() => void run()} disabled={busy}>
        <AudioLines />
        {busy ? progress || "Синтез…" : "Собрать диалог"}
      </Button>
    </section>
  );
}
