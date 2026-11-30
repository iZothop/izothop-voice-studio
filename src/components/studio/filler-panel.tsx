"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Play, Scissors } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  findFillers,
  formatSec,
  type FillerHit,
} from "@/lib/audio/fillers";
import type { Transcript } from "@/lib/voice/transcript";
import { useStudioStore } from "@/store/studio-store";

export function FillerPanel({
  transcript,
  onPreview,
  onCut,
}: {
  transcript: Transcript | null;
  onPreview: (start: number, end: number) => void;
  onCut: (hits: FillerHit[]) => void;
}) {
  const threshold = useStudioStore((s) => s.fillerPauseThreshold);
  const setThreshold = useStudioStore((s) => s.setFillerPauseThreshold);
  const hits = useMemo(() => findFillers(transcript, threshold), [transcript, threshold]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const h of hits) next[h.id] = true;
    setChecked(next);
  }, [hits]);

  if (!transcript?.words.length) return null;

  const selected = hits.filter((h) => checked[h.id]);
  const fillers = hits.filter((h) => h.kind === "filler").length;
  const pauses = hits.filter((h) => h.kind === "pause").length;

  function toggle(id: string, on: boolean) {
    setChecked((prev) => ({ ...prev, [id]: on }));
  }

  function cut(all: boolean) {
    const list = all ? hits : selected;
    if (!list.length) {
      toast.error("Нечего вырезать");
      return;
    }
    onCut(list);
  }

  return (
    <section className="mb-4 rounded-2xl bg-card p-4 shadow-border">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="font-display text-base text-foreground">Паразиты и паузы</p>
          <p className="text-2xs text-muted-foreground">
            {hits.length
              ? `${fillers} слов-паразитов · ${pauses} длинных пауз`
              : "В этой расшифровке паразитов и длинных пауз нет"}
          </p>
        </div>
      </div>
      <label className="mt-2 block text-2xs text-muted-foreground">
        Порог паузы: {formatSec(threshold)}
        <input
          type="range"
          min={0.3}
          max={2}
          step={0.1}
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          className="mt-1 w-full accent-primary"
          aria-label="Порог длинной паузы"
        />
      </label>
      {hits.length ? (
        <ul className="mt-3 flex max-h-56 flex-col gap-1 overflow-y-auto">
          {hits.map((hit) => {
            const on = checked[hit.id] !== false;
            return (
              <li
                key={hit.id}
                className={cn(
                  "flex items-center gap-2 rounded-xl px-2 py-1.5",
                  on ? "bg-elevated" : "bg-transparent",
                )}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`Выбрать ${hit.text}`}
                  onClick={() => toggle(hit.id, !on)}
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-md border",
                    on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-transparent",
                  )}
                >
                  <Check className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => onPreview(hit.start, hit.end)}
                >
                  <span className="block truncate text-sm text-foreground">
                    {hit.kind === "filler" ? `«${hit.text}»` : hit.text}
                  </span>
                  <span className="font-mono text-2xs text-muted-foreground">
                    {hit.start.toFixed(1).replace(".", ",")}–{hit.end.toFixed(1).replace(".", ",")} с
                    {hit.kind === "pause" ? " · укоротить до 0,3 с" : " · вырезать"}
                  </span>
                </button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Прослушать"
                  onClick={() => onPreview(hit.start, hit.end)}
                >
                  <Play className="ml-0.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {hits.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => cut(true)}>
            <Scissors />
            Вырезать всё
          </Button>
          <Button size="sm" variant="outline" onClick={() => cut(false)} disabled={!selected.length}>
            Вырезать выбранные ({selected.length})
          </Button>
        </div>
      ) : null}
      <p className="mt-2 text-2xs text-muted-foreground">
        Паузы не удаляются целиком: оставляем около 0,3 с и делаем короткий кроссфейд. Отмена — в монтаже.
      </p>
    </section>
  );
}
