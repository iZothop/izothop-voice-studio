"use client";

import type { HomographHit } from "@/lib/voice/auto-stress";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function StressReview({
  hits,
  onChoose,
}: {
  hits: HomographHit[];
  onChoose: (hit: HomographHit, form: string) => void;
}) {
  if (!hits.length) return null;
  return (
    <div className="grid gap-2 rounded-2xl bg-card p-3 shadow-border">
      <p className="text-xs font-medium text-foreground">Омографы — выберите ударение</p>
      <p className="text-2xs text-muted-foreground">
        Выбор сохранится в личный словарь и будет использоваться при автоударениях.
      </p>
      {hits.map((hit, i) => (
        <div key={`${hit.bare}-${hit.start}-${i}`} className="grid gap-1">
          <p className="text-2xs text-muted-foreground">
            «{hit.word}»
          </p>
          <div className="flex flex-wrap gap-1.5">
            {hit.forms.map((form, j) => (
              <Button
                key={form}
                size="sm"
                variant="outline"
                className={cn("h-8 text-2xs", hit.chosen === form && "border-primary")}
                onClick={() => onChoose(hit, form)}
              >
                {form}
                {hit.hints?.[j] ? <span className="ml-1 text-muted-foreground">· {hit.hints[j]}</span> : null}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
