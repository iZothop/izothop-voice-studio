"use client";

import { useState } from "react";
import { ListTree, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatTime } from "@/lib/utils";
import {
  chaptersFromMarkersAndPauses,
  type Chapter,
} from "@/lib/audio/chapters";
import type { Marker } from "@/lib/audio/types";
import type { Transcript } from "@/lib/voice/transcript";
import { useStudioStore } from "@/store/studio-store";

export function ChaptersPanel({
  chapters,
  markers,
  transcript,
  duration,
  currentTime,
  onChange,
  onSeek,
}: {
  chapters: Chapter[];
  markers: Marker[];
  transcript: Transcript | null;
  duration: number;
  currentTime: number;
  onChange: (next: Chapter[]) => void;
  onSeek: (t: number) => void;
}) {
  const pauseSec = useStudioStore((s) => s.chapterPauseSec);
  const setPauseSec = useStudioStore((s) => s.setChapterPauseSec);
  const [draft, setDraft] = useState("");

  function rebuild() {
    if (duration <= 0) {
      toast.error("Сначала откройте запись");
      return;
    }
    const next = chaptersFromMarkersAndPauses(duration, markers, transcript, pauseSec);
    onChange(next);
    toast.success(next.length ? `Собрано глав: ${next.length}` : "Нечего собирать");
  }

  function addHere() {
    if (duration <= 0) return;
    const t = Math.max(0, Math.min(duration - 0.01, currentTime));
    const title = draft.trim() || `Глава ${chapters.length + 1}`;
    const next = [...chapters, { id: `man-${Date.now()}`, title, start: t }].sort(
      (a, b) => a.start - b.start,
    );
    onChange(next);
    setDraft("");
  }

  function rename(id: string, title: string) {
    onChange(chapters.map((c) => (c.id === id ? { ...c, title: title.slice(0, 80) } : c)));
  }

  function remove(id: string) {
    onChange(chapters.filter((c) => c.id !== id));
  }

  return (
    <section className="mb-4 rounded-2xl bg-card p-4 shadow-border">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-display text-base text-foreground">Главы</p>
        <Button size="sm" variant="outline" onClick={rebuild}>
          <ListTree />
          Собрать
        </Button>
      </div>
      <p className="text-2xs text-muted-foreground">
        Главы строятся по меткам и длинным паузам. Деление «по смене темы» в тексте не используем —
        на разговорной речи это слишком ненадёжно.
      </p>
      <label className="mt-2 block text-2xs text-muted-foreground">
        Пауза для новой главы: {pauseSec.toFixed(1).replace(".", ",")} с
        <input
          type="range"
          min={0.8}
          max={5}
          step={0.1}
          value={pauseSec}
          onChange={(e) => setPauseSec(Number(e.target.value))}
          className="mt-1 w-full accent-primary"
          aria-label="Порог паузы для главы"
        />
      </label>
      {chapters.length ? (
        <ul className="mt-3 flex flex-col gap-1.5">
          {chapters.map((c, i) => (
            <li key={c.id} className="flex items-center gap-2">
              <button
                type="button"
                className="w-12 shrink-0 text-left font-mono text-2xs text-muted-foreground"
                onClick={() => onSeek(c.start)}
              >
                {formatTime(c.start)}
              </button>
              <Input
                value={c.title}
                onChange={(e) => rename(c.id, e.target.value)}
                aria-label={`Название главы ${i + 1}`}
                className="h-9"
              />
              <Button size="icon-sm" variant="ghost" aria-label="Удалить главу" onClick={() => remove(c.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-2xs text-muted-foreground">Пока глав нет — соберите по меткам или добавьте вручную.</p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Название у курсора"
          aria-label="Название новой главы"
        />
        <Button size="sm" variant="outline" onClick={addHere}>
          <Plus />
          Здесь
        </Button>
      </div>
    </section>
  );
}
