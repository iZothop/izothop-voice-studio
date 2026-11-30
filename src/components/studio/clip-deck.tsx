"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Ellipsis,
  Flag,
  Pause,
  Play,
  Repeat,
  Scissors,
  Split,
  Trash2,
  Undo2,
  Copy,
  ClipboardPaste,
  CopyPlus,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Meter, Waveform } from "./visualizer";
import { WaveformEditor, type Region } from "./waveform-editor";
import { formatLufs, formatTruePeak, type LoudnessReport } from "@/lib/audio/lufs";
import { formatTime } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/studio-store";
import type { ClipMeta, Marker, StudioTab } from "@/lib/audio/types";
import { nextMarker } from "@/lib/audio/markers";

type ClipDeckProps = {
  tab: StudioTab;
  keyboardOpen: boolean;
  active: ClipMeta | null;
  activeId: string | null;
  clips: ClipMeta[];
  clock: number;
  duration: number;
  playing: boolean;
  loop: boolean;
  setLoop: (on: boolean) => void;
  region: Region | null;
  setRegion: (r: Region | null) => void;
  viewStart: number;
  viewEnd: number;
  onViewChange: (start: number, end: number) => void;
  fadeSec: number;
  setFadeSec: (n: number) => void;
  joinId: string;
  setJoinId: (id: string) => void;
  loudness: LoudnessReport | null;
  markers: Marker[];
  onSeek: (t: number) => void;
  onTogglePlay: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onCrop: () => void;
  onDelete: () => void;
  onSplit: () => void;
  onFade: () => void;
  onUndo: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onRepeat: () => void;
  canPaste?: boolean;
  onJoin: () => void;
  onMixBed: () => void;
  onTrim: () => void;
  onDenoise: () => void;
  onNormalize: () => void;
  onTranscribe: () => void;
};

export function ClipDeck(props: ClipDeckProps) {
  const {
    tab,
    keyboardOpen,
    active,
    clock,
    duration,
    playing,
    loop,
    setLoop,
    loudness,
    onSeek,
    onTogglePlay,
  } = props;

  const editorExpanded = useStudioStore((s) => s.editorExpanded);
  const setEditorExpanded = useStudioStore((s) => s.setEditorExpanded);

  const canExpand = tab === "studio";
  const remembered = editorExpanded[tab] === true;
  const expanded = canExpand && remembered && !keyboardOpen;
  const [moreOpen, setMoreOpen] = useState(false);

  function toggleExpanded() {
    if (!canExpand || keyboardOpen) return;
    setEditorExpanded(tab, !remembered);
  }

  const title = active?.name ?? "Нет клипа";
  const timeLabel = `${formatTime(clock)} / ${formatTime(duration)}`;
  const lufsLabel = loudness
    ? `${formatLufs(loudness.lufs)} · ${formatTruePeak(loudness.truePeakDb)}`
    : "— LUFS";

  return (
    <section className="shrink-0 border-b border-border bg-background px-4 pb-1.5 pt-1">
      {expanded ? (
        <ExpandedEditor
          {...props}
          title={title}
          timeLabel={timeLabel}
          lufsLabel={lufsLabel}
          onCollapse={() => setEditorExpanded(tab, false)}
          onOpenMore={() => setMoreOpen(true)}
        />
      ) : (
        <MiniPlayer
          title={title}
          timeLabel={timeLabel}
          duration={duration}
          clock={clock}
          playing={playing}
          canExpand={canExpand && !keyboardOpen}
          onTogglePlay={onTogglePlay}
          onSeek={onSeek}
          onExpand={toggleExpanded}
        />
      )}
      {moreOpen ? (
        <MoreSheet
          {...props}
          lufsLabel={lufsLabel}
          onClose={() => setMoreOpen(false)}
        />
      ) : null}
    </section>
  );
}

