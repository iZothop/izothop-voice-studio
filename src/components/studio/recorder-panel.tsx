"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AudioLines, Flag, Pause, Play, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { Waveform, Spectrum } from "./visualizer";
import { getEngine } from "@/lib/audio/engine";
import { listMics, type MicInfo } from "@/lib/audio/capture";
import { isNativeRecordAvailable } from "@/lib/audio/native-capture";
import { encodeAudio, encodeWav } from "@/lib/audio/encode";
import { fadeBuffer, spliceBuffer, trimSilenceWithOffset } from "@/lib/audio/dsp";
import { fromSeconds, shiftMarkers } from "@/lib/audio/markers";
import type { Marker } from "@/lib/audio/types";
import { formatLufs, formatTruePeak, measureLoudness, normalizeLoudness } from "@/lib/audio/lufs";
import { getMusicBed } from "@/lib/audio/music-bed";
import { mixWithDuck } from "@/lib/audio/ducking";
import { formatTime, cn } from "@/lib/utils";
import { useStudioStore } from "@/store/studio-store";
import type { ExportFormat } from "@/lib/audio/types";
import {
  applyInputMode,
  formatTakeName,
  FORMAT_OPTIONS,
  REOPEN_KEYS,
  type BitDepth,
  type Bitrate,
  type CaptureFormat,
  type HpfHz,
  type MonitorPath,
  type RecordSettings,
} from "@/lib/audio/record-settings";

type Phase = "idle" | "preview" | "countdown" | "wait" | "rec" | "review";

type Take = {
  blob: Blob;
  buffer: AudioBuffer;
  mime: string;
  markers: number[];
};

