"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { FileDown, Trash2, AudioLines, LoaderCircle, RefreshCw, LocateFixed } from "lucide-react";
import { ProofPanel } from "./proof-panel";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/utils";
import { downloadBlob } from "@/lib/audio/encode";
import { TTS_VOICES } from "@/lib/voice/voices";
import type { ClonedVoice } from "@/lib/voice/clones";
import {
  rangeFromWords,
  renameSpeaker,
  speakerIds,
  speakerLabel,
  toPlainText,
  toSrt,
  type Transcript,
  type TranscriptWord,
} from "@/lib/voice/transcript";
import { toDocxBlob, toVtt } from "@/lib/voice/export-transcript";
import {
  FOLLOW_RESUME_MS,
  applyCurrentWordClass,
  chunkTranscriptWords,
  wordIndexAtTime,
} from "@/lib/voice/transcript-view";

const WordList = memo(function WordList({
  words,
  speakers,
  from,
  to,
  editingSpeaker,
  speakerDraft,
  onSpeakerDraft,
  onStartEditSpeaker,
  onCommitSpeaker,
  onCancelEditSpeaker,
  onTapWord,
  bodyRef,
}: {
  words: TranscriptWord[];
  speakers?: Record<string, string>;
  from: number | null;
  to: number | null;
  editingSpeaker: number | null;
  speakerDraft: string;
  onSpeakerDraft: (value: string) => void;
  onStartEditSpeaker: (id: number) => void;
  onCommitSpeaker: (id: number) => void;
  onCancelEditSpeaker: () => void;
  onTapWord: (index: number, word: TranscriptWord) => void;
  bodyRef: (node: HTMLDivElement | null) => void;
}) {
  const ids = useMemo(() => speakerIds(words), [words]);
  const chunks = useMemo(() => chunkTranscriptWords(words), [words]);
  const selFrom = from !== null && to !== null ? Math.min(from, to) : null;
  const selTo = from !== null && to !== null ? Math.max(from, to) : null;

  function onClick(event: MouseEvent<HTMLDivElement>) {
    const target = (event.target as HTMLElement | null)?.closest("[data-word-index]");
    if (!target) return;
    const index = Number(target.getAttribute("data-word-index"));
    if (!Number.isFinite(index)) return;
    const word = words[index];
    if (word) onTapWord(index, word);
  }

  return (
    <div ref={bodyRef} className="transcript-body grid gap-3" onClick={onClick}>
      {chunks.map((chunk) => (
        <div
          key={`chunk-${chunk.startIndex}-${chunk.words[0]?.start ?? 0}`}
          className="transcript-chunk grid gap-1"
        >
          {chunk.showSpeaker && chunk.speaker !== undefined ? (
            editingSpeaker === chunk.speaker ? (
              <div className="flex items-center gap-2">
                <Input
                  value={speakerDraft}
                  onChange={(e) => onSpeakerDraft(e.target.value.slice(0, 40))}
                  aria-label="Имя спикера"
                  className="h-8 max-w-56"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onCommitSpeaker(chunk.speaker!);
                    if (e.key === "Escape") onCancelEditSpeaker();
                  }}
                />
                <Button size="sm" onClick={() => onCommitSpeaker(chunk.speaker!)}>
                  Сохранить
                </Button>
              </div>
            ) : (
              <button
                type="button"
                className="w-fit rounded-full bg-elevated px-2.5 py-0.5 text-2xs font-medium text-foreground"
                onClick={() => onStartEditSpeaker(chunk.speaker!)}
                title="Переименовать спикера"
              >
                {speakerLabel(chunk.speaker, speakers, ids)}
              </button>
            )
          ) : null}
          <p className="flex flex-wrap gap-x-1 gap-y-1 text-sm leading-relaxed text-foreground">
            {chunk.words.map((word, j) => {
              const i = chunk.startIndex + j;
              const sel = selFrom !== null && selTo !== null && i >= selFrom && i <= selTo;
              return (
                <span
                  key={`${word.start}-${i}`}
                  data-word-index={i}
                  role="button"
                  tabIndex={-1}
                  className={cn(
                    "tw rounded-md px-0.5 py-0.5 text-left",
                    sel && "is-sel bg-primary/30 text-foreground",
                    word.synthetic && "underline decoration-wavy decoration-[#c45c4a] underline-offset-4",
                  )}
                  title={
                    word.synthetic
                      ? `${formatTime(word.start)} · синтетический голос`
                      : formatTime(word.start)
                  }
                >
                  {word.text}
                </span>
              );
            })}
          </p>
        </div>
      ))}
    </div>
  );
});

