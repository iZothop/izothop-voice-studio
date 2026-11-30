"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { EXPORT_FORMATS, type ExportFormat } from "@/lib/audio/types";
import { getEngine } from "@/lib/audio/engine";
import { encodeAudio, downloadBlob } from "@/lib/audio/encode";
import { tagMp3Blob } from "@/lib/audio/id3";
import { closeChapters, type Chapter } from "@/lib/audio/chapters";
import { useStudioStore } from "@/store/studio-store";
import { cn } from "@/lib/utils";
import { getMusicBed } from "@/lib/audio/music-bed";
import { mixWithDuck } from "@/lib/audio/ducking";
import {
  LOUDNESS_TARGETS,
  formatLufs,
  formatTruePeak,
  measureLoudness,
  normalizeLoudness,
  type LoudnessReport,
} from "@/lib/audio/lufs";

export function ExportDialog({
  open,
  onOpenChange,
  defaultName,
  artist,
  chapters,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultName: string;
  artist?: string;
  chapters?: Chapter[];
  onSaved: () => void;
}) {
  const eq = useStudioStore((s) => s.eq);
  const setEq = useStudioStore((s) => s.setEq);
  const [name, setName] = useState(defaultName);
  const [format, setFormat] = useState<ExportFormat>("wav");
  const [applyEq, setApplyEq] = useState(true);
  const [norm, setNorm] = useState(true);
  const [withBed, setWithBed] = useState(false);
  const [hasBed, setHasBed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<LoudnessReport | null>(null);
  const [title, setTitle] = useState(defaultName);
  const [artistName, setArtistName] = useState(artist ?? "");
  const [withChapters, setWithChapters] = useState(true);
  const [cover, setCover] = useState<{ mime: string; bytes: Uint8Array } | null>(null);

  useEffect(() => {
    if (open) {
      setName(defaultName);
      setTitle(defaultName);
      setArtistName(artist ?? "");
      setNorm(true);
      setWithChapters(true);
      const bed = Boolean(getMusicBed());
      setHasBed(bed);
      setWithBed(bed);
    }
  }, [defaultName, artist, open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const engine = getEngine();
      if (!engine.buffer) {
        setReport(null);
        return;
      }
      try {
        const src = applyEq ? await engine.render({ ...eq, normalize: false }) : engine.buffer;
        if (cancelled) return;
        setReport(measureLoudness(src));
      } catch {
        if (!cancelled) setReport(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, applyEq, eq]);

  async function run() {
    const engine = getEngine();
    if (!engine.buffer) {
      toast.error("Сначала загрузите клип");
      return;
    }
    setBusy(true);
    try {
      let processed = applyEq
        ? await engine.render({ ...eq, normalize: false })
        : engine.buffer;
      const bed = getMusicBed();
      if (withBed && bed) {
        processed = mixWithDuck(processed, bed.buffer, useStudioStore.getState().duck);
      }
      if (norm) {
        processed = normalizeLoudness(processed, eq.loudnessTarget ?? -16).buffer;
      }
      const encoded = await encodeAudio(processed, format);
      let out = encoded.blob;
      if (format === "mp3") {
        const closed = withChapters && chapters?.length
          ? closeChapters(chapters, processed.duration)
          : [];
        out = await tagMp3Blob(out, {
          title: (title.trim() || name.trim() || defaultName),
          artist: artistName.trim() || undefined,
          cover: cover ?? undefined,
          chapters: closed.map((c) => ({ title: c.title, start: c.start, end: c.end })),
        });
      }
      const filename = `${(name.trim() || defaultName).replace(/[\\/:*?"<>|]/g, "_")}.${encoded.ext}`;
      await downloadBlob(out, filename);
      onSaved();
      toast.success("Файл сохранён");
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось экспортировать");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Экспорт</DialogTitle>
          <DialogDescription>
            WAV без потерь, MP3 и сжатые форматы для телефона
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="export-name">Имя файла</Label>
            <Input
              id="export-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {EXPORT_FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormat(f.id)}
                className={cn(
                  "rounded-xl border px-3 py-2.5 text-left",
                  format === f.id
                    ? "border-primary bg-elevated"
                    : "border-border bg-card",
                )}
              >
                <p className="text-sm font-medium text-foreground">{f.label}</p>
                <p className="text-2xs text-muted-foreground">{f.hint}</p>
              </button>
            ))}
          </div>
          {hasBed ? (
            <div className="flex items-center justify-between">
              <Label htmlFor="export-bed">Свести с подложкой</Label>
              <Switch id="export-bed" checked={withBed} onCheckedChange={setWithBed} />
            </div>
          ) : null}
          <div className="flex items-center justify-between">
            <Label htmlFor="apply-eq">Применить эквалайзер</Label>
            <Switch id="apply-eq" checked={applyEq} onCheckedChange={setApplyEq} />
          </div>
          <div className="grid gap-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="norm-lufs">Нормализовать громкость</Label>
              <Switch id="norm-lufs" checked={norm} onCheckedChange={setNorm} />
            </div>
            <p className="font-mono text-2xs text-muted-foreground">
              Сейчас: {report ? `${formatLufs(report.lufs)} · ${formatTruePeak(report.truePeakDb)}` : "…"}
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
                    onClick={() => setEq({ loudnessTarget: t.lufs, normalize: true })}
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
              <Label htmlFor="export-lufs" className="text-xs">
                Цель, LUFS
              </Label>
              <Input
                id="export-lufs"
                type="number"
                step={0.5}
                min={-24}
                max={-6}
                value={eq.loudnessTarget}
                onChange={(e) =>
                  setEq({ loudnessTarget: Number(e.target.value) || -16, normalize: true })
                }
                className="h-9 w-24"
              />
            </div>
            <p className="text-2xs text-muted-foreground">
              Истинный пик ограничивается на −1 dBTP
            </p>
          </div>
          {format === "mp3" ? (
            <div className="grid gap-3 rounded-2xl bg-elevated p-3">
              <p className="text-xs text-foreground">ID3-теги MP3</p>
              <div className="grid gap-1">
                <Label htmlFor="id3-title">Title</Label>
                <Input id="id3-title" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="id3-artist">Artist</Label>
                <Input id="id3-artist" value={artistName} onChange={(e) => setArtistName(e.target.value)} />
              </div>
              {chapters && chapters.length > 0 ? (
                <div className="flex items-center justify-between">
                  <Label htmlFor="id3-chap">Главы (CHAP/CTOC)</Label>
                  <Switch id="id3-chap" checked={withChapters} onCheckedChange={setWithChapters} />
                </div>
              ) : null}
              <div className="grid gap-1">
                <Label htmlFor="id3-cover">Обложка</Label>
                <Input
                  id="id3-cover"
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) {
                      setCover(null);
                      return;
                    }
                    void file.arrayBuffer().then((buf) => {
                      setCover({
                        mime: file.type.includes("png") ? "image/png" : "image/jpeg",
                        bytes: new Uint8Array(buf),
                      });
                    });
                  }}
                />
              </div>
            </div>
          ) : null}
          <Button onClick={() => void run()} disabled={busy}>
            {busy ? "Сведение…" : "Скачать"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
