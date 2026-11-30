"use client";

import { useRef, useState } from "react";
import { BookOpen, Mic2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getMusicBed } from "@/lib/audio/music-bed";
import { useStudioStore } from "@/store/studio-store";
import {
  chaptersFromMarkerGrid,
  downloadMany,
  exportGuideParts,
  exportPodcastMp3,
  TEMPLATE_LUFS,
} from "@/lib/audio/templates";
import { downloadBlob } from "@/lib/audio/encode";
import { getEngine } from "@/lib/audio/engine";
import type { Chapter } from "@/lib/audio/chapters";
import type { Marker } from "@/lib/audio/types";

export function TemplatesPanel({
  name,
  artist,
  chapters,
  markers,
  onArtist,
}: {
  name: string;
  artist?: string;
  chapters: Chapter[];
  markers: Marker[];
  onArtist: (value: string) => void;
}) {
  const duck = useStudioStore((s) => s.duck);
  const [title, setTitle] = useState(name);
  const [busy, setBusy] = useState<"guide" | "podcast" | null>(null);
  const [cover, setCover] = useState<{ mime: string; bytes: Uint8Array; preview: string } | null>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  function resolveChapters(duration: number): Chapter[] {
    if (chapters.length) return chapters;
    return chaptersFromMarkerGrid(markers, duration);
  }

  async function runGuide() {
    const buffer = getEngine().buffer;
    if (!buffer) {
      toast.error("Сначала откройте запись");
      return;
    }
    const ch = resolveChapters(buffer.duration);
    if (ch.length < 2 && markers.length === 0) {
      toast.error("Для аудиогида нужны метки или главы — по ним режем отдельные файлы");
      return;
    }
    const bed = getMusicBed();
    setBusy("guide");
    try {
      const { files } = await exportGuideParts(buffer, ch.length ? ch : chaptersFromMarkerGrid(markers, buffer.duration), {
        bed: bed?.buffer ?? null,
        duck,
        baseName: (title.trim() || name || "audioguide").replace(/[\\/:*?"<>|]+/g, "_"),
      });
      if (!files.length) {
        toast.error("Не получилось нарезать сегменты");
        return;
      }
      await downloadMany(files);
      toast.success(
        bed
          ? `Аудиогид: ${files.length} файлов, подложка с ducking, ${TEMPLATE_LUFS} LUFS`
          : `Аудиогид: ${files.length} файлов, ${TEMPLATE_LUFS} LUFS. Подложку можно загрузить на вкладке записи`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось экспортировать аудиогид");
    } finally {
      setBusy(null);
    }
  }

  async function runPodcast() {
    const buffer = getEngine().buffer;
    if (!buffer) {
      toast.error("Сначала откройте запись");
      return;
    }
    const ch = resolveChapters(buffer.duration);
    setBusy("podcast");
    try {
      const blob = await exportPodcastMp3({
        buffer,
        title: title.trim() || name || "Подкаст",
        artist: artist?.trim() || undefined,
        cover: cover ? { mime: cover.mime, bytes: cover.bytes } : undefined,
        chapters: ch,
      });
      const file = `${(title.trim() || name || "podcast").replace(/[\\/:*?"<>|]+/g, "_")}.mp3`;
      await downloadBlob(blob, file);
      toast.success(
        `Подкаст сохранён: ${TEMPLATE_LUFS} LUFS, ${ch.length} глав${cover ? ", обложка" : ""}`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось экспортировать подкаст");
    } finally {
      setBusy(null);
    }
  }

  async function onCover(file: File) {
    if (!file.type.startsWith("image/")) {
      toast.error("Нужно изображение JPEG или PNG");
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    const mime = file.type.includes("png") ? "image/png" : "image/jpeg";
    const preview = URL.createObjectURL(new Blob([buf], { type: mime }));
    if (cover?.preview) URL.revokeObjectURL(cover.preview);
    setCover({ mime, bytes: buf, preview });
  }

  return (
    <section className="mb-4 rounded-2xl bg-card p-4 shadow-border">
      <p className="font-display text-base text-foreground">Шаблоны проектов</p>
      <p className="mt-1 text-2xs text-muted-foreground">
        Готовые цепочки экспорта. Громкость всегда приводится к {TEMPLATE_LUFS} LUFS.
      </p>

      <div className="mt-3 grid gap-2">
        <div className="grid gap-1">
          <Label htmlFor="tpl-title">Название</Label>
          <Input id="tpl-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="tpl-artist">Автор / артист</Label>
          <Input
            id="tpl-artist"
            value={artist ?? ""}
            onChange={(e) => onArtist(e.target.value)}
            placeholder="Необязательно"
          />
        </div>
      </div>

      <div className="mt-4 rounded-2xl bg-elevated p-3">
        <div className="flex items-start gap-2">
          <BookOpen className="mt-0.5 size-4 shrink-0 text-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-foreground">Аудиогид</p>
            <p className="text-2xs text-muted-foreground">
              Интро и части по меткам или главам — отдельными файлами, подложка с ducking, {TEMPLATE_LUFS} LUFS.
            </p>
            <Button
              size="sm"
              className="mt-2"
              disabled={busy !== null}
              onClick={() => void runGuide()}
            >
              {busy === "guide" ? "Экспорт…" : "Экспортировать части"}
            </Button>
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-2xl bg-elevated p-3">
        <div className="flex items-start gap-2">
          <Mic2 className="mt-0.5 size-4 shrink-0 text-foreground" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-foreground">Подкаст</p>
            <p className="text-2xs text-muted-foreground">
              Один MP3: {TEMPLATE_LUFS} LUFS, ID3 (title/artist), главы CHAP/CTOC и обложка.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                ref={coverRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onCover(file);
                  e.target.value = "";
                }}
              />
              <Button size="sm" variant="outline" onClick={() => coverRef.current?.click()}>
                {cover ? "Сменить обложку" : "Обложка"}
              </Button>
              {cover ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={cover.preview}
                  alt="Обложка"
                  className="size-10 rounded-md object-cover"
                />
              ) : (
                <span className="text-2xs text-muted-foreground">Необязательно</span>
              )}
            </div>
            <Button
              size="sm"
              className="mt-2"
              disabled={busy !== null}
              onClick={() => void runPodcast()}
            >
              {busy === "podcast" ? "Экспорт…" : "Экспортировать MP3"}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
