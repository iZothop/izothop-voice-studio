"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { IMPORT_ACCEPT } from "@/lib/audio/types";
import { getEngine } from "@/lib/audio/engine";
import { getMusicBed, setMusicBed, subscribeMusicBed } from "@/lib/audio/music-bed";
import { formatTime } from "@/lib/utils";
import { useStudioStore } from "@/store/studio-store";

function Row({
  label,
  value,
  unit,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span className="font-mono">
          {value.toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0)}
          {unit}
        </span>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(v) => onChange(v[0] ?? value)}
      />
    </div>
  );
}

export function MusicBedPanel() {
  const duck = useStudioStore((s) => s.duck);
  const setDuck = useStudioStore((s) => s.setDuck);
  const mixOnRecord = useStudioStore((s) => s.mixOnRecord);
  const setMixOnRecord = useStudioStore((s) => s.setMixOnRecord);
  const fileRef = useRef<HTMLInputElement>(null);
  const [bed, setBed] = useState(getMusicBed());

  useEffect(() => subscribeMusicBed(() => setBed(getMusicBed())), []);

  async function importBed(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    try {
      const engine = getEngine();
      await engine.ensure();
      const buffer = await engine.decodeBlob(file);
      setMusicBed({ name: file.name.replace(/\.[^.]+$/, ""), buffer });
      toast.success("Подложка загружена");
    } catch {
      toast.error("Не удалось открыть музыку");
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-border">
      <p className="mb-3 text-sm font-medium text-foreground">Музыкальная подложка</p>
      <p className="mb-3 text-2xs text-muted-foreground">
        Записывайте в наушниках, чтобы музыка не попала в микрофон. При сведении голос
        автоматически приглушает подложку.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept={IMPORT_ACCEPT}
        className="hidden"
        onChange={(e) => void importBed(e.target.files)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
          Выбрать музыку
        </Button>
        {bed ? (
          <Button size="sm" variant="ghost" onClick={() => setMusicBed(null)}>
            Убрать
          </Button>
        ) : null}
      </div>
      {bed ? (
        <p className="mt-2 truncate font-mono text-2xs text-muted-foreground">
          {bed.name} · {formatTime(bed.buffer.duration)}
        </p>
      ) : (
        <p className="mt-2 text-2xs text-muted-foreground">Музыка ещё не выбрана</p>
      )}
      <div className="mt-4 grid gap-3">
        <Row
          label="Глубина приглушения"
          value={duck.depthDb}
          unit=" дБ"
          min={0}
          max={24}
          step={1}
          onChange={(depthDb) => setDuck({ depthDb })}
        />
        <Row
          label="Атака"
          value={duck.attack}
          unit=" с"
          min={0.01}
          max={0.4}
          step={0.01}
          onChange={(attack) => setDuck({ attack })}
        />
        <Row
          label="Восстановление"
          value={duck.release}
          unit=" с"
          min={0.05}
          max={1.2}
          step={0.01}
          onChange={(release) => setDuck({ release })}
        />
        <Row
          label="Уровень музыки"
          value={duck.musicGain}
          unit=""
          min={0}
          max={1}
          step={0.01}
          onChange={(musicGain) => setDuck({ musicGain })}
        />
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="mix-bed" className="text-xs">
            Сводить с записью
          </Label>
          <Switch
            id="mix-bed"
            checked={mixOnRecord}
            onCheckedChange={setMixOnRecord}
            disabled={!bed}
          />
        </div>
      </div>
    </section>
  );
}