function MiniPlayer({
  title,
  timeLabel,
  duration,
  clock,
  playing,
  canExpand,
  onTogglePlay,
  onSeek,
  onExpand,
}: {
  title: string;
  timeLabel: string;
  duration: number;
  clock: number;
  playing: boolean;
  canExpand: boolean;
  onTogglePlay: () => void;
  onSeek: (t: number) => void;
  onExpand: () => void;
}) {
  return (
    <div className="flex h-14 items-center gap-2">
      <Button
        size="icon-sm"
        variant="secondary"
        onClick={() => void onTogglePlay()}
        aria-label={playing ? "Пауза" : "Играть"}
      >
        {playing ? <Pause /> : <Play className="ml-0.5" />}
      </Button>
      <button
        type="button"
        className={cn(
          "min-w-0 flex-1 text-left",
          canExpand && "cursor-pointer",
        )}
        onClick={canExpand ? onExpand : undefined}
        aria-label={canExpand ? "Развернуть редактор" : undefined}
      >
        <p className="truncate font-display text-sm text-foreground">{title}</p>
        <p className="font-mono text-2xs text-muted-foreground">{timeLabel}</p>
      </button>
      <button
        type="button"
        className="h-7 w-24 shrink-0 overflow-hidden rounded-md bg-elevated sm:w-28"
        aria-label="Перейти по волне"
        onClick={(e) => {
          if (duration <= 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - rect.left) / rect.width;
          onSeek(Math.max(0, Math.min(1, x)) * duration);
        }}
      >
        <Waveform className="h-7 w-full" />
        {duration > 0 ? (
          <span className="sr-only">
            {Math.round((clock / duration) * 100)}%
          </span>
        ) : null}
      </button>
      {canExpand ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Развернуть редактор"
          onClick={onExpand}
        >
          <ChevronDown />
        </Button>
      ) : null}
    </div>
  );
}

function ExpandedEditor({
  active,
  clock,
  duration,
  playing,
  loop,
  setLoop,
  region,
  setRegion,
  viewStart,
  viewEnd,
  onViewChange,
  markers,
  loudness,
  lufsLabel,
  title,
  timeLabel,
  onSeek,
  onTogglePlay,
  onZoomIn,
  onZoomOut,
  onCrop,
  onDelete,
  onSplit,
  onUndo,
  onCopy,
  onPaste,
  onRepeat,
  canPaste = false,
  onCollapse,
  onOpenMore,
}: ClipDeckProps & {
  title: string;
  timeLabel: string;
  lufsLabel: string;
  onCollapse: () => void;
  onOpenMore: () => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-display text-sm text-foreground">{title}</p>
          <p className="flex items-center gap-2 font-mono text-2xs text-muted-foreground">
            <span>
              {timeLabel}
              {region ? ` · ${formatTime(region.end - region.start)}` : ""}
            </span>
            <span className="truncate" title={lufsLabel}>
              {lufsLabel}
            </span>
          </p>
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Свернуть редактор"
          onClick={onCollapse}
        >
          <ChevronUp />
        </Button>
      </div>
      <div className="mt-1.5 flex items-end gap-2">
        <div className="h-[90px] min-w-0 flex-1 overflow-hidden rounded-lg bg-elevated">
          <WaveformEditor
            className="h-[90px] w-full"
            selection={region}
            onSelection={setRegion}
            onSeek={onSeek}
            viewStart={viewStart}
            viewEnd={viewEnd}
            onViewChange={onViewChange}
            markers={markers}
          />
        </div>
        <Meter className="h-[90px] w-3.5 shrink-0" />
      </div>
      <div className="mt-1.5 flex items-center gap-0.5">
        <Button
          size="icon-sm"
          variant="secondary"
          onClick={() => void onTogglePlay()}
          aria-label={playing ? "Пауза" : "Играть"}
        >
          {playing ? <Pause /> : <Play className="ml-0.5" />}
        </Button>
        <Button
          size="icon-sm"
          variant={loop ? "default" : "ghost"}
          aria-label="Повтор"
          onClick={() => setLoop(!loop)}
        >
          <Repeat />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Отдалить"
          disabled={duration <= 0 || viewEnd - viewStart >= duration - 0.001}
          onClick={onZoomOut}
        >
          <ZoomOut />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Приблизить"
          disabled={duration <= 0 || viewEnd - viewStart <= 0.05}
          onClick={onZoomIn}
        >
          <ZoomIn />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Обрезать по выделению"
          disabled={!region || !active}
          onClick={() => void onCrop()}
        >
          <Scissors />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Удалить выделение"
          disabled={!region || !active}
          onClick={() => void onDelete()}
        >
          <Trash2 />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Копировать выделение"
          disabled={!region || !active}
          onClick={() => void onCopy()}
        >
          <Copy />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Вставить"
          disabled={!active || !canPaste}
          onClick={() => void onPaste()}
        >
          <ClipboardPaste />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Повторить выделение"
          disabled={!region || !active}
          onClick={() => void onRepeat()}
        >
          <CopyPlus />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Разрезать"
          disabled={!active}
          onClick={() => void onSplit()}
        >
          <Split />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Отменить правку"
          disabled={!active}
          onClick={() => void onUndo()}
        >
          <Undo2 />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Предыдущая метка"
          disabled={!markers.length}
          onClick={() => {
            const m = nextMarker(markers, clock, -1);
            if (m) onSeek(m.t);
          }}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Следующая метка"
          disabled={!markers.length}
          onClick={() => {
            const m = nextMarker(markers, clock, 1);
            if (m) onSeek(m.t);
          }}
        >
          <Flag />
          <ChevronRight />
        </Button>
        <div className="ml-auto">
          <Button
            size="sm"
            variant="outline"
            aria-label="Ещё действия с клипом"
            onClick={onOpenMore}
          >
            <Ellipsis />
            Ещё
          </Button>
        </div>
      </div>
    </div>
  );
}

