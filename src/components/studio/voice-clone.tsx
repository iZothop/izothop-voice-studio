"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardPaste, ExternalLink, Mic, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getClip } from "@/lib/audio/library";
import { createCustomVoice, deleteCustomVoice, synthesizeSpeech } from "@/lib/voice/api";
import {
  extractVoiceId,
  onReturnFromConsole,
  openXaiConsole,
  readClipboardText,
} from "@/lib/native/xai-console";
import {
  MAX_REFERENCE_SECONDS,
  MIN_REFERENCE_SECONDS,
  audioBufferToReferenceWav,
  blobToBase64,
} from "@/lib/voice/reference";
import { useStudioStore } from "@/store/studio-store";
import { cn } from "@/lib/utils";

const READ_ALOUD =
  "Это мой голос. Я говорю спокойно, как в обычном разговоре, и делаю небольшие паузы. Студия запомнит тембр и потом будет читать любой текст мной. Один, два, три, четыре, пять. Теперь чуть мягче — и снова уверенно, в полный голос. Если текст кончился, расскажите, что вокруг, пока не наберётся около минуты.";

type LiveRec = {
  ctx: AudioContext;
  stream: MediaStream;
  proc: ScriptProcessorNode;
  source: MediaStreamAudioSourceNode;
  mute: GainNode;
  chunks: Float32Array[];
  started: number;
};

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function VoiceClone({
  language,
  onSampleReady,
}: {
  language: "ru" | "en";
  onSampleReady?: (payload: { blob: Blob; name: string }) => void;
}) {
  const voiceId = useStudioStore((s) => s.ttsVoiceId);
  const setTtsVoiceId = useStudioStore((s) => s.setTtsVoiceId);
  const clones = useStudioStore((s) => s.clones);
  const addClone = useStudioStore((s) => s.addClone);
  const removeClone = useStudioStore((s) => s.removeClone);
  const activeId = useStudioStore((s) => s.activeId);
  const activeName = useStudioStore((s) => s.clips.find((c) => c.id === s.activeId)?.name ?? null);

  const [phase, setPhase] = useState<"idle" | "rec" | "ready">("idle");
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const [sample, setSample] = useState<{ blob: Blob; seconds: number } | null>(null);
  const [name, setName] = useState("Мой голос");
  const [ownVoice, setOwnVoice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shaping, setShaping] = useState(false);
  const [found, setFound] = useState<{ id: string; name: string } | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [consoleNote, setConsoleNote] = useState("");
  const returnCleanup = useRef<null | (() => void)>(null);

  useEffect(() => {
    const shot = typeof document !== "undefined" ? document.documentElement.dataset.sonaraShot : "";
    if (shot === "console-found") setFound({ id: "nlbqfwie", name: "Мой голос" });
    if (shot === "console-gated") {
      setConsoleNote(
        "Клонирование голоса не включено в аккаунте xAI. Создайте голос в консоли xAI и вернитесь — iZothop Voice Studio подхватит Voice ID из буфера.",
      );
    }
    return () => returnCleanup.current?.();
  }, []);

  async function checkVoice(id: string, label: string) {
    setChecking(id);
    try {
      const res = await synthesizeSpeech({
        data: { text: "Привет! Это мой голос в iZothop Voice Studio.", voiceId: id, language },
      });
      if (!res.ok) {
        toast.error(`Голос «${label}» сохранён, но проверка не прошла: ${res.error}`);
        return;
      }
      try {
        const bin = atob(res.audio);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: res.mime }));
        const a = new Audio(url);
        a.onended = () => URL.revokeObjectURL(url);
        void a.play();
      } catch {
        /* playback is optional */
      }
      toast.success(`Голос «${label}» работает — синтез через него прошёл`);
    } finally {
      setChecking(null);
    }
  }

  async function pickFromClipboard(auto: boolean) {
    const raw = await readClipboardText();
    const id = extractVoiceId(raw);
    if (!id) {
      if (!auto) toast.error("В буфере нет Voice ID. В консоли: ⋮ на карточке голоса → Copy Voice ID");
      else toast.message("Voice ID в буфере не найден. Скопируйте его в консоли и нажмите «Вставить ID из буфера».");
      return;
    }
    if (clones.some((c) => c.id === id)) {
      setTtsVoiceId(id);
      toast.message("Этот голос уже в списке — выбрал его");
      return;
    }
    setFound({ id, name: "Мой голос" });
  }

  async function openConsole() {
    returnCleanup.current?.();
    returnCleanup.current = await onReturnFromConsole(() => {
      returnCleanup.current = null;
      void pickFromClipboard(true);
    });
    try {
      await openXaiConsole();
    } catch {
      returnCleanup.current?.();
      returnCleanup.current = null;
      toast.error("Не удалось открыть консоль xAI");
    }
  }

  function saveFound() {
    if (!found) return;
    const label = found.name.trim() || "Мой голос";
    const saved = addClone({ id: found.id, name: label, createdAt: Date.now() });
    if (!saved.ok) {
      toast.error(saved.error);
      return;
    }
    setTtsVoiceId(found.id);
    const id = found.id;
    setFound(null);
    setConsoleNote("");
    void checkVoice(id, label);
  }
  const [pasteOn, setPasteOn] = useState(false);
  const [pasteId, setPasteId] = useState("");
  const [pasteName, setPasteName] = useState("Мой голос");
  const [note, setNote] = useState("");

  const recRef = useRef<LiveRec | null>(null);
  const peakRef = useRef(0);
  const stopLock = useRef(false);
  const finishRef = useRef<() => void>(() => {});
  const previewRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      const rec = recRef.current;
      rec?.stream.getTracks().forEach((track) => track.stop());
      void rec?.ctx.close();
      recRef.current = null;
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== "rec") return;
    const id = window.setInterval(() => {
      const rec = recRef.current;
      if (!rec) return;
      const elapsed = (Date.now() - rec.started) / 1000;
      setSeconds(elapsed);
      setLevel(peakRef.current);
      if (elapsed >= MAX_REFERENCE_SECONDS) finishRef.current();
    }, 200);
    return () => window.clearInterval(id);
  }, [phase]);

  async function finish() {
    if (stopLock.current) return;
    const rec = recRef.current;
    if (!rec) return;
    stopLock.current = true;
    recRef.current = null;
    const elapsed = (Date.now() - rec.started) / 1000;
    rec.proc.onaudioprocess = null;
    rec.proc.disconnect();
    rec.source.disconnect();
    rec.mute.disconnect();
    rec.stream.getTracks().forEach((track) => track.stop());
    setPhase("idle");
    setLevel(0);
    setShaping(true);
    try {
      if (elapsed < MIN_REFERENCE_SECONDS || rec.chunks.length === 0) {
        toast.error("Мало речи. Нужно хотя бы 12 секунд, лучше около минуты.");
        return;
      }
      let total = 0;
      for (const chunk of rec.chunks) total += chunk.length;
      const buffer = rec.ctx.createBuffer(1, Math.max(1, total), rec.ctx.sampleRate);
      const channel = buffer.getChannelData(0);
      let offset = 0;
      for (const chunk of rec.chunks) {
        channel.set(chunk, offset);
        offset += chunk.length;
      }
      const ref = await audioBufferToReferenceWav(buffer);
      setSample(ref);
      setSeconds(ref.seconds);
      onSampleReady?.({ blob: ref.blob, name: name.trim() || "Мой голос" });
      setPhase("ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось сохранить образец");
    } finally {
      await rec.ctx.close().catch(() => {});
      stopLock.current = false;
      setShaping(false);
    }
  }

  finishRef.current = () => {
    void finish();
  };

  async function start() {
    if (recRef.current || busy) return;
    setNote("");
    setSample(null);
    setOwnVoice(false);
    const ctx = new AudioContext();
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      const chunks: Float32Array[] = [];
      proc.onaudioprocess = (event) => {
        const ch = event.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(ch));
        let peak = 0;
        for (let i = 0; i < ch.length; i += 16) {
          const amp = Math.abs(ch[i] ?? 0);
          if (amp > peak) peak = amp;
        }
        peakRef.current = peak;
      };
      source.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);
      recRef.current = { ctx, stream, proc, source, mute, chunks, started: Date.now() };
      setSeconds(0);
      setLevel(0);
      setPhase("rec");
    } catch (e) {
      await ctx.close().catch(() => {});
      const denied =
        e instanceof DOMException &&
        (e.name === "NotAllowedError" || e.name === "PermissionDeniedError");
      toast.error(denied ? "Разрешите микрофон в браузере" : "Микрофон недоступен");
    }
  }

  async function takeClip() {
    if (!activeId || busy) {
      toast.error("Сначала откройте запись длиннее 12 секунд");
      return;
    }
    setBusy(true);
    setNote("");
    const ctx = new AudioContext();
    try {
      const stored = await getClip(activeId);
      if (!stored) {
        toast.error("Клип не найден");
        return;
      }
      const audio = await ctx.decodeAudioData(await stored.blob.arrayBuffer());
      const ref = await audioBufferToReferenceWav(audio);
      setSample(ref);
      setSeconds(ref.seconds);
      setPhase("ready");
      setOwnVoice(false);
      if (audio.duration > MAX_REFERENCE_SECONDS) toast.message("Взяты первые 75 секунд");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Не удалось взять клип");
    } finally {
      await ctx.close().catch(() => {});
      setBusy(false);
    }
  }

  function preview() {
    if (!sample) return;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    const url = URL.createObjectURL(sample.blob);
    previewRef.current = url;
    void new Audio(url).play();
  }

  function discard() {
    setSample(null);
    setPhase("idle");
    setOwnVoice(false);
    setSeconds(0);
  }

  async function createVoice() {
    if (!sample || busy) return;
    if (!ownVoice) {
      toast.error("Подтвердите, что это ваш голос");
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const audioBase64 = await blobToBase64(sample.blob);
      const res = await createCustomVoice({
        data: {
          audioBase64,
          name: name.trim() || "Мой голос",
          language,
        },
      });
      if (!res.ok) {
        setNote(res.error);
        if (res.code === "gated" || res.code === "region") {
          setPasteOn(true);
          setConsoleNote(
            "Через API клонирование закрыто. Создайте голос в консоли xAI кнопкой ниже и вернитесь — iZothop Voice Studio подхватит Voice ID из буфера.",
          );
        }
        toast.error(res.error);
        return;
      }
      const saved = addClone({
        id: res.voiceId,
        name: res.name || name.trim() || "Мой голос",
        createdAt: Date.now(),
      });
      if (!saved.ok) {
        toast.error(saved.error);
        return;
      }
      discard();
      toast.success("Голос готов — введите текст и синтезируйте");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Сбой создания голоса");
    } finally {
      setBusy(false);
    }
  }

  function savePasted() {
    const saved = addClone({
      id: pasteId,
      name: pasteName,
      createdAt: Date.now(),
    });
    if (!saved.ok) {
      toast.error(saved.error);
      return;
    }
    const id = pasteId.trim().toLowerCase();
    const label = pasteName.trim() || "Мой голос";
    setPasteId("");
    setPasteOn(false);
    setTtsVoiceId(id);
    void checkVoice(id, label);
  }

  async function drop(id: string, label: string) {
    try {
      const res = await deleteCustomVoice({ data: { voiceId: id } });
      removeClone(id);
      if (!res.ok) toast.message("Убран из студии. В кабинете xAI он может остаться.");
      else toast.success(`«${label}» удалён`);
    } catch {
      removeClone(id);
      toast.message("Убран из студии. В кабинете xAI он может остаться.");
    }
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-border">
      <p className="font-display text-lg text-foreground">Свой голос</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Запишите около минуты — студия будет читать текст этим тембром.
      </p>

      {clones.length > 0 ? (
        <ul className="mt-3 grid gap-2">
          {clones.map((clone) => {
            const on = voiceId === clone.id;
            return (
              <li key={clone.id} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTtsVoiceId(clone.id)}
                  className={cn(
                    "flex min-h-11 min-w-0 flex-1 items-center justify-between rounded-xl border px-3 text-left",
                    on ? "border-primary bg-elevated" : "border-border bg-background",
                  )}
                >
                  <span className="truncate text-sm font-medium text-foreground">{clone.name}</span>
                  <span className="text-2xs uppercase tracking-logo text-muted-foreground">
                    {on ? "выбран" : "свой"}
                  </span>
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Удалить ${clone.name}`}
                  onClick={() => void drop(clone.id, clone.name)}
                >
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {phase === "rec" ? (
        <div className="mt-3 grid gap-3">
          <p className="max-h-40 overflow-y-auto text-sm text-foreground">{READ_ALOUD}</p>
          <div className="flex items-center justify-between font-mono text-xs tabular-nums text-muted-foreground">
            <span>{clock(seconds)}</span>
            <span>до {clock(MAX_REFERENCE_SECONDS)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
            <div
              className="h-full bg-meter"
              style={{ width: `${Math.min(100, Math.round(level * 160))}%` }}
            />
          </div>
          <Button variant="rec" onClick={() => void finish()}>
            <Square />
            Стоп
          </Button>
        </div>
      ) : null}

      {phase === "ready" && sample ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm text-foreground">Образец {clock(sample.seconds)}</p>
          <Input
            value={name}
            maxLength={48}
            aria-label="Название голоса"
            onChange={(e) => setName(e.target.value)}
          />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-foreground">Это мой голос</p>
              <p className="text-2xs text-muted-foreground">Чужой тембр без согласия не берём</p>
            </div>
            <Switch
              checked={ownVoice}
              onCheckedChange={setOwnVoice}
              aria-label="Это мой голос"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={preview}>
              Прослушать
            </Button>
            <Button variant="ghost" onClick={discard}>
              Заново
            </Button>
          </div>
          <Button onClick={() => void createVoice()} disabled={busy || !ownVoice}>
            <Mic />
            {busy ? "Создаю голос…" : "Создать голос"}
          </Button>
          {note ? <p className="text-sm text-destructive">{note}</p> : null}
        </div>
      ) : null}

      {phase === "idle" ? (
        <div className="mt-3 grid gap-2">
          <Button variant="rec" onClick={() => void start()} disabled={busy || shaping}>
            <Mic />
            {shaping ? "Готовлю образец…" : "Записать образец"}
          </Button>
          <Button
            variant="secondary"
            className="overflow-hidden"
            onClick={() => void takeClip()}
            disabled={busy || shaping || !activeId}
          >
            <span className="truncate">
              {activeName ? `Клип · ${activeName}` : "Взять открытый клип"}
            </span>
          </Button>
        </div>
      ) : null}

      <div className="mt-3 grid gap-2 rounded-xl border border-border bg-background p-3" data-testid="xai-console">
        <p className="text-sm font-medium text-foreground">Голос из консоли xAI</p>
        {consoleNote ? <p className="text-xs text-destructive">{consoleNote}</p> : null}
        <Button variant="outline" onClick={() => void openConsole()}>
          <ExternalLink />
          Создать голос в xAI
        </Button>
        <Button variant="secondary" onClick={() => void pickFromClipboard(false)}>
          <ClipboardPaste />
          Вставить ID из буфера
        </Button>
        <p className="text-2xs text-muted-foreground">В консоли: ⋮ на карточке голоса → Copy Voice ID</p>
        {found ? (
          <div className="grid gap-2 rounded-lg bg-elevated p-3" role="dialog" aria-label="Найден Voice ID">
            <p className="text-sm text-foreground">
              Найден Voice ID <span className="font-mono">{found.id}</span> — сохранить как «{found.name.trim() || "Мой голос"}»?
            </p>
            <Input
              value={found.name}
              maxLength={48}
              aria-label="Имя голоса"
              onChange={(e) => setFound({ ...found, name: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={saveFound}>Сохранить</Button>
              <Button variant="ghost" onClick={() => setFound(null)}>
                Отмена
              </Button>
            </div>
          </div>
        ) : null}
        {checking ? <p className="text-xs text-muted-foreground">Проверяю голос коротким синтезом…</p> : null}
      </div>

      <button
        type="button"
        className="mt-3 min-h-11 text-left text-xs text-muted-foreground"
        onClick={() => setPasteOn((v) => !v)}
      >
        Уже есть ID из консоли xAI
      </button>
      {pasteOn ? (
        <div className="mt-2 grid gap-2">
          <Input
            value={pasteName}
            maxLength={48}
            aria-label="Имя готового голоса"
            placeholder="Имя"
            onChange={(e) => setPasteName(e.target.value)}
          />
          <Input
            value={pasteId}
            maxLength={8}
            aria-label="ID голоса"
            placeholder="8 символов"
            className="font-mono"
            onChange={(e) => setPasteId(e.target.value.toLowerCase())}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <Button variant="outline" onClick={savePasted}>
            Подключить
          </Button>
        </div>
      ) : null}
    </section>
  );
}
