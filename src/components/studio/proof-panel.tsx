"use client";

import { useState } from "react";
import { Check, SpellCheck, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { checkSpelling, proofreadText } from "@/lib/voice/api";
import {
  alignProofToWords,
  applyTextChanges,
  applyWordChanges,
  attachHitsToWords,
  hitsToChanges,
  transcriptFromWords,
  type ProofChange,
} from "@/lib/voice/proof";
import type { Transcript } from "@/lib/voice/transcript";

export function ProofPanel({
  text,
  transcript,
  onApplyText,
  onApplyTranscript,
  disabled = false,
}: {
  text: string;
  transcript?: Transcript | null;
  onApplyText?: (next: string) => void;
  onApplyTranscript?: (next: Transcript) => void;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<ProofChange[] | null>(null);
  const [snapshot, setSnapshot] = useState({ text, transcript: transcript ?? null });

  async function run() {
    const source = text.trim();
    if (!source) {
      toast.error("Нет текста для проверки");
      return;
    }
    setBusy(true);
    setSnapshot({ text, transcript: transcript ?? null });
    try {
      const [spell, punct] = await Promise.all([
        checkSpelling({ data: { text: source, lang: "ru" } }),
        proofreadText({ data: { text: source } }),
      ]);
      let next: ProofChange[] = [];
      if (spell.ok) {
        const hits = hitsToChanges(spell.hits);
        next = transcript?.words.length
          ? attachHitsToWords(source, transcript.words, hits)
          : hits;
      } else {
        toast.message(spell.error);
      }
      if (punct.ok && punct.text && punct.text !== source) {
        if (transcript?.words.length) {
          const aligned = alignProofToWords(transcript.words, punct.text);
          next = [...next, ...aligned.changes];
        } else if (punct.text !== source) {
          next.push({
            id: "pu-all",
            kind: "punct",
            original: source,
            suggested: punct.text,
            accepted: true,
          });
        }
      } else if (!punct.ok) {
        toast.message(punct.error);
      }
      // Deduplicate identical original→suggested at the same word.
      const seen = new Set<string>();
      next = next.filter((c) => {
        const k = `${c.wordIndex ?? c.pos ?? c.id}:${c.original}:${c.suggested}`;
        if (seen.has(k) || c.original === c.suggested) return false;
        seen.add(k);
        return true;
      });
      if (!next.length) {
        setChanges([]);
        toast.success("Замечаний нет");
        return;
      }
      setChanges(next.map((c) => ({ ...c, accepted: true })));
    } catch {
      toast.error("Не удалось проверить текст");
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: string) {
    setChanges((list) =>
      list ? list.map((c) => (c.id === id ? { ...c, accepted: !c.accepted } : c)) : list,
    );
  }

  function acceptAll(on: boolean) {
    setChanges((list) => (list ? list.map((c) => ({ ...c, accepted: on })) : list));
  }

  function apply() {
    if (!changes) return;
    const accepted = changes.filter((c) => c.accepted);
    if (!accepted.length) {
      toast.message("Ни одно исправление не выбрано");
      return;
    }
    if (transcript?.words.length && onApplyTranscript) {
      const byWord = accepted.filter((c) => typeof c.wordIndex === "number");
      const words = applyWordChanges(transcript.words, byWord);
      const next = transcriptFromWords(words, transcript.language, transcript.duration);
      onApplyTranscript(next);
    }
    if (onApplyText) {
      const withPos = accepted.filter((c) => typeof c.pos === "number");
      let nextText = withPos.length ? applyTextChanges(text, withPos) : text;
      if (transcript?.words.length) {
        const byWord = accepted.filter((c) => typeof c.wordIndex === "number");
        nextText = applyWordChanges(transcript.words, byWord).map((w) => w.text).join(" ");
      } else {
        const whole = accepted.find((c) => c.id === "pu-all");
        if (whole) nextText = whole.suggested;
      }
      onApplyText(nextText);
    }
    setChanges(null);
    toast.success("Исправления применены. Исходный текст можно вернуть.");
  }

  function restore() {
    if (snapshot.transcript && onApplyTranscript) onApplyTranscript(snapshot.transcript);
    if (onApplyText) onApplyText(snapshot.text);
    setChanges(null);
    toast.message("Вернули исходный текст");
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-1">
        <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => void run()}>
          <SpellCheck />
          {busy ? "Проверяю…" : "Проверить текст"}
        </Button>
        {snapshot.text && snapshot.text !== text ? (
          <Button size="sm" variant="ghost" onClick={restore}>
            <Undo2 />
            Вернуть исходный
          </Button>
        ) : null}
      </div>
      {changes && changes.length > 0 ? (
        <div className="rounded-xl border border-border bg-background p-3">
          <p className="mb-2 text-sm text-foreground">
            Найдено исправлений: {changes.length}. Исходный текст сохраняется, пока вы не примените правки.
          </p>
          <ul className="grid max-h-48 gap-1 overflow-y-auto text-sm">
            {changes.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => toggle(c.id)}
                  className={cn(
                    "flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-left",
                    c.accepted ? "bg-elevated" : "opacity-60",
                  )}
                >
                  <span className="w-16 shrink-0 text-2xs uppercase tracking-wide text-muted-foreground">
                    {c.kind === "spelling" ? "орфогр." : "пунктуация"}
                  </span>
                  <span className="text-destructive line-through">{c.original}</span>
                  <span aria-hidden>→</span>
                  <span className="text-foreground">{c.suggested}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-1">
            <Button size="sm" onClick={apply}>
              <Check />
              Принять все
            </Button>
            <Button size="sm" variant="secondary" onClick={() => acceptAll(false)}>
              Снять все
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setChanges(null)}>
              Отмена
            </Button>
          </div>
        </div>
      ) : changes && changes.length === 0 ? (
        <p className="text-xs text-muted-foreground">Замечаний нет.</p>
      ) : null}
    </div>
  );
}