function MoreSheet({
  active,
  activeId,
  clips,
  fadeSec,
  setFadeSec,
  joinId,
  setJoinId,
  lufsLabel,
  onFade,
  onJoin,
  onMixBed,
  onTrim,
  onDenoise,
  onNormalize,
  onTranscribe,
  onClose,
}: ClipDeckProps & { lufsLabel: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Правка клипа">
      <button
        type="button"
        className="absolute inset-0 bg-background/70"
        aria-label="Закрыть"
        onClick={onClose}
      />
      <div className="absolute inset-x-0 bottom-0 mx-auto max-w-lg rounded-t-2xl border border-border bg-card px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-border">
        <div className="mb-3 flex items-center justify-between">
          <p className="font-display text-base text-foreground">Правка клипа</p>
          <Button size="icon-sm" variant="ghost" aria-label="Закрыть" onClick={onClose}>
            <X />
          </Button>
        </div>
        <p className="mb-3 font-mono text-2xs text-muted-foreground">{lufsLabel}</p>
        <div className="mb-3 flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!active}
            onClick={() => void onFade()}
          >
            Фейд {fadeSec.toFixed(2).replace(".", ",")} с
          </Button>
          <input
            type="range"
            min={0.02}
            max={1}
            step={0.01}
            value={fadeSec}
            onChange={(e) => setFadeSec(Number(e.target.value))}
            className="h-8 flex-1 accent-primary"
            aria-label="Длительность фейда"
          />
        </div>
        <div className="mb-3 flex items-center gap-2">
          <select
            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-elevated px-2 text-2xs text-foreground"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value)}
            aria-label="Склеить с дублем"
          >
            <option value="">Склеить с…</option>
            {clips
              .filter((c) => c.id !== activeId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <Button size="sm" variant="outline" disabled={!joinId || !active} onClick={() => void onJoin()}>
            Склеить
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button size="sm" variant="outline" disabled={!active} onClick={() => void onMixBed()}>
            Свести с подложкой
          </Button>
          <Button size="sm" variant="outline" disabled={!active} onClick={() => void onDenoise()}>
            Убрать шум
          </Button>
          <Button size="sm" variant="outline" disabled={!active} onClick={() => void onNormalize()}>
            Громкость
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!active}
            onClick={() => void onTrim()}
            aria-label="Обрезать тишину"
          >
            <Scissors />
            Тишину
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="col-span-2"
            disabled={!active}
            onClick={() => void onTranscribe()}
          >
            Расшифровать
          </Button>
        </div>
      </div>
    </div>
  );
}
