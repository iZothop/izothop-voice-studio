"use client";

import { useRef } from "react";
import { useThumbDrag } from "@/components/ui/use-thumb-drag";
import { EQ_BANDS, type EqState } from "@/lib/audio/types";
import { EQ_PRESETS } from "@/lib/audio/presets";
import { Slider, TickMarks } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Spectrum } from "./visualizer";
import { ProfileBar } from "./profile-bar";
import { cn } from "@/lib/utils";
import { RotateCcw } from "lucide-react";
import { defaultEq } from "@/lib/audio/types";
import { LOUDNESS_TARGETS } from "@/lib/audio/lufs";
import { Input } from "@/components/ui/input";

function Fader({
  value,
  min,
  max,
  onChange,
  label,
  format,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  label: string;
  format?: (v: number) => string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const bind = useThumbDrag({
    axis: "y",
    min,
    max,
    value,
    step: 0.5,
    onChange,
    trackRef,
  });
  const t = (value - min) / (max - min);
  return (
    <div className="flex w-9 flex-col items-center gap-2">
      <div
        ref={trackRef}
        className="relative h-40 w-full"
        role="presentation"
      >
        <TickMarks min={min} max={max} step={0.5} orientation="vertical" />
        <div className="pointer-events-none absolute left-1/2 top-0 z-[1] h-full w-1.5 -translate-x-1/2 rounded-full bg-elevated" />
        <div
          className="pointer-events-none absolute bottom-0 left-1/2 z-[1] w-1.5 -translate-x-1/2 rounded-full bg-primary"
          style={{ height: `${Math.max(0, t) * 100}%` }}
        />
        <button
          type="button"
          {...bind}
          className="absolute left-1/2 z-10 flex size-8 -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab items-center justify-center rounded-full active:cursor-grabbing"
          style={{ top: `${(1 - t) * 100}%` }}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-label={label}
          role="slider"
          onDoubleClick={() => onChange(0)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp") onChange(Math.min(max, value + 0.5));
            if (e.key === "ArrowDown") onChange(Math.max(min, value - 0.5));
          }}
        >
          <span className="block size-3.5 rounded-full bg-foreground shadow-border" />
        </button>
      </div>
      <span className="font-mono text-2xs tabular-nums text-muted-foreground">
        {format ? format(value) : `${value > 0 ? "+" : ""}${value.toFixed(0)}`}
      </span>
      <span className="text-2xs font-medium text-foreground">{label}</span>
    </div>
  );
}

