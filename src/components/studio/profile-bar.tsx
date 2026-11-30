"use client";

import { useMemo, useState } from "react";
import { BookmarkPlus, Check, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/utils";
import {
  MAX_PROFILES_PER_SCOPE,
  nextProfileName,
  scopeMeta,
  type ProfileScope,
} from "@/lib/audio/profiles";
import { useStudioStore } from "@/store/studio-store";

type Mode = "list" | "save" | "rename";

export function ProfileBar({ scope }: { scope: ProfileScope }) {
  const meta = scopeMeta(scope);
  const profiles = useStudioStore((s) => s.profiles);
  const activeId = useStudioStore((s) => s.activeByScope[scope]);
  const saveProfile = useStudioStore((s) => s.saveProfile);
  const applyProfile = useStudioStore((s) => s.applyProfile);
  const renameProfile = useStudioStore((s) => s.renameProfile);
  const deleteProfile = useStudioStore((s) => s.deleteProfile);

  const mine = useMemo(
    () =>
      profiles
        .filter((p) => p.scope === scope)
        .sort((a, b) => b.createdAt - a.createdAt),
    [profiles, scope],
  );

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("list");
  const [name, setName] = useState("");
  const [renameId, setRenameId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return mine;
    return mine.filter((p) => p.name.toLowerCase().includes(q));
  }, [mine, query]);

  const openList = () => {
    setMode("list");
    setQuery("");
    setOpen(true);
  };
  const openSave = () => {
    setMode("save");
    setName(nextProfileName(scope, mine));
    setOpen(true);
  };
  const openRename = (id: string, current: string) => {
    setRenameId(id);
    setName(current);
    setMode("rename");
  };

  const submitSave = () => {
    const res = saveProfile(scope, name);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    const existed = mine.some((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    toast.success(existed ? "Профиль обновлён" : "Профиль сохранён");
    setOpen(false);
  };

  const submitRename = () => {
    if (!renameId) return;
    const res = renameProfile(renameId, name);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Название изменено");
    setMode("list");
    setRenameId(null);
  };

  const title =
    mode === "save"
      ? `Сохранить · ${meta.short}`
      : mode === "rename"
        ? "Переименовать"
        : `Профили · ${meta.short}`;

  return (
    <>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label={`Сохранить профиль: ${meta.short}`}
          onClick={openSave}
        >
          <BookmarkPlus />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="min-w-11 px-2"
          aria-label={`Мои профили: ${meta.short}`}
          onClick={openList}
        >
          {mine.length > 0 ? mine.length : "Мои"}
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[min(36rem,calc(100dvh-2rem))]">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {scope === "all"
                ? "Весь эквалайзер, голос, динамика и пространство"
                : `Только секция «${meta.label}». Остальные настройки не трогаются.`}
            </DialogDescription>
          </DialogHeader>

          {mode === "list" ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {mine.length} из {MAX_PROFILES_PER_SCOPE}
                </span>
                <button
                  type="button"
                  className="text-foreground underline-offset-2 hover:underline"
                  onClick={openSave}
                >
                  Сохранить текущие
                </button>
              </div>
              {mine.length > 8 ? (
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Найти по имени"
                  aria-label="Поиск профиля"
                />
              ) : null}
              {mine.length === 0 ? (
                <p className="rounded-xl bg-elevated px-3 py-6 text-center text-sm text-muted-foreground">
                  Пока пусто. Сохрани текущую настройку — потом выберешь её из списка.
                </p>
              ) : (
                <ScrollArea className="h-64">
                  <ul className="flex flex-col gap-1 pr-2">
                    {filtered.map((p) => {
                      const active = p.id === activeId;
                      return (
                        <li key={p.id}>
                          <div
                            className={cn(
                              "flex items-center gap-1 rounded-xl border border-transparent bg-elevated px-1 py-1",
                              active && "border-border",
                            )}
                          >
                            <button
                              type="button"
                              className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left"
                              onClick={() => {
                                applyProfile(p.id);
                                toast.success(`Применён: ${p.name}`);
                                setOpen(false);
                              }}
                            >
                              {active ? (
                                <Check className="size-4 shrink-0 text-foreground" />
                              ) : (
                                <span className="size-4 shrink-0" />
                              )}
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm text-foreground">
                                  {p.name}
                                </span>
                                <span className="block text-2xs text-muted-foreground">
                                  {formatDate(p.createdAt)}
                                </span>
                              </span>
                            </button>
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Переименовать ${p.name}`}
                              onClick={() => openRename(p.id, p.name)}
                            >
                              <Pencil />
                            </Button>
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Удалить ${p.name}`}
                              onClick={() => {
                                deleteProfile(p.id);
                                toast.success("Удалён");
                              }}
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </ScrollArea>
              )}
            </div>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (mode === "rename") submitRename();
                else submitSave();
              }}
            >
              <Input
                autoFocus
                value={name}
                maxLength={48}
                onChange={(e) => setName(e.target.value)}
                placeholder="Название профиля"
                aria-label="Название профиля"
              />
              <p className="text-2xs text-muted-foreground">
                {mode === "save"
                  ? "Если имя уже есть в этой группе — профиль перезапишется."
                  : "Новое имя только для этого профиля."}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="flex-1"
                  onClick={() => {
                    setMode("list");
                    setRenameId(null);
                  }}
                >
                  К списку
                </Button>
                <Button type="submit" className="flex-1">
                  {mode === "rename" ? "Переименовать" : "Сохранить"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