export function TranscriptPanel({
  transcript,
  currentTime,
  clones,
  defaultVoiceId,
  transcribing = false,
  error = null,
  hasClip = false,
  progress = "",
  onSeek,
  onDeleteRange,
  onRevoice,
  onTranscribe,
  onApplyTranscript,
}: {
  transcript: Transcript | null;
  currentTime: number;
  clones: ClonedVoice[];
  defaultVoiceId: string;
  transcribing?: boolean;
  error?: string | null;
  hasClip?: boolean;
  progress?: string;
  onSeek: (t: number) => void;
  onDeleteRange: (start: number, end: number) => void;
  onRevoice: (index: number, text: string, voiceId: string) => Promise<void> | void;
  onTranscribe?: () => void;
  onApplyTranscript?: (next: Transcript) => void;
}) {
  const words = transcript?.words ?? [];
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [voiceId, setVoiceId] = useState(defaultVoiceId);
  const [busy, setBusy] = useState(false);
  const [editingSpeaker, setEditingSpeaker] = useState<number | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState("");
  const [followPaused, setFollowPaused] = useState(false);

  const selected = useMemo(() => {
    if (from === null || to === null || !words.length) return [];
    const a = Math.min(from, to);
    const b = Math.max(from, to);
    return words.filter((_, i) => i >= a && i <= b);
  }, [from, to, words]);

  const single = from !== null && to !== null && from === to ? from : null;
  const voices = [
    ...clones.map((c) => ({ id: c.id, name: c.name, hint: "Клон" })),
    ...TTS_VOICES.map((v) => ({ id: v.id, name: v.name, hint: v.hint })),
  ];
  const preferred = clones[0]?.id ?? defaultVoiceId;
  const syntheticCount = useMemo(() => words.filter((w) => w.synthetic).length, [words]);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const currentElRef = useRef<Element | null>(null);
  const lastIndexRef = useRef(-1);
  const followRef = useRef(true);
  const ignoreScrollRef = useRef(false);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fromRef = useRef(from);
  const toRef = useRef(to);
  fromRef.current = from;
  toRef.current = to;

  const setBodyNode = useCallback((node: HTMLDivElement | null) => {
    bodyRef.current = node;
  }, []);

  function pauseFollow() {
    if (ignoreScrollRef.current) return;
    if (followRef.current) {
      followRef.current = false;
      setFollowPaused(true);
    }
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      resumeFollow(true);
    }, FOLLOW_RESUME_MS);
  }

  function resumeFollow(scroll = true) {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
    followRef.current = true;
    setFollowPaused(false);
    if (scroll) scrollCurrentIntoView(currentElRef.current);
  }

  function scrollCurrentIntoView(el: Element | null) {
    if (!el || !followRef.current) return;
    ignoreScrollRef.current = true;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    requestAnimationFrame(() => {
      ignoreScrollRef.current = false;
    });
  }

  useEffect(() => {
    const root = bodyRef.current;
    const scroller = root?.closest("[data-studio-scroll]") ?? root?.closest(".overflow-y-auto") ?? root;
    if (!scroller) return;
    const opts: AddEventListenerOptions = { passive: true };
    scroller.addEventListener("scroll", pauseFollow, opts);
    scroller.addEventListener("touchstart", pauseFollow, opts);
    scroller.addEventListener("wheel", pauseFollow, opts);
    return () => {
      scroller.removeEventListener("scroll", pauseFollow);
      scroller.removeEventListener("touchstart", pauseFollow);
      scroller.removeEventListener("wheel", pauseFollow);
    };
  }, [transcript]);

  useEffect(() => {
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const index = wordIndexAtTime(words, currentTime);
    if (index === lastIndexRef.current && currentElRef.current?.classList.contains("is-current")) return;
    lastIndexRef.current = index;
    const el = applyCurrentWordClass(bodyRef.current, index, currentElRef.current);
    currentElRef.current = el;
    if (followRef.current) scrollCurrentIntoView(el);
  }, [currentTime, words]);

  const tapWord = useCallback((i: number, word: TranscriptWord) => {
    onSeek(word.start);
    const curFrom = fromRef.current;
    const curTo = toRef.current;
    if (curFrom === null || (curFrom !== null && curTo !== null && curFrom === curTo && curFrom !== i)) {
      setFrom(i);
      setTo(i);
      setDraft(word.text);
      setVoiceId(preferred);
      return;
    }
    if (curFrom === i && curTo === i) {
      return;
    }
    setTo(i);
  }, [onSeek, preferred]);

  const startEditSpeaker = useCallback((id: number) => {
    setEditingSpeaker(id);
    setSpeakerDraft(speakerLabel(id, transcript?.speakers, speakerIds(words)));
  }, [transcript, words]);

  const cancelEditSpeaker = useCallback(() => setEditingSpeaker(null), []);

  const commitSpeaker = useCallback((id: number) => {
    if (!transcript || !onApplyTranscript) {
      setEditingSpeaker(null);
      return;
    }
    onApplyTranscript(renameSpeaker(transcript, id, speakerDraft));
    setEditingSpeaker(null);
  }, [transcript, onApplyTranscript, speakerDraft]);

  if (!transcript && !hasClip && !transcribing && !error) return null;

  async function exportText(kind: "txt" | "srt" | "vtt" | "docx") {
    if (!transcript) return;
    if (kind === "docx") {
      const bytes = toDocxBlob(transcript);
      await downloadBlob(bytes, "sonara-transcript.docx");
      toast.success("Документ сохранён — можно отправить через «Поделиться»");
      return;
    }
    const body = kind === "srt" ? toSrt(transcript) : kind === "vtt" ? toVtt(transcript) : toPlainText(transcript);
    if (!body.trim()) {
      toast.error("Нет текста для экспорта");
      return;
    }
    const name =
      kind === "srt" ? "sonara-transcript.srt" : kind === "vtt" ? "sonara-transcript.vtt" : "sonara-transcript.txt";
    const mime =
      kind === "srt"
        ? "application/x-subrip"
        : kind === "vtt"
          ? "text/vtt;charset=utf-8"
          : "text/plain;charset=utf-8";
    await downloadBlob(new Blob([body], { type: mime }), name);
    toast.success("Файл сохранён — можно отправить через «Поделиться»");
  }

  function cutSelected() {
    const range = rangeFromWords(selected);
    if (!range || range.end - range.start < 0.02) {
      toast.error("Выделите слова, чтобы вырезать фрагмент");
      return;
    }
    onDeleteRange(range.start, range.end);
    setFrom(null);
    setTo(null);
  }

  async function revoice() {
    if (single === null) return;
    const text = draft.trim();
    if (!text) {
      toast.error("Введите исправленное слово");
      return;
    }
    setBusy(true);
    try {
      await onRevoice(single, text, voiceId || preferred);
      setFrom(null);
      setTo(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-4 rounded-2xl bg-card p-4 shadow-border">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-display text-base text-foreground">Расшифровка</p>
        <div className="flex flex-wrap gap-1">
          {onTranscribe ? (
            <Button size="sm" variant="outline" disabled={transcribing} onClick={() => onTranscribe()}>
              {transcribing ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              {transcribing ? "Расшифровываю…" : transcript ? "Перерасшифровать" : "Расшифровать"}
            </Button>
          ) : null}
          {transcript ? (
            <>
              <Button size="sm" variant="outline" onClick={() => void exportText("txt")}>
                <FileDown />
                TXT
              </Button>
              <Button size="sm" variant="outline" onClick={() => void exportText("srt")}>
                <FileDown />
                SRT
              </Button>
              <Button size="sm" variant="outline" onClick={() => void exportText("vtt")}>
                <FileDown />
                VTT
              </Button>
              <Button size="sm" variant="outline" onClick={() => void exportText("docx")}>
                <FileDown />
                DOCX
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {error ? <p className="mb-2 text-sm text-destructive">{error}</p> : null}
      {transcribing && progress ? (
        <p className="mb-2 text-xs text-muted-foreground">{progress}</p>
      ) : null}
      {transcript && onApplyTranscript && !transcribing ? (
        <div className="mb-3">
          <ProofPanel
            text={toPlainText(transcript)}
            transcript={transcript}
            onApplyTranscript={onApplyTranscript}
          />
        </div>
      ) : null}
      {followPaused && words.length ? (
        <div className="mb-2">
          <Button size="sm" variant="outline" onClick={() => resumeFollow(true)}>
            <LocateFixed />
            К текущему слову
          </Button>
        </div>
      ) : null}
      {!transcript && !transcribing ? (
        <p className="text-sm text-muted-foreground">
          У этой записи ещё нет расшифровки. Нажмите «Расшифровать», чтобы получить текст с таймкодами.
        </p>
      ) : transcribing && !transcript ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          Расшифровываю запись…
        </p>
      ) : words.length ? (
        <WordList
          words={words}
          speakers={transcript?.speakers}
          from={from}
          to={to}
          editingSpeaker={editingSpeaker}
          speakerDraft={speakerDraft}
          onSpeakerDraft={setSpeakerDraft}
          onStartEditSpeaker={startEditSpeaker}
          onCommitSpeaker={commitSpeaker}
          onCancelEditSpeaker={cancelEditSpeaker}
          onTapWord={tapWord}
          bodyRef={setBodyNode}
        />
      ) : transcript ? (
        <p className="text-sm text-foreground">{transcript.text || "Речь не распознана"}</p>
      ) : null}
      {syntheticCount > 0 ? (
        <p className="mt-2 text-2xs text-[#c45c4a]">
          Волнистой чертой отмечены слова, которые звучат синтетически — их переозвучили через TTS.
        </p>
      ) : null}
      {single !== null ? (
        <div className="mt-3 grid gap-2 rounded-xl bg-elevated p-3">
          <p className="text-2xs text-muted-foreground">
            Исправленное слово синтезируется и вклеивается на место старого. Звук будет синтетическим.
          </p>
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 80))}
            aria-label="Исправленное слово"
          />
          <label className="grid gap-1 text-2xs text-muted-foreground">
            Голос
            <select
              className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              aria-label="Голос для переозвучки"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} — {v.hint}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void revoice()}>
              <AudioLines />
              {busy ? "Синтез…" : "Переозвучить"}
            </Button>
            <Button size="sm" variant="outline" onClick={cutSelected}>
              <Trash2 />
              Удалить
            </Button>
          </div>
        </div>
      ) : selected.length > 0 ? (
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-2xs text-muted-foreground">
            {selected.map((w) => w.text).join(" ")} · {formatTime(rangeFromWords(selected)?.start ?? 0)}–
            {formatTime(rangeFromWords(selected)?.end ?? 0)}
          </p>
          <Button size="sm" variant="outline" onClick={cutSelected}>
            <Trash2 />
            Удалить
          </Button>
        </div>
      ) : words.length ? (
        <p className="mt-2 text-2xs text-muted-foreground">
          Нажмите на слово, чтобы перейти по волне. Второе нажатие выделяет фрагмент. Одно слово можно исправить и
          переозвучить.
        </p>
      ) : null}
    </section>
  );
}
