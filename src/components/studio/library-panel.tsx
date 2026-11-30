"use client";

import { useMemo, useRef, useState } from "react";
import {
  FileAudio,
  FolderSearch,
  Pencil,
  Trash2,
  Check,
  X,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { IMPORT_ACCEPT, type ClipMeta, type ClipSource } from "@/lib/audio/types";
import { formatBytes, formatDate, formatTime } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { clipsWithTranscripts, highlightParts, notesSnippet, searchClips, transcriptHits } from "@/lib/audio/library";
import { Switch } from "@/components/ui/switch";
import { useStudioStore } from "@/store/studio-store";

const SOURCE_LABEL: Record<ClipSource, string> = {
  record: "Запись",
  import: "Импорт",
  tts: "Синтез",
  demo: "Демо",
};


function Highlighted({ text, query }: { text: string; query: string }) {
  const parts = highlightParts(text, query);
  return (
    <>
      {parts.map((part, i) =>
        part.hit ? (
          <mark key={`${i}-${part.text}`} className="rounded-sm bg-[#c45c4a]/40 text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={`${i}-${part.text}`}>{part.text}</span>
        ),
      )}
    </>
  );
}

export function LibraryPanel({
  clips,
  activeId,
  query,
  onQuery,
  onOpen,
  onRename,
  onDelete,
  onImport,
  onExportBackup,
  onImportBackup,
}: {
  clips: ClipMeta[];
  activeId: string | null;
  query: string;
  onQuery: (q: string) => void;
  onOpen: (id: string, time?: number) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onImport: (files: FileList) => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const backupRef = useRef<HTMLInputElement>(null);
  const autoBackup = useStudioStore((s) => s.autoBackup);
  const setAutoBackup = useStudioStore((s) => s.setAutoBackup);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const filtered = useMemo(() => searchClips(clips, query), [clips, query]);

  function startEdit(clip: ClipMeta) {
    setEditing(clip.id);
    setDraft(clip.name);
  }

  function commit() {
    if (editing) {
      const name = draft.trim();
      if (!name) {
        toast.error("Имя не может быть пустым");
        return;
      }
      onRename(editing, name);
    }
    setEditing(null);
  }

  return (
    <div className="flex flex-col gap-4 pb-4">
      <div>
        <p className="font-display text-lg text-foreground">Файлы и история</p>
        <p className="text-sm text-muted-foreground">
          Полнотекстовый поиск по всем расшифровкам, переход к клипу и таймкоду
        </p>
      </div>

      <Input
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder="Поиск по всем расшифровкам, именам и заметкам"
        aria-label="Поиск по всем расшифровкам"
      />

      <input
        ref={inputRef}
        type="file"
        accept={IMPORT_ACCEPT}
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onImport(e.target.files);
          e.target.value = "";
        }}
      />

      <Button variant="secondary" onClick={() => inputRef.current?.click()}>
        <FolderSearch />
        Найти на устройстве
      </Button>

      <input
        ref={backupRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImportBackup(file);
          e.target.value = "";
        }}
      />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => void onExportBackup()} disabled={!clips.length}>
          <Archive />
          Резервная копия
        </Button>
        <Button variant="outline" onClick={() => backupRef.current?.click()}>
          <ArchiveRestore />
          Восстановить
        </Button>
      </div>
      <label className="flex items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 shadow-border">
        <span>
          <span className="block text-sm text-foreground">Автокопия в Документы</span>
          <span className="block text-2xs text-muted-foreground">
            После новой записи или правки — архив в папку Documents/SONARA
          </span>
        </span>
        <Switch checked={autoBackup} onCheckedChange={setAutoBackup} aria-label="Автокопия библиотеки" />
      </label>

      {clipsWithTranscripts(clips).length ? (
        <p className="text-2xs text-muted-foreground">
          В истории {clipsWithTranscripts(clips).length} расшифровок. Нажмите совпадение, чтобы открыть клип на этом таймкоде.
        </p>
      ) : null}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <FileAudio className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-3 text-sm text-foreground">
            {query ? "Ничего не найдено" : "Библиотека пуста"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Запишите голос, синтезируйте текст или выберите файл с телефона
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {filtered.map((clip) => {
            const active = clip.id === activeId;
            const isEdit = editing === clip.id;
            return (
              <li
                key={clip.id}
                className={cn(
                  "rounded-2xl border bg-card p-3 shadow-border",
                  active ? "border-primary" : "border-border",
                )}
              >
                {isEdit ? (
                  <div className="flex items-center gap-2">
                    <Input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commit();
                        if (e.key === "Escape") setEditing(null);
                      }}
                    />
                    <Button size="icon-sm" onClick={commit} aria-label="Сохранить имя">
                      <Check />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => setEditing(null)}
                      aria-label="Отмена"
                    >
                      <X />
                    </Button>
                  </div>
                ) : (
                  <>
                  <button
                    type="button"
                    onClick={() => onOpen(clip.id)}
                    className="w-full text-left"
                  >
                    <p className="truncate text-sm font-medium text-foreground">
                      {clip.name}
                    </p>
                    <p className="mt-0.5 text-2xs text-muted-foreground">
                      {SOURCE_LABEL[clip.source]} · {formatTime(clip.duration)} ·{" "}
                      {formatBytes(clip.bytes)} · {formatDate(clip.createdAt)}
                    </p>
                    {query.trim() && notesSnippet(clip, query) ? (
                      <p className="mt-1 text-2xs text-muted-foreground">
                        Заметка: <Highlighted text={notesSnippet(clip, query) ?? ""} query={query} />
                      </p>
                    ) : null}
                  </button>
                  {query.trim()
                    ? transcriptHits(clip, query).map((hit) => (
                        <button
                          key={`${clip.id}-${hit.time}`}
                          type="button"
                          onClick={() => onOpen(clip.id, hit.time)}
                          className="mt-1 w-full rounded-lg bg-elevated px-2 py-1 text-left text-2xs text-foreground"
                        >
                          <span className="font-mono text-muted-foreground">{formatTime(hit.time)}</span>
                          {" · "}
                          {hit.snippet}
                        </button>
                      ))
                    : null}
                  </>
                )}
                {!isEdit ? (
                  <div className="mt-2 flex justify-end gap-1">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Переименовать"
                      onClick={() => startEdit(clip)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Удалить"
                      onClick={() => onDelete(clip.id)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
