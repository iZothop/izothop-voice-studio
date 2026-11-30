"use client";

import { useState } from "react";
import { toast } from "sonner";
import { FileText, Languages, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { summarizeTranscript, translateSpeechText } from "@/lib/voice/api";
import { parseBriefPayload, chaptersFromBrief, type BriefResult } from "@/lib/voice/brief";
import { synthesizeLongText } from "@/lib/voice/synthesize-long";
import type { Transcript } from "@/lib/voice/transcript";
import type { Chapter } from "@/lib/audio/chapters";
import { useStudioStore } from "@/store/studio-store";

const LANGS = [
  { id: "en", label: "EN" },
  { id: "ru", label: "RU" },
  { id: "de", label: "DE" },
  { id: "fr", label: "FR" },
  { id: "es", label: "ES" },
  { id: "uk", label: "UK" },
  { id: "zh", label: "ZH" },
];

export function BriefPanel({
  transcript,
  duration,
  onApplyChapters,
  onAudio,
}: {
  transcript?: Transcript | null;
  duration: number;
  onApplyChapters?: (chapters: Chapter[]) => void;
  onAudio?: (blob: Blob, name: string) => void;
}) {
  const voiceId = useStudioStore((s) => s.ttsVoiceId);
  const [busy, setBusy] = useState<"brief" | "tr" | "dub" | null>(null);
  const [brief, setBrief] = useState<BriefResult | null>(null);
  const [target, setTarget] = useState("en");
  const [translation, setTranslation] = useState("");

  const text = transcript?.text?.trim() ?? "";

  async function runBrief() {
    if (!text) {
      toast.error("Нет расшифровки для конспекта");
      return;
    }
    setBusy("brief");
    try {
      const res = await summarizeTranscript({ data: { text } });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const parsed = parseBriefPayload(res);
      if (!parsed) {
        toast.error("Пустой конспект");
        return;
      }
      setBrief(parsed);
      if (parsed.chapters.length && onApplyChapters && transcript) {
        const chapters = chaptersFromBrief(parsed, transcript, duration);
        if (chapters.length) onApplyChapters(chapters);
      }
      toast.success("Конспект готов");
    } finally {
      setBusy(null);
    }
  }

  async function runTranslate() {
    if (!text) {
      toast.error("Нет расшифровки для перевода");
      return;
    }
    setBusy("tr");
    try {
      const res = await translateSpeechText({ data: { text, target } });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setTranslation(res.text);
      toast.success("Перевод готов");
    } finally {
      setBusy(null);
    }
  }

  async function runDub() {
    if (!translation.trim()) {
      toast.error("Сначала переведите расшифровку");
      return;
    }
    setBusy("dub");
    try {
      const res = await synthesizeLongText({
        text: translation,
        voiceId,
        language: target === "ru" ? "ru" : "en",
        autoStress: target === "ru",
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      onAudio?.(res.blob, `Дубляж · ${target.toUpperCase()}`);
      toast.success("Дубляж сохранён в файлы");
    } finally {
      setBusy(null);
    }
  }

  if (!text) return null;

  return (
    <section className="mt-4 grid gap-3 rounded-2xl bg-card p-4 shadow-border">
      <p className="font-display text-base text-foreground">Конспект и перевод</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void runBrief()}>
          <FileText />
          {busy === "brief" ? "Конспект…" : "Конспект"}
        </Button>
        <div className="flex flex-wrap items-center gap-1">
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setTarget(l.id)}
              className={`rounded-full px-2 py-1 text-2xs ${
                target === l.id ? "bg-primary text-primary-foreground" : "bg-elevated text-muted-foreground"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void runTranslate()}>
          <Languages />
          {busy === "tr" ? "Перевод…" : "Перевести"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy !== null || !translation} onClick={() => void runDub()}>
          <Volume2 />
          {busy === "dub" ? "Дубляж…" : "Озвучить перевод"}
        </Button>
      </div>
      {brief ? (
        <div className="grid gap-2 text-sm text-foreground">
          {brief.summary ? <p className="whitespace-pre-wrap">{brief.summary}</p> : null}
          {brief.tasks.length ? (
            <ul className="list-disc pl-5 text-sm">
              {brief.tasks.map((t, i) => (
                <li key={`${i}-${t.slice(0, 24)}`}>{t}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {translation ? (
        <p className="whitespace-pre-wrap text-sm text-foreground">{translation}</p>
      ) : null}
    </section>
  );
}