function Chip({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "h-9 shrink-0 rounded-full border px-3 text-xs transition-colors duration-150",
        active
          ? "border-border bg-secondary text-foreground"
          : "border-border bg-elevated text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <Label className="text-foreground">{label}</Label>
        {hint ? <p className="text-2xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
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
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <Label>{label}</Label>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {format
            ? format(value)
            : `${Number.isInteger(step) ? value : value.toFixed(2)}${unit ?? ""}`}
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

function peakDb(peak: number): string {
  if (peak <= 1e-8) return "−∞";
  const db = 20 * Math.log10(peak);
  const sign = db >= 0 ? "" : "−";
  return `${sign}${Math.abs(db).toFixed(1)}`;
}

function RecMeters() {
  const bar = useRef<HTMLDivElement>(null);
  const hold = useRef<HTMLDivElement>(null);
  const clip = useRef<HTMLSpanElement>(null);
  const lufs = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const m = getEngine().inputMeters();
      if (bar.current) {
        const h = Math.min(1, m.peak * 1.15);
        bar.current.style.transform = `scaleY(${h})`;
        bar.current.style.backgroundColor =
          m.peak >= 0.89 ? "#c45c4a" : m.peak < 0.02 ? "#7d9b86" : "#c9cfd8";
      }
      if (hold.current) hold.current.style.bottom = `${Math.min(100, m.hold * 100)}%`;
      if (clip.current) {
        clip.current.textContent = m.peak >= 0.89 ? "CLIP" : `${peakDb(m.peak)} дБ`;
        clip.current.className =
          m.peak >= 0.89
            ? "font-mono text-2xs text-record"
            : "font-mono text-2xs text-muted-foreground";
      }
      if (lufs.current) {
        lufs.current.textContent = `${m.lufs.toFixed(1)} LUFS`;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="flex h-24 items-stretch gap-2">
      <div className="relative h-full w-3 overflow-hidden rounded-full bg-elevated">
        <div
          ref={bar}
          className="absolute inset-x-0 bottom-0 h-full origin-bottom rounded-full bg-meter"
          style={{ transform: "scaleY(0)" }}
        />
        <div
          ref={hold}
          className="absolute inset-x-0 h-0.5 bg-foreground"
          style={{ bottom: 0 }}
        />
      </div>
      <div className="flex w-14 flex-col justify-between py-0.5">
        <span ref={clip} className="font-mono text-2xs text-muted-foreground">
          пик
        </span>
        <span ref={lufs} className="font-mono text-2xs text-muted-foreground">
          — LUFS
        </span>
      </div>
    </div>
  );
}

function LevelWarning({ active }: { active: boolean }) {
  const label = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!active) {
      if (label.current) {
        label.current.textContent = "";
        label.current.dataset.state = "off";
      }
      return;
    }
    const shot = document.documentElement.dataset.sonaraShot ?? "";
    if (shot === "meters-quiet" || shot === "meters-clip") {
      if (label.current) {
        const quiet = shot === "meters-quiet";
        label.current.textContent = quiet
          ? "Тихо — ближе к микрофону"
          : "Клиппинг — отодвиньтесь или говорите тише";
        label.current.dataset.state = quiet ? "quiet" : "clip";
        label.current.className = quiet
          ? "mt-2 rounded-xl px-3 py-1.5 text-xs font-medium bg-[#7d9b86]/20 text-foreground"
          : "mt-2 rounded-xl px-3 py-1.5 text-xs font-medium bg-[#c45c4a]/15 text-[#c45c4a]";
      }
      return;
    }
    let raf = 0;
    let quietSince = 0;
    let clipUntil = 0;
    const started = performance.now();
    const loop = (now: number) => {
      const m = getEngine().inputMeters();
      let state: "ok" | "quiet" | "clip" = "ok";
      let text = "Уровень в норме";
      if (m.peak >= 0.89 || m.clip) {
        clipUntil = now + 1200;
      }
      if (now < clipUntil) {
        state = "clip";
        text = "Клиппинг — отодвиньтесь или говорите тише";
      } else if (now - started > 500) {
        if (m.peak < 0.02) {
          if (!quietSince) quietSince = now;
          if (now - quietSince > 700) {
            state = "quiet";
            text = "Тихо — ближе к микрофону";
          }
        } else {
          quietSince = 0;
        }
      }
      if (label.current) {
        label.current.textContent = text;
        label.current.dataset.state = state;
        label.current.className = cn(
          "mt-2 rounded-xl px-3 py-1.5 text-xs font-medium",
          state === "clip" && "bg-[#c45c4a]/15 text-[#c45c4a]",
          state === "quiet" && "bg-[#7d9b86]/20 text-foreground",
          state === "ok" && "bg-transparent text-muted-foreground",
        );
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  const shot = typeof document !== "undefined" ? document.documentElement.dataset.sonaraShot ?? "" : "";
  const force = shot === "meters-quiet" || shot === "meters-clip";
  if (!active && !force) return null;
  return <p ref={label} className="mt-2 px-1 text-xs text-muted-foreground" data-sonara="level-warning" />;
}

function buzz(on: boolean, ms = 18) {
  if (on && typeof navigator !== "undefined" && navigator.vibrate) {
    navigator.vibrate(ms);
  }
}

async function encodeTake(
  buffer: AudioBuffer,
  rec: RecordSettings,
  fallback?: Blob,
) {
  const processed = rec.autoTrim || rec.autoNormalize || rec.takeFade > 0 || rec.punchIn;
  if (
    !processed &&
    rec.format !== "wav" &&
    rec.format !== "mp3" &&
    fallback &&
    fallback.size > 64
  ) {
    return { blob: fallback, mime: fallback.type || "audio/webm" };
  }
  try {
    const encoded = await encodeAudio(buffer, rec.format as ExportFormat, {
      bitDepth: rec.bitDepth,
      bitrate: rec.bitrate,
    });
    return { blob: encoded.blob, mime: encoded.mime };
  } catch {
    return { blob: encodeWav(buffer, rec.bitDepth), mime: "audio/wav" };
  }
}

export function RecorderPanel({
  onCaptured,
  onGoStudio,
}: {
  onCaptured: (result: {
    blob: Blob;
    buffer: AudioBuffer;
    mime: string;
    name: string;
    notes?: string;
    goStudio: boolean;
    markers?: Marker[];
  }) => void | Promise<void>;
  onGoStudio?: () => void;
}) {
  const rec = useStudioStore((s) => s.record);
  const setRecord = useStudioStore((s) => s.setRecord);
  const bumpTake = useStudioStore((s) => s.bumpTake);

  const [phase, setPhase] = useState<Phase>("idle");
  const [count, setCount] = useState(3);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mics, setMics] = useState<MicInfo[]>([]);
  const [take, setTake] = useState<Take | null>(null);
  const [notes, setNotes] = useState("");
  const [, setMarkerTick] = useState(0);
  const [calibrating, setCalibrating] = useState(false);
  const hadSignal = useRef(false);
  const quietFor = useRef(0);
  const lastTick = useRef(performance.now());
  const abort = useRef(false);
  const finishing = useRef(false);
  const punchAt = useRef(0);
  const finishRef = useRef<() => Promise<void>>(async () => {});
  const cancelRef = useRef<() => Promise<void>>(async () => {});
  const [nativeRec, setNativeRec] = useState(false);

  const live = phase === "preview" || phase === "wait" || phase === "rec" || phase === "countdown";
  const capturing = phase === "rec";

  useEffect(() => {
    void isNativeRecordAvailable().then(setNativeRec);
    const engine = getEngine();
    engine.setOnNativeStop((ev) => {
      if (ev.reason === "user") return;
      if (ev.wasCapturing) void finishRef.current();
      else void cancelRef.current();
    });
    return () => engine.setOnNativeStop(null);
  }, []);

  useEffect(() => {
    let dead = false;
    void (async () => {
      if (!(await isNativeRecordAvailable())) return;
      try {
        const { SonaraRecord } = await import("@/lib/native/sonara-record");
        const launch = await SonaraRecord.consumeLaunch();
        if (dead) return;
        if (!launch.startRecord && !launch.capturing && !launch.running) return;
        const ok = await getEngine().attachNativeLaunch(rec, launch);
        if (dead || !ok) return;
        if (getEngine().isCapturing()) {
          setPhase("rec");
          setElapsed(getEngine().recordElapsed());
        } else if (getEngine().isInputOpen()) {
          getEngine().beginCapture(rec);
          setPhase("rec");
        }
      } catch {
        /* permission or service not ready */
      }
    })();
    return () => {
      dead = true;
    };
    // settings snapshot at mount is enough for a widget launch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function patch(p: Partial<RecordSettings>) {
    const next = { ...rec, ...p };
    setRecord(p);
    const engine = getEngine();
    if (!engine.isInputOpen()) return;
    const reopen = REOPEN_KEYS.some((k) => k in p);
    if (reopen && !engine.isCapturing()) {
      void engine.openInput(next).catch(() => {});
    } else {
      engine.applyRecordLive(next);
    }
  }

  useEffect(() => {
    void listMics().then(setMics);
  }, []);

  useEffect(() => {
    if (phase !== "rec" && phase !== "wait") return;
    const id = setInterval(() => {
      const engine = getEngine();
      const now = performance.now();
      const dt = (now - lastTick.current) / 1000;
      lastTick.current = now;
      setElapsed(engine.recordElapsed());
      const peak = engine.inputMeters().peak;
      if (phase === "wait") {
        if (peak >= rec.vadThreshold) {
          engine.beginCapture(rec);
          startBedIfAny(0);
          setPhase("rec");
          hadSignal.current = true;
          quietFor.current = 0;
          buzz(rec.haptic, 22);
        }
        return;
      }
      if (peak >= rec.vadThreshold) {
        hadSignal.current = true;
        quietFor.current = 0;
      } else if (hadSignal.current && rec.autoStopSilence && !engine.isRecordPaused()) {
        quietFor.current += dt;
        if (quietFor.current >= rec.silenceSeconds) {
          void finishTake();
        }
      }
      if (rec.maxDuration > 0 && engine.recordElapsed() >= rec.maxDuration) {
        void finishTake();
      }
    }, 80);
    return () => clearInterval(id);
  }, [phase, rec]);

  async function ensureInput() {
    const engine = getEngine();
    if (!engine.isInputOpen()) {
      await engine.openInput(rec);
      const listed = await listMics();
      setMics(listed);
    } else {
      engine.applyRecordLive(rec);
    }
  }

  async function startPreview() {
    setError(null);
    setBusy(true);
    try {
      await ensureInput();
      setPhase("preview");
    } catch (e) {
      setError(
        e instanceof Error && e.name === "NotAllowedError"
          ? "Нужен доступ к микрофону"
          : "Не удалось открыть микрофон",
      );
    } finally {
      setBusy(false);
    }
  }

  async function armRecord() {
    setError(null);
    setBusy(true);
    abort.current = false;
    hadSignal.current = false;
    quietFor.current = 0;
    lastTick.current = performance.now();
    try {
      await ensureInput();
      const engine = getEngine();
      if (rec.countdown) {
        setPhase("countdown");
        setCount(3);
        if (rec.metronome) engine.startClicks(rec.bpm);
        for (let n = 3; n >= 1; n--) {
          if (abort.current) return;
          setCount(n);
          buzz(rec.haptic, 12);
          await new Promise((r) => setTimeout(r, 700));
        }
        if (!rec.metronome) engine.stopClicks();
      }
      if (abort.current) return;
      punchAt.current =
        rec.punchIn && engine.buffer
          ? engine.status === "paused" || engine.status === "playing"
            ? engine.currentTime()
            : engine.buffer.duration
          : 0;
      if (rec.vad) {
        setPhase("wait");
        setElapsed(0);
      } else {
        engine.beginCapture(rec);
        startBedIfAny(0);
        setPhase("rec");
        setElapsed(0);
        buzz(rec.haptic, 24);
      }
    } catch (e) {
      setError(
        e instanceof Error && e.name === "NotAllowedError"
          ? "Нужен доступ к микрофону"
          : "Не удалось начать запись",
      );
      setPhase("idle");
    } finally {
      setBusy(false);
    }
  }

  function startBedIfAny(offset = 0) {
    const bed = getMusicBed();
    if (!bed) return;
    const duck = useStudioStore.getState().duck;
    getEngine().startBedPlayback(bed.buffer, duck.musicGain, offset);
  }

  function togglePause() {
    const engine = getEngine();
    if (engine.isRecordPaused()) {
      engine.resumeRecording();
      startBedIfAny(engine.bedPauseOffset());
    } else {
      engine.pauseRecording();
      engine.pauseBedPlayback();
    }
    buzz(rec.haptic, 12);
  }

  async function finishTake() {
    if (finishing.current) return;
    finishing.current = true;
    setBusy(true);
    try {
      if (rec.tail > 0 && getEngine().isCapturing() && !getEngine().isRecordPaused()) {
        await new Promise((r) => setTimeout(r, rec.tail * 1000));
      }
      const raw = await getEngine().stopRecording();
      let buffer = raw.buffer;
      let markShift = 0;
      if (rec.autoTrim) {
        const trimmed = trimSilenceWithOffset(buffer);
        buffer = trimmed.buffer;
        markShift += trimmed.startSec;
      }
      if (rec.takeFade > 0) buffer = fadeBuffer(buffer, rec.takeFade, rec.takeFade);
      if (rec.autoNormalize) buffer = normalizeLoudness(buffer, -16).buffer;
      const bed = getMusicBed();
      const mixOn = useStudioStore.getState().mixOnRecord;
      if (bed && mixOn) {
        buffer = mixWithDuck(buffer, bed.buffer, useStudioStore.getState().duck);
      }
      let markers = shiftMarkers(fromSeconds(raw.markers), -markShift, buffer.duration);
      const base = getEngine().buffer;
      if (rec.punchIn && base) {
        markers = shiftMarkers(markers, punchAt.current, base.duration + buffer.duration);
        buffer = spliceBuffer(base, buffer, punchAt.current);
        markers = shiftMarkers(markers, 0, buffer.duration);
      }
      const encoded = await encodeTake(buffer, rec, raw.blob);
      const next: Take = {
        blob: encoded.blob,
        buffer,
        mime: encoded.mime,
        markers: markers.map((m) => m.t),
      };
      buzz(rec.haptic, 30);
      // Always save as a new «Запись …» clip before the take can appear in the mini-player,
      // so we never leave the previous clip's name/transcript over the new audio.
      const n = bumpTake();
      const name = formatTakeName(rec.nameTemplate, n, rec.inputMode);
      await onCaptured({
        blob: next.blob,
        buffer: next.buffer,
        mime: next.mime,
        name,
        goStudio: false,
        markers: fromSeconds(next.markers, next.buffer.duration),
      });
      if (rec.skipReview) {
        setPhase("idle");
        setElapsed(0);
        return;
      }
      setTake(next);
      setNotes("");
      setPhase("review");
      setElapsed(buffer.duration);
    } catch {
      setError("Не удалось сохранить запись");
      setPhase("idle");
    } finally {
      setBusy(false);
      finishing.current = false;
    }
  }

  async function cancelOpen() {
    abort.current = true;
    getEngine().stopClicks();
    await getEngine().closeInput();
    setPhase("idle");
    setElapsed(0);
  }

  function discardTake() {
    setTake(null);
    setNotes("");
    setPhase("idle");
    setElapsed(0);
  }

  async function denoiseTake() {
    if (!take || busy) return;
    setBusy(true);
    try {
      const { denoiseBuffer } = await import("@/lib/audio/rnnoise");
      const buffer = await denoiseBuffer(take.buffer);
      const encoded = await encodeTake(buffer, rec);
      const next = { ...take, buffer, blob: encoded.blob, mime: encoded.mime };
      setTake(next);
      getEngine().loadBuffer(buffer);
      toast.success("Шум убран");
    } catch {
      toast.error("Не удалось убрать шум");
    } finally {
      setBusy(false);
    }
  }

  function commit(goStudio: boolean, again: boolean) {
    if (!take) return;
    const note = notes.trim() || undefined;
    // Already saved as «Запись …» in finishTake. Only attach review notes / switch tab.
    if (note) {
      void onCaptured({
        blob: take.blob,
        buffer: take.buffer,
        mime: take.mime,
        name: "",
        notes: note,
        goStudio: false,
        markers: fromSeconds(take.markers, take.buffer.duration),
      });
    }
    setTake(null);
    setNotes("");
    if (goStudio) onGoStudio?.();
    if (again) {
      setPhase("idle");
      void armRecord();
    } else if (!goStudio) {
      setPhase("idle");
    }
  }

  async function calibrate() {
    setCalibrating(true);
    setError(null);
    try {
      await ensureInput();
      setPhase("preview");
      const peaks: number[] = [];
      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        const id = setInterval(() => {
          peaks.push(getEngine().inputMeters().peak);
          if (performance.now() - t0 > 2800) {
            clearInterval(id);
            resolve();
          }
        }, 80);
      });
      const peak = Math.max(0.001, ...peaks);
      const target = 0.28;
      const db = Math.round((20 * Math.log10(target / peak)) * 2) / 2;
      const next = Math.max(-12, Math.min(24, rec.inputGainDb + db));
      patch({ inputGainDb: next });
      toast.success(`Вход ${next > 0 ? "+" : ""}${next.toFixed(1)} дБ`);
    } catch {
      setError("Калибровка не удалась");
    } finally {
      setCalibrating(false);
    }
  }

  finishRef.current = finishTake;
  cancelRef.current = cancelOpen;

  const statusLabel =
    phase === "countdown"
      ? String(count)
      : phase === "wait"
        ? "Жду голос"
        : phase === "preview"
          ? "Тест"
          : phase === "review"
            ? "Дубль"
            : capturing
              ? getEngine().isRecordPaused()
                ? "Пауза"
                : "Запись"
              : "Готово";

  const summary = [
    rec.inputMode === "voice" ? "Голос" : "Окружение",
    rec.channels === "mono" ? "моно" : "стерео",
    rec.sampleRate === 44100 ? "44.1" : "48",
    rec.format.toUpperCase(),
    rec.hpf ? `HPF ${rec.hpf}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-5 pb-4">
      <div>
        <p className="font-display text-lg text-foreground">Запись</p>
        <p className="text-xs text-muted-foreground">
          Вход, мониторинг и дубль — эффекты студии на файл не пишутся
        </p>
      </div>

      <div className="relative overflow-hidden rounded-2xl bg-elevated p-3 pt-4 shadow-border">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="font-mono text-xl tabular-nums text-foreground">
            {formatTime(elapsed)}
          </span>
          <span
            className={cn(
              "text-xs font-medium uppercase tracking-wider",
              phase === "rec" && !getEngine().isRecordPaused()
                ? "text-record"
                : "text-muted-foreground",
            )}
          >
            {statusLabel}
          </span>
        </div>
        {phase === "countdown" ? (
          <div className="flex h-24 items-center justify-center font-display text-6xl text-foreground">
            {count}
          </div>
        ) : (
          <div className="flex h-24 gap-3">
            <div className="min-w-0 flex-1">
              <Waveform live={live} />
            </div>
            <RecMeters />
          </div>
        )}
        <div className="mt-2 h-12 overflow-hidden rounded-xl bg-background/40">
          <Spectrum />
        </div>
        <p className="mt-2 px-1 font-mono text-2xs text-muted-foreground">{summary}</p>
        {capturing && getEngine().recordMarkers().length > 0 ? (
          <p className="mt-1 px-1 font-mono text-2xs text-muted-foreground">
            Метки: {getEngine().recordMarkers().map((t) => formatTime(t)).join(" · ")}
          </p>
        ) : null}
        <LevelWarning active={(capturing && !getEngine().isRecordPaused()) || (typeof document !== "undefined" && ["meters-quiet", "meters-clip"].includes(document.documentElement.dataset.sonaraShot ?? ""))} />
      </div>

      <div className="flex items-center justify-center gap-3">
        {phase === "review" && take ? (
          <>
            <Button
              size="icon"
              variant="secondary"
              aria-label="Прослушать дубль"
              onClick={() => {
                const engine = getEngine();
                if (engine.status === "playing") engine.pause();
                else void engine.play();
              }}
            >
              <Play className="ml-0.5" />
            </Button>
            <Button size="sm" variant="outline" onClick={discardTake}>
              Перезаписать
            </Button>
          </>
        ) : capturing ? (
          <>
            <Button
              size="icon-sm"
              variant="secondary"
              aria-label={getEngine().isRecordPaused() ? "Продолжить" : "Пауза"}
              onClick={togglePause}
              disabled={busy}
            >
              {getEngine().isRecordPaused() ? <Play className="ml-0.5" /> : <Pause />}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Метка"
              onClick={() => {
                void getEngine().addRecordMarker();
                setMarkerTick((n) => n + 1);
                buzz(rec.haptic, 10);
                toast.success("Метка");
              }}
            >
              <Flag />
            </Button>
            <button
              type="button"
              onClick={() => void finishTake()}
              disabled={busy}
              className="flex size-16 items-center justify-center rounded-full bg-record text-record-foreground shadow-border transition-transform duration-150 active:scale-[0.96]"
              aria-label="Остановить"
            >
              <Square className="size-6 fill-current" />
            </button>
          </>
        ) : phase === "wait" || phase === "countdown" || phase === "preview" ? (
          <>
            {phase === "preview" ? (
              <button
                type="button"
                onClick={() => void armRecord()}
                disabled={busy}
                className="flex size-16 items-center justify-center rounded-full bg-record text-record-foreground shadow-border transition-transform duration-150 active:scale-[0.96]"
                aria-label="Начать запись"
              >
                <span className="size-8 rounded-full bg-record-foreground" />
              </button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => void cancelOpen()} disabled={busy}>
              Отмена
            </Button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void armRecord()}
            disabled={busy}
            className="flex size-16 items-center justify-center rounded-full bg-record text-record-foreground shadow-border transition-transform duration-150 active:scale-[0.96]"
            aria-label="Начать запись"
          >
            <span className="size-8 rounded-full bg-record-foreground" />
          </button>
        )}
      </div>
      {nativeRec ? (
        <p className="text-center text-2xs text-muted-foreground">
          На телефоне запись продолжается с выключенным экраном. Остановить можно здесь или кнопкой «Стоп» в уведомлении.
        </p>
      ) : null}

      {phase === "review" && take ? (
        <section className="rounded-2xl bg-card p-4 shadow-border">
          <p className="mb-3 text-sm font-medium text-foreground">Дубль готов</p>
          <p className="mb-3 font-mono text-2xs text-muted-foreground">
            {formatTakeName(rec.nameTemplate, useStudioStore.getState().takeCount, rec.inputMode)}
            {take.markers.length
              ? ` · метки ${take.markers.map((t) => formatTime(t)).join(", ")}`
              : ""}
            {(() => {
              const m = measureLoudness(take.buffer);
              return ` · ${formatLufs(m.lufs)} · ${formatTruePeak(m.truePeakDb)}`;
            })()}
          </p>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Заметка к дублю"
            className="min-h-20"
          />
          <Button
            className="mt-3"
            variant="outline"
            disabled={busy}
            onClick={() => void denoiseTake()}
          >
            Убрать шум
          </Button>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => commit(false, false)}>
              Оставить
            </Button>
            <Button onClick={() => commit(true, false)}>В студию</Button>
            <Button variant="outline" onClick={() => commit(false, true)}>
              Сохранить и ещё
            </Button>
            <Button variant="ghost" onClick={discardTake}>
              Отменить дубль
            </Button>
          </div>
        </section>
      ) : null}

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <p className="mb-4 text-sm font-medium text-foreground">Вход</p>
        <div className="grid gap-4">
          <div className="flex flex-col gap-2">
            <Label>Микрофон</Label>
            <div className="flex gap-2">
              <select
                className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-elevated px-3 text-sm text-foreground shadow-border"
                value={rec.deviceId}
                onChange={(e) => patch({ deviceId: e.target.value })}
              >
                <option value="">По умолчанию</option>
                {mics.map((m) => (
                  <option key={m.deviceId} value={m.deviceId}>
                    {m.label}
                  </option>
                ))}
              </select>
              <Button
                size="icon"
                variant="outline"
                aria-label="Тест микрофона"
                onClick={() => void startPreview()}
                disabled={busy || live}
              >
                <AudioLines />
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Режим</Label>
            <div className="flex flex-wrap gap-2">
              <Chip
                active={rec.inputMode === "voice"}
                onClick={() => patch(applyInputMode("voice"))}
              >
                Голос
              </Chip>
              <Chip
                active={rec.inputMode === "ambient"}
                onClick={() => patch(applyInputMode("ambient"))}
              >
                Окружение
              </Chip>
              <Chip active={rec.channels === "mono"} onClick={() => patch({ channels: "mono" })}>
                Моно
              </Chip>
              <Chip
                active={rec.channels === "stereo"}
                onClick={() => patch({ channels: "stereo" })}
              >
                Стерео
              </Chip>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Сигнал</Label>
            <div className="flex flex-wrap gap-2">
              <Chip
                active={rec.sampleRate === 44100}
                onClick={() => patch({ sampleRate: 44100 })}
              >
                44.1 кГц
              </Chip>
              <Chip
                active={rec.sampleRate === 48000}
                onClick={() => patch({ sampleRate: 48000 })}
              >
                48 кГц
              </Chip>
              {rec.format === "wav" ? (
                <>
                  <Chip
                    active={rec.bitDepth === 16}
                    onClick={() => patch({ bitDepth: 16 as BitDepth })}
                  >
                    16 бит
                  </Chip>
                  <Chip
                    active={rec.bitDepth === 24}
                    onClick={() => patch({ bitDepth: 24 as BitDepth })}
                  >
                    24 бит
                  </Chip>
                </>
              ) : (
                ([96, 128, 192] as Bitrate[]).map((kbps) => (
                  <Chip
                    key={kbps}
                    active={rec.bitrate === kbps}
                    onClick={() => patch({ bitrate: kbps })}
                  >
                    {kbps}
                  </Chip>
                ))
              )}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Черновик</Label>
            <div className="flex flex-wrap gap-2">
              {FORMAT_OPTIONS.map((f) => (
                <Chip
                  key={f.id}
                  active={rec.format === f.id}
                  onClick={() => patch({ format: f.id as CaptureFormat })}
                >
                  {f.label}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <div className="mb-4 flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground">Обработка входа</p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void calibrate()}
            disabled={calibrating}
          >
            {calibrating ? "Говори…" : "Калибровка"}
          </Button>
        </div>
        <div className="grid gap-4">
          <Row label="Эхоподавление" hint="Убрать комнату с входа">
            <Switch
              checked={rec.echoCancellation}
              onCheckedChange={(echoCancellation) => patch({ echoCancellation })}
            />
          </Row>
          <Row label="Шумоподавление системы" hint="Обработка браузера, на телефоне может не работать">
            <Switch
              checked={rec.noiseSuppression}
              onCheckedChange={(noiseSuppression) => patch({ noiseSuppression })}
            />
          </Row>
          <Row label="RNNoise" hint="Свой подавитель шума, без интернета">
            <Switch checked={rec.rnnoise} onCheckedChange={(rnnoise) => patch({ rnnoise })} />
          </Row>
          <Row label="Автогейн" hint="AGC системы">
            <Switch checked={rec.autoGain} onCheckedChange={(autoGain) => patch({ autoGain })} />
          </Row>
          <Param
            label="Входной уровень"
            value={rec.inputGainDb}
            min={-12}
            max={24}
            step={0.5}
            unit=" дБ"
            onChange={(inputGainDb) => patch({ inputGainDb })}
          />
          <Row label="Лимитер входа" hint="Не клипповать пики">
            <Switch checked={rec.limiter} onCheckedChange={(limiter) => patch({ limiter })} />
          </Row>
          <Row label="Rumble" hint="Гул ниже 40 Гц">
            <Switch checked={rec.rumble} onCheckedChange={(rumble) => patch({ rumble })} />
          </Row>
          <Row label="Ветер" hint="Срез около 180 Гц">
            <Switch checked={rec.wind} onCheckedChange={(wind) => patch({ wind })} />
          </Row>
          <Row label="Инверсия фазы">
            <Switch
              checked={rec.phaseInvert}
              onCheckedChange={(phaseInvert) => patch({ phaseInvert })}
            />
          </Row>
          <Row label="Гейт входа" hint="Режет тишину на лету">
            <Switch checked={rec.gate} onCheckedChange={(gate) => patch({ gate })} />
          </Row>
          {rec.gate ? (
            <Param
              label="Порог гейта"
              value={rec.gateThreshold}
              min={0.01}
              max={0.25}
              step={0.01}
              onChange={(gateThreshold) => patch({ gateThreshold })}
            />
          ) : null}
          <div className="flex flex-col gap-2">
            <Label>Фильтр низа</Label>
            <div className="flex flex-wrap gap-2">
              {([0, 80, 120] as HpfHz[]).map((hz) => (
                <Chip key={hz} active={rec.hpf === hz} onClick={() => patch({ hpf: hz })}>
                  {hz === 0 ? "Выкл" : `${hz} Гц`}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <p className="mb-4 text-sm font-medium text-foreground">Старт</p>
        <div className="grid gap-4">
          <Row label="Отсчёт 3–2–1">
            <Switch checked={rec.countdown} onCheckedChange={(countdown) => patch({ countdown })} />
          </Row>
          <Row label="Метроном" hint="Щелчок в монитор, не пишется">
            <Switch
              checked={rec.metronome}
              onCheckedChange={(metronome) => patch({ metronome })}
            />
          </Row>
          {rec.metronome ? (
            <Param
              label="Темп"
              value={rec.bpm}
              min={40}
              max={200}
              step={1}
              unit=" BPM"
              onChange={(bpm) => patch({ bpm })}
            />
          ) : null}
          <Row label="Старт по голосу" hint="Ждёт, пока заговоришь">
            <Switch checked={rec.vad} onCheckedChange={(vad) => patch({ vad })} />
          </Row>
          {rec.vad ? (
            <Param
              label="Порог голоса"
              value={rec.vadThreshold}
              min={0.02}
              max={0.35}
              step={0.01}
              onChange={(vadThreshold) => patch({ vadThreshold })}
            />
          ) : null}
          <Param
            label="Pre-roll"
            value={rec.preroll}
            min={0}
            max={1}
            step={0.1}
            unit=" с"
            onChange={(preroll) => patch({ preroll })}
          />
          <Param
            label="Макс. длина"
            value={rec.maxDuration}
            min={0}
            max={300}
            step={10}
            format={(v) => (v <= 0 ? "выкл" : `${v} с`)}
            onChange={(maxDuration) => patch({ maxDuration })}
          />
          <div className="flex flex-col gap-2">
            <Label>Имя файла</Label>
            <Input
              value={rec.nameTemplate}
              onChange={(e) => patch({ nameTemplate: e.target.value })}
              placeholder="Запись {n}"
            />
            <p className="text-2xs text-muted-foreground">{"{n} {date} {time} {mode}"}</p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <p className="mb-4 text-sm font-medium text-foreground">Мониторинг</p>
        <div className="grid gap-4">
          <Row label="Мониторинг входа" hint="Слышать себя">
            <Switch checked={rec.monitor} onCheckedChange={(monitor) => patch({ monitor })} />
          </Row>
          <div className="flex flex-col gap-2">
            <Label>Что слышать</Label>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["dry", "Сухой"],
                  ["fx", "Эффекты"],
                  ["mix", "Смесь"],
                ] as [MonitorPath, string][]
              ).map(([id, label]) => (
                <Chip
                  key={id}
                  active={rec.monitorPath === id}
                  onClick={() => patch({ monitorPath: id })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </div>
          <Param
            label="Громкость монитора"
            value={rec.monitorGain}
            min={0}
            max={1}
            step={0.01}
            onChange={(monitorGain) => patch({ monitorGain })}
          />
          <Row label="Защита от завязки" hint="Тише в динамик">
            <Switch
              checked={rec.speakerProtect}
              onCheckedChange={(speakerProtect) => patch({ speakerProtect })}
            />
          </Row>
        </div>
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-border">
        <p className="mb-4 text-sm font-medium text-foreground">Во время и после</p>
        <div className="grid gap-4">
          <Row label="Стоп по тишине">
            <Switch
              checked={rec.autoStopSilence}
              onCheckedChange={(autoStopSilence) => patch({ autoStopSilence })}
            />
          </Row>
          {rec.autoStopSilence ? (
            <Param
              label="Тишина"
              value={rec.silenceSeconds}
              min={0.5}
              max={6}
              step={0.5}
              unit=" с"
              onChange={(silenceSeconds) => patch({ silenceSeconds })}
            />
          ) : null}
          <Param
            label="Хвост после стопа"
            value={rec.tail}
            min={0}
            max={1.2}
            step={0.1}
            unit=" с"
            onChange={(tail) => patch({ tail })}
          />
          <Param
            label="Fade краёв"
            value={rec.takeFade}
            min={0}
            max={1}
            step={0.05}
            unit=" с"
            onChange={(takeFade) => patch({ takeFade })}
          />
          <Row label="Не гасить экран">
            <Switch checked={rec.keepAwake} onCheckedChange={(keepAwake) => patch({ keepAwake })} />
          </Row>
          <Row label="Дописать в клип" hint="Punch-in с позиции воспроизведения">
            <Switch checked={rec.punchIn} onCheckedChange={(punchIn) => patch({ punchIn })} />
          </Row>
          <Row label="Вибро" hint="Старт, стоп, метки">
            <Switch checked={rec.haptic} onCheckedChange={(haptic) => patch({ haptic })} />
          </Row>
          <Row label="Обрезать тишину">
            <Switch checked={rec.autoTrim} onCheckedChange={(autoTrim) => patch({ autoTrim })} />
          </Row>
          <Row label="Нормализовать дубль" hint="Подкаст −16 LUFS, пик −1 dBTP">
            <Switch
              checked={rec.autoNormalize}
              onCheckedChange={(autoNormalize) => patch({ autoNormalize })}
            />
          </Row>
          <Row label="Сразу в файлы" hint="Без экрана дубля">
            <Switch
              checked={rec.skipReview}
              onCheckedChange={(skipReview) => patch({ skipReview })}
            />
          </Row>
        </div>
      </section>

      {error ? (
        <p className="text-center text-sm text-destructive">{error}</p>
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          Исходник пишется с обработки входа. Эквалайзер студии — только мониторинг и экспорт.
        </p>
      )}
    </div>
  );
}