function Param({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <Label>{label}</Label>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {Number.isInteger(step) ? value : value.toFixed(2)}
          {unit ?? ""}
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

export function EqConsole({
  eq,
  onChange,
  onReplace,
}: {
  eq: EqState;
  onChange: (patch: Partial<EqState>) => void;
  onReplace: (eq: EqState) => void;
}) {
  return (
    <div className="flex flex-col gap-5 pb-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-display text-lg text-foreground">Эквалайзер</p>
          <p className="text-xs text-muted-foreground">
            Десять полос, динамика и пространство
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Label htmlFor="bypass">Эффекты</Label>
            <Switch
              id="bypass"
              checked={!eq.bypass}
              onCheckedChange={(on) => onChange({ bypass: !on })}
            />
          </div>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Сбросить"
            onClick={() => onReplace(defaultEq())}
          >
            <RotateCcw />
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 shadow-border">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">Общий профиль</p>
          <p className="text-2xs text-muted-foreground">Все секции разом</p>
        </div>
        <ProfileBar scope="all" />
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {EQ_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onReplace(p.apply())}
            className="h-9 shrink-0 rounded-full border border-border bg-elevated px-3 text-xs text-foreground transition-colors duration-150 hover:bg-secondary"
          >
            {p.name}
          </button>
        ))}
      </div>

      <div className="relative overflow-hidden rounded-2xl bg-elevated p-3 pt-4 shadow-border">
        <div className="relative z-10 mb-2 flex items-center justify-between gap-2 px-1">
          <p className="text-xs font-medium text-foreground">Полосы</p>
          <ProfileBar scope="eq" />
        </div>
        <div className="relative">
          <div className="pointer-events-none absolute inset-0 opacity-70">
            <Spectrum />
          </div>
          <div className="relative flex justify-between gap-0.5 py-4">
          {EQ_BANDS.map((b, i) => (
            <Fader
              key={b.freq}
              label={b.label}
              min={-12}
              max={12}
              value={eq.bands[i] ?? 0}
              onChange={(v) => {
                const bands = [...eq.bands];
                bands[i] = v;
                onChange({ bands });
              }}
            />
          ))}
        </div>
        </div>
      </div>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <div className="mb-4 flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground">Голос</p>
          <ProfileBar scope="voice" />
        </div>
        <div className="grid gap-4">
          <Param
            label="Тон"
            value={eq.pitch}
            min={-12}
            max={12}
            step={1}
            unit=" ст"
            onChange={(pitch) => onChange({ pitch })}
          />
          <Param
            label="Форманта"
            value={eq.formant}
            min={-12}
            max={12}
            step={1}
            onChange={(formant) => onChange({ formant })}
          />
          <Param
            label="Скорость"
            value={eq.speed}
            min={0.5}
            max={1.8}
            step={0.01}
            unit="×"
            onChange={(speed) => onChange({ speed })}
          />
          <Param
            label="Присутствие"
            value={eq.presence}
            min={-12}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(presence) => onChange({ presence })}
          />
          <Param
            label="Воздух"
            value={eq.air}
            min={-12}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(air) => onChange({ air })}
          />
          <Param
            label="Низкая полка"
            value={eq.lowShelf}
            min={-12}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(lowShelf) => onChange({ lowShelf })}
          />
          <Param
            label="Высокая полка"
            value={eq.highShelf}
            min={-12}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(highShelf) => onChange({ highShelf })}
          />
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <div className="mb-4 flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground">Динамика</p>
          <div className="flex items-center gap-2">
            <Switch
              checked={eq.compressor.enabled}
              aria-label="Компрессор"
              onCheckedChange={(enabled) =>
                onChange({ compressor: { ...eq.compressor, enabled } })
              }
            />
            <ProfileBar scope="dynamics" />
          </div>
        </div>
        <div className={cn("grid gap-4", !eq.compressor.enabled && "opacity-50")}>
          <Param
            label="Порог"
            value={eq.compressor.threshold}
            min={-40}
            max={0}
            step={1}
            unit=" дБ"
            onChange={(threshold) =>
              onChange({ compressor: { ...eq.compressor, threshold } })
            }
          />
          <Param
            label="Степень"
            value={eq.compressor.ratio}
            min={1}
            max={12}
            step={0.1}
            unit=":1"
            onChange={(ratio) =>
              onChange({ compressor: { ...eq.compressor, ratio } })
            }
          />
          <Param
            label="Атака"
            value={eq.compressor.attack}
            min={1}
            max={80}
            step={1}
            unit=" мс"
            onChange={(attack) =>
              onChange({ compressor: { ...eq.compressor, attack } })
            }
          />
          <Param
            label="Восстановление"
            value={eq.compressor.release}
            min={20}
            max={400}
            step={5}
            unit=" мс"
            onChange={(release) =>
              onChange({ compressor: { ...eq.compressor, release } })
            }
          />
          <Param
            label="Компенсация"
            value={eq.compressor.makeup}
            min={0}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(makeup) =>
              onChange({ compressor: { ...eq.compressor, makeup } })
            }
          />
        </div>
        <div className="mt-5 grid gap-4">
          <div className="flex items-center justify-between">
            <Label>Гейт</Label>
            <Switch
              checked={eq.gate.enabled}
              aria-label="Гейт"
              onCheckedChange={(enabled) =>
                onChange({ gate: { ...eq.gate, enabled } })
              }
            />
          </div>
          <Param
            label="Порог гейта"
            value={eq.gate.threshold}
            min={-70}
            max={-10}
            step={1}
            unit=" дБ"
            onChange={(threshold) => onChange({ gate: { ...eq.gate, threshold } })}
          />
          <div className="flex items-center justify-between">
            <Label>Де-эссер</Label>
            <Switch
              checked={eq.deesser.enabled}
              aria-label="Де-эссер"
              onCheckedChange={(enabled) =>
                onChange({ deesser: { ...eq.deesser, enabled } })
              }
            />
          </div>
          <Param
            label="Сибилянты"
            value={eq.deesser.amount}
            min={0}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(amount) => onChange({ deesser: { ...eq.deesser, amount } })}
          />
          <div className="flex items-center justify-between">
            <Label htmlFor="limiter">Лимитер</Label>
            <Switch
              id="limiter"
              checked={eq.limiter}
              onCheckedChange={(limiter) => onChange({ limiter })}
            />
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <div className="mb-4 flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground">Пространство и окрас</p>
          <ProfileBar scope="space" />
        </div>
        <div className="grid gap-4">
          <Param
            label="Реверберация"
            value={eq.reverb.mix}
            min={0}
            max={0.8}
            onChange={(mix) => onChange({ reverb: { ...eq.reverb, mix } })}
          />
          <Param
            label="Размер"
            value={eq.reverb.size}
            min={0.1}
            max={1}
            onChange={(size) => onChange({ reverb: { ...eq.reverb, size } })}
          />
          <Param
            label="Затухание"
            value={eq.reverb.decay}
            min={0.1}
            max={1}
            onChange={(decay) => onChange({ reverb: { ...eq.reverb, decay } })}
          />
          <Param
            label="Задержка"
            value={eq.delay.mix}
            min={0}
            max={0.6}
            onChange={(mix) => onChange({ delay: { ...eq.delay, mix } })}
          />
          <Param
            label="Время"
            value={eq.delay.time}
            min={0.05}
            max={0.8}
            unit=" с"
            onChange={(time) => onChange({ delay: { ...eq.delay, time } })}
          />
          <Param
            label="Обратная связь"
            value={eq.delay.feedback}
            min={0}
            max={0.75}
            onChange={(feedback) =>
              onChange({ delay: { ...eq.delay, feedback } })
            }
          />
          <Param
            label="Тепло"
            value={eq.warmth}
            min={0}
            max={1}
            onChange={(warmth) => onChange({ warmth })}
          />
          <Param
            label="Ширина"
            value={eq.width}
            min={0}
            max={2}
            onChange={(width) => onChange({ width })}
          />
          <Param
            label="Выход"
            value={eq.outputGain}
            min={-12}
            max={12}
            step={0.5}
            unit=" дБ"
            onChange={(outputGain) => onChange({ outputGain })}
          />
          <Param
            label="Нарастание"
            value={eq.fadeIn}
            min={0}
            max={2}
            step={0.05}
            unit=" с"
            onChange={(fadeIn) => onChange({ fadeIn })}
          />
          <Param
            label="Затухание края"
            value={eq.fadeOut}
            min={0}
            max={2}
            step={0.05}
            unit=" с"
            onChange={(fadeOut) => onChange({ fadeOut })}
          />
          <div className="flex items-center justify-between">
            <Label htmlFor="norm">Нормализация громкости</Label>
            <Switch
              id="norm"
              checked={eq.normalize}
              onCheckedChange={(normalize) => onChange({ normalize })}
            />
          </div>
          <div className="grid gap-2">
            <p className="text-xs text-muted-foreground">
              Цель по ITU-R BS.1770, ограничитель −1 dBTP
            </p>
            <div className="flex flex-wrap gap-1.5">
              {LOUDNESS_TARGETS.map((t) => {
                const selected =
                  t.id === "custom"
                    ? ![-14, -16].includes(eq.loudnessTarget)
                    : eq.loudnessTarget === t.lufs;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        loudnessTarget: t.lufs,
                        normalize: true,
                      })
                    }
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-2xs",
                      selected
                        ? "border-primary bg-elevated text-foreground"
                        : "border-border bg-card text-muted-foreground",
                    )}
                  >
                    {t.id === "custom" ? t.label : `${t.label} ${t.lufs}`}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="lufs-target" className="text-xs">
                LUFS
              </Label>
              <Input
                id="lufs-target"
                type="number"
                step={0.5}
                min={-24}
                max={-6}
                value={eq.loudnessTarget}
                onChange={(e) =>
                  onChange({
                    loudnessTarget: Number(e.target.value) || -16,
                    normalize: true,
                  })
                }
                className="h-9 w-24"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
