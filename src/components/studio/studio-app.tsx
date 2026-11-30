"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Download,
  FolderOpen,
  Mic,
  Settings,
  Type,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EqConsole } from "./eq-console";
import { RecorderPanel } from "./recorder-panel";
import { SynthPanel } from "./synth-panel";
import { LibraryPanel } from "./library-panel";
import { ExportDialog } from "./export-dialog";
import { InstallButton } from "./install-button";
import { NeedsConnectionBanner, SettingsPanel } from "./settings-panel";
import { type Region } from "./waveform-editor";
import { ClipDeck } from "./clip-deck";
import { MusicBedPanel } from "./music-bed-panel";
import { TranscriptPanel } from "./transcript-panel";
import { MyVoicePanel } from "./my-voice-panel";
import { FillerPanel } from "./filler-panel";
import { ChaptersPanel } from "./chapters-panel";
import { BriefPanel } from "./brief-panel";
import { TemplatesPanel } from "./templates-panel";
import { getEngine } from "@/lib/audio/engine";
import { fadeBuffer, generateDemoVoice, trimSilenceWithOffset } from "@/lib/audio/dsp";
import {
  EditHistory,
  concatBuffers,
  deleteRegion,
  deleteRegionWithCrossfade,
  fadeRegion,
  regionRms,
  replaceRegionWithCrossfade,
  scaleToRms,
  sliceBuffer,
  splitBuffer,
  insertAt,
} from "@/lib/audio/edit";
import { mixWithDuck } from "@/lib/audio/ducking";
import { getMusicBed } from "@/lib/audio/music-bed";
import {
  formatLufs,
  measureLoudness,
  normalizeLoudness,
  type LoudnessReport,
} from "@/lib/audio/lufs";
import { encodeWav } from "@/lib/audio/encode";
import { deleteRangeFromMarkers, sanitizeMarkers, shiftMarkers } from "@/lib/audio/markers";
import {
  deleteRangeFromChapters,
  sanitizeChapters,
  shiftChapters,
  type Chapter,
} from "@/lib/audio/chapters";
import { cutsFromHits, type FillerHit } from "@/lib/audio/fillers";
import { scheduleAutoBackup, exportLibraryArchive, importLibraryZip } from "@/lib/audio/backup";
import { remapTranscript, replaceWordTiming, type Transcript } from "@/lib/voice/transcript";
import { localizeVoiceError, transcriptFitsAudio, visibleTranscript } from "@/lib/voice/errors";
import { formatTakeName } from "@/lib/audio/record-settings";
import type { Marker } from "@/lib/audio/types";
import {
  deleteClip,
  getClip,
  listClips,
  renameClip,
  saveClip,
} from "@/lib/audio/library";
import { synthesizeSpeech } from "@/lib/voice/api";
import { transcribeAudio } from "@/lib/voice/transcribe-long";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/studio-store";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import { useI18n } from "@/lib/i18n";
import { isNeedsConnection } from "@/lib/voice/connection";
import { openSettings, subscribeSettings } from "@/lib/voice/settings-events";
import type { ClipSource, StudioTab } from "@/lib/audio/types";

const TAB_ITEMS: { id: StudioTab; labelKey: "tabs.studio" | "tabs.record" | "tabs.synth" | "tabs.library"; icon: typeof Mic }[] = [
  { id: "studio", labelKey: "tabs.studio", icon: AudioLines },
  { id: "record", labelKey: "tabs.record", icon: Mic },
  { id: "synth", labelKey: "tabs.synth", icon: Type },
  { id: "library", labelKey: "tabs.library", icon: FolderOpen },
];

function durationClose(a: number, b: number) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= Math.max(0.05, Math.max(a, b) * 0.01);
}

export function StudioApp() {
  const { t } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"connection" | "language">("connection");
  const { height: viewportH, keyboardOpen } = useVisualViewport();
  const tab = useStudioStore((s) => s.tab);
  const setTab = useStudioStore((s) => s.setTab);
  const eq = useStudioStore((s) => s.eq);
  const setEq = useStudioStore((s) => s.setEq);
  const replaceEq = useStudioStore((s) => s.replaceEq);
  const clips = useStudioStore((s) => s.clips);
  const setClips = useStudioStore((s) => s.setClips);
  const activeId = useStudioStore((s) => s.activeId);
  const setActiveId = useStudioStore((s) => s.setActiveId);
  const query = useStudioStore((s) => s.query);
  const setQuery = useStudioStore((s) => s.setQuery);
  const loop = useStudioStore((s) => s.loop);
  const setLoop = useStudioStore((s) => s.setLoop);

  const [playing, setPlaying] = useState(false);
  const [clock, setClock] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [loudness, setLoudness] = useState<LoudnessReport | null>(null);
  const [selection, setSelection] = useState<Region | null>(null);
  const [viewStart, setViewStart] = useState(0);
  const [viewEnd, setViewEnd] = useState(1);
  const [fadeSec, setFadeSec] = useState(0.08);
  const [joinId, setJoinId] = useState("");
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [transcriptClipId, setTranscriptClipId] = useState<string | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [sttProgress, setSttProgress] = useState("");
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const transcribeGen = useRef(0);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [artist, setArtist] = useState("");
  const previewTimer = useRef(0);
  const clones = useStudioStore((s) => s.clones);
  const ttsVoiceId = useStudioStore((s) => s.ttsVoiceId);
  const autoBackup = useStudioStore((s) => s.autoBackup);
  const historyRef = useRef(new EditHistory());
  const audioClipboard = useRef<AudioBuffer | null>(null);
  const [canPaste, setCanPaste] = useState(false);

  const active = useMemo(
    () => clips.find((c) => c.id === activeId) ?? null,
    [clips, activeId],
  );

  const refresh = useCallback(async () => {
    setClips(await listClips());
  }, [setClips]);

  const refreshLoudness = useCallback((buffer?: AudioBuffer | null) => {
    const buf = buffer ?? getEngine().buffer;
    setLoudness(buf ? measureLoudness(buf) : null);
  }, []);

  const resetView = useCallback((buffer?: AudioBuffer | null) => {
    const dur = (buffer ?? getEngine().buffer)?.duration ?? 1;
    setViewStart(0);
    setViewEnd(Math.max(0.05, dur));
    setSelection(null);
  }, []);

  const loadClip = useCallback(
    async (id: string, seekTime?: number) => {
      const stored = await getClip(id);
      if (!stored) return;
      const engine = getEngine();
      await engine.ensure();
      const buffer = await engine.decodeBlob(stored.blob);
      engine.loadBuffer(buffer);
      engine.loop = loop;
      setActiveId(id);
      setPlaying(false);
      setClock(0);
      refreshLoudness(buffer);
      historyRef.current.clear();
      resetView(buffer);
      setMarkers(sanitizeMarkers(stored.markers, buffer.duration));
      const loadedTr = stored.transcript ?? null;
      const trOk = loadedTr && transcriptFitsAudio(loadedTr, buffer.duration);
      setTranscript(trOk ? loadedTr : null);
      setTranscriptClipId(id);
      setTranscriptError(null);
      if (loadedTr && !trOk) {
        void saveClip({
          id: stored.id,
          name: stored.name,
          blob: stored.blob,
          duration: buffer.duration,
          sampleRate: stored.sampleRate,
          channels: stored.channels,
          source: stored.source,
          mime: stored.mime,
          notes: stored.notes,
          artist: stored.artist,
          markers: stored.markers,
          chapters: stored.chapters,
          transcript: null,
          createdAt: stored.createdAt,
        });
      }
      setChapters(sanitizeChapters(stored.chapters, buffer.duration));
      setArtist(stored.artist ?? "");
      if (typeof seekTime === "number" && Number.isFinite(seekTime)) {
        const t = Math.max(0, Math.min(buffer.duration, seekTime));
        engine.seek(t);
        setClock(t);
      }
    },
    [loop, setActiveId, refreshLoudness, resetView],
  );

  const persistBuffer = useCallback(
    async (opts: {
      name: string;
      buffer: AudioBuffer;
      blob?: Blob;
      source: ClipSource;
      mime?: string;
      notes?: string;
      markers?: Marker[];
      chapters?: Chapter[];
      artist?: string;
      transcript?: Transcript | null;
      id?: string;
    }) => {
      const blob = opts.blob ?? encodeWav(opts.buffer);
      const clip = await saveClip({
        id: opts.id,
        name: opts.name,
        blob,
        duration: opts.buffer.duration,
        sampleRate: opts.buffer.sampleRate,
        channels: opts.buffer.numberOfChannels,
        source: opts.source,
        mime: opts.mime ?? blob.type,
        notes: opts.notes,
        artist: opts.artist,
        markers: opts.markers,
        chapters: opts.chapters,
        transcript: opts.transcript,
      });
      setMarkers(sanitizeMarkers(clip.markers, clip.duration));
      setTranscript(clip.transcript ?? null);
      setTranscriptClipId(clip.id);
      setTranscriptError(null);
      setChapters(sanitizeChapters(clip.chapters, clip.duration));
      if (opts.artist !== undefined) setArtist(opts.artist);
      scheduleAutoBackup(autoBackup);
      const engine = getEngine();
      engine.loadBuffer(opts.buffer);
      engine.loop = loop;
      await refresh();
      setActiveId(clip.id);
      setPlaying(false);
      setClock(0);
      refreshLoudness(opts.buffer);
      resetView(opts.buffer);
      return clip;
    },
    [loop, refresh, setActiveId, refreshLoudness, resetView, autoBackup],
  );

  useEffect(() => {
    if (!activeId) return;
    if (transcriptClipId === activeId) return;
    let cancelled = false;
    void getClip(activeId).then((stored) => {
      if (cancelled) return;
      const dur = getEngine().buffer?.duration ?? stored?.duration ?? 0;
      const tr = stored?.transcript ?? null;
      setTranscript(tr && transcriptFitsAudio(tr, dur) ? tr : null);
      setTranscriptClipId(activeId);
    });
    return () => {
      cancelled = true;
    };
  }, [activeId, transcriptClipId]);

  useEffect(() => {
    void useStudioStore.persist.rehydrate();
  }, []);

  useEffect(() => {
    const applyShot = () => {
      const shot = document.documentElement.dataset.sonaraShot;
      if (shot === "transcript" || shot === "markers") {
        setMarkers([{ t: 0.7 }, { t: 1.8, label: "вход" }, { t: 2.9 }]);
      }
      if (shot === "transcript" || shot === "fillers" || shot === "revoice" || shot === "chapters" || shot === "templates") {
        setTranscript({
          text: "Это, э, тестовая запись. Ну, типа, всё хорошо в студии.",
          language: "ru",
          duration: 6.2,
          words: [
            { text: "Это,", start: 0.1, end: 0.35 },
            { text: "э,", start: 0.45, end: 0.7 },
            { text: "тестовая", start: 0.8, end: 1.3 },
            { text: "запись.", start: 1.35, end: 1.9 },
            { text: "Ну,", start: 3.1, end: 3.3 },
            { text: "типа,", start: 3.4, end: 3.7 },
            { text: "всё", start: 3.8, end: 4.05 },
            { text: "хорошо", start: 4.1, end: 4.5, synthetic: shot === "revoice" },
            { text: "в", start: 4.55, end: 4.7 },
            { text: "студии.", start: 4.75, end: 5.3 },
          ],
        });
        setMarkers([{ t: 0.1, label: "Интро" }, { t: 3.0, label: "Основная часть" }]);
        setChapters([
          { id: "c1", title: "Интро", start: 0 },
          { id: "c2", title: "Основная часть", start: 3.0 },
        ]);
        setTranscriptClipId(useStudioStore.getState().activeId ?? "shot");
        setTab("studio");
      }
      if (shot === "library-search") {
        setClips([
          {
            id: "shot-1",
            name: "Прогулка по кремлю",
            createdAt: Date.now(),
            duration: 6.2,
            sampleRate: 48000,
            channels: 1,
            bytes: 120000,
            source: "record",
            mime: "audio/wav",
            notes: "Черновик экскурсии",
            transcript: {
              text: "Это тестовая запись про кремль.",
              words: [
                { text: "Это", start: 0.1, end: 0.3 },
                { text: "тестовая", start: 0.35, end: 0.9 },
                { text: "запись", start: 1.0, end: 1.5 },
                { text: "про", start: 1.6, end: 1.8 },
                { text: "кремль.", start: 1.85, end: 2.3 },
              ],
            },
          },
        ]);
        setQuery("кремль");
        setTab("library");
      }
    };
    window.addEventListener("sonara-shot", applyShot);
    applyShot();
    return () => window.removeEventListener("sonara-shot", applyShot);
  }, [setTab]);

  useEffect(() => {
    void (async () => {
      try {
        const { isNativeRecordAvailable } = await import("@/lib/audio/native-capture");
        if (!(await isNativeRecordAvailable())) return;
        const { SonaraRecord } = await import("@/lib/native/sonara-record");
        const st = await SonaraRecord.status();
        if (st.pendingStartRecord || st.capturing) setTab("record");
      } catch {
        /* web preview */
      }
    })();
  }, [setTab]);


  useEffect(() => {
    const unlock = () => {
      void getEngine().ensure();
    };
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const engine = getEngine();
        await engine.ensure();
        engine.applyEq(eq);
        engine.loop = loop;
        engine.onEnded = () => setPlaying(false);
        const existing = await listClips();
        if (cancelled) return;
        if (existing.length === 0) {
          if (!engine.ctx) throw new Error("Нет аудиоконтекста");
          let buf: AudioBuffer;
          try {
            buf = generateDemoVoice(engine.ctx);
          } catch {
            buf = engine.ctx.createBuffer(1, engine.ctx.sampleRate * 2, engine.ctx.sampleRate);
            const data = buf.getChannelData(0);
            for (let i = 0; i < data.length; i++) {
              data[i] = Math.sin((2 * Math.PI * 220 * i) / buf.sampleRate) * 0.2;
            }
          }
          await persistBuffer({
            name: "Демо · голос",
            buffer: buf,
            source: "demo",
          });
        } else {
          setClips(existing);
          const id = activeId && existing.some((c) => c.id === activeId)
            ? activeId
            : existing[0]!.id;
          await loadClip(id);
        }
      } catch {
        toast.error("Не удалось подготовить студию");
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // bootstrap once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const engine = getEngine();
    const apply = () => {
      const s = useStudioStore.getState();
      engine.applyEq(s.eq);
      engine.setLoop(s.loop);
    };
    apply();
    return useStudioStore.subscribe((s, prev) => {
      if (s.eq !== prev.eq) engine.applyEq(s.eq);
      if (s.loop !== prev.loop) engine.setLoop(s.loop);
    });
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setClock(getEngine().currentTime());
    }, 80);
    return () => clearInterval(id);
  }, [playing]);

  async function togglePlay() {
    const engine = getEngine();
    if (!engine.buffer) {
      toast.error("Нет клипа");
      return;
    }
    if (engine.status === "playing") {
      engine.pause();
      setPlaying(false);
      setClock(engine.currentTime());
    } else {
      await engine.play();
      setPlaying(true);
    }
  }

  async function importFiles(files: FileList) {
    const engine = getEngine();
    await engine.ensure();
    let lastId: string | null = null;
    for (const file of Array.from(files)) {
      try {
        const buffer = await engine.decodeBlob(file);
        const clip = await persistBuffer({
          name: file.name.replace(/\.[^.]+$/, ""),
          buffer,
          blob: file,
          source: "import",
          mime: file.type || "audio/mpeg",
        });
        lastId = clip.id;
      } catch {
        toast.error(`Не удалось открыть ${file.name}`);
      }
    }
    if (lastId) {
      toast.success("Файл загружен");
      setTab("studio");
    }
  }

  async function handleRename(id: string, name: string) {
    await renameClip(id, name);
    await refresh();
    scheduleAutoBackup(autoBackup);
    toast.success("Переименовано");
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Удалить этот файл?")) return;
    await deleteClip(id);
    const remaining = await listClips();
    setClips(remaining);
    scheduleAutoBackup(autoBackup);
    if (id === activeId) {
      if (remaining[0]) await loadClip(remaining[0].id);
      else {
        getEngine().clearBuffer();
        setActiveId(null);
        setPlaying(false);
        setClock(0);
        setLoudness(null);
        setMarkers([]);
        setTranscript(null);
        setTranscriptClipId(null);
        setTranscriptError(null);
        historyRef.current.clear();
        setSelection(null);
      }
    }
  }

  async function handleRecorded(result: {
    blob: Blob;
    buffer: AudioBuffer;
    mime: string;
    name: string;
    notes?: string;
    goStudio: boolean;
    markers?: Marker[];
  }) {
    const active = useStudioStore.getState().activeId;
    const existing = active ? await getClip(active) : null;
    const sameAudio =
      existing &&
      Math.abs(existing.duration - result.buffer.duration) <= Math.max(0.05, result.buffer.duration * 0.01) &&
      existing.source === "record";
    // Review notes on a take that finishTake already saved: update the current clip, don't fork it.
    if (sameAudio && !result.name) {
      await saveClip({
        id: existing.id,
        name: existing.name,
        blob: existing.blob,
        duration: existing.duration,
        sampleRate: existing.sampleRate,
        channels: existing.channels,
        source: existing.source,
        mime: existing.mime,
        notes: result.notes ?? existing.notes,
        artist: existing.artist,
        markers: existing.markers,
        chapters: existing.chapters,
        transcript: existing.transcript ?? null,
        createdAt: existing.createdAt,
      });
      await refresh();
      if (result.goStudio) setTab("studio");
      return;
    }
    const clip = await persistBuffer({
      name: result.name || "Запись",
      buffer: result.buffer,
      blob: result.blob,
      source: "record",
      mime: result.mime,
      notes: result.notes,
      markers: result.markers,
      chapters: [],
      transcript: null,
    });
    setMarkers(sanitizeMarkers(result.markers, result.buffer.duration));
    setChapters([]);
    toast.success("Запись сохранена");
    if (result.goStudio) setTab("studio");
    void transcribeClip(clip.id);
  }

  async function handleVoiceSample(blob: Blob, name: string) {
    const engine = getEngine();
    await engine.ensure();
    const buffer = await engine.decodeBlob(blob);
    const clip = await persistBuffer({
      name: name.trim() || "Мой голос",
      buffer,
      blob,
      source: "record",
      mime: blob.type || "audio/wav",
      chapters: [],
      transcript: null,
    });
    setChapters([]);
    toast.success("Образец открыт в мини-плеере");
    void transcribeClip(clip.id);
  }

  async function handleSynthAudio(blob: Blob, name: string) {
    const engine = getEngine();
    await engine.ensure();
    const buffer = await engine.decodeBlob(blob);
    await persistBuffer({
      name,
      buffer,
      blob,
      source: "tts",
      mime: blob.type,
    });
    setTab("studio");
  }


  async function persistEdit(name: string, buffer: AudioBuffer, nextMarkers: Marker[], nextTranscript: Transcript | null, nextChapters?: Chapter[]) {
    await persistBuffer({
      name,
      buffer,
      source: active?.source ?? "record",
      markers: nextMarkers,
      chapters: nextChapters ?? chapters,
      artist,
      transcript: nextTranscript,
    });
    setMarkers(nextMarkers);
    setTranscript(nextTranscript);
  }

  function pushHistory() {
    const buf = getEngine().buffer;
    if (!buf) return;
    historyRef.current.push({
      buffer: buf,
      markers,
      transcript,
      chapters,
    });
  }

  async function trimActive() {
    const engine = getEngine();
    if (!engine.buffer || !active) return;
    const trimmed = trimSilenceWithOffset(engine.buffer);
    const nextMarkers = shiftMarkers(markers, -trimmed.startSec, trimmed.buffer.duration);
    const nextTranscript = transcript
      ? remapTranscript(remapTranscript(transcript, trimmed.buffer.duration + trimmed.startSec, engine.buffer.duration + 1), 0, trimmed.startSec)
      : null;
    const nextChapters = shiftChapters(
      deleteRangeFromChapters(chapters, trimmed.buffer.duration + trimmed.startSec, engine.buffer.duration + 1),
      -trimmed.startSec,
      trimmed.buffer.duration,
    );
    await persistBuffer({
      name: `${active.name} · обрезка`,
      buffer: trimmed.buffer,
      source: active.source,
      markers: nextMarkers,
      chapters: nextChapters,
      artist,
      transcript: nextTranscript,
    });
    toast.success("Тишина обрезана");
  }

  async function denoiseActive() {
    const engine = getEngine();
    if (!engine.buffer || !active) return;
    toast.message("Убираю шум…");
    try {
      const { denoiseBuffer } = await import("@/lib/audio/rnnoise");
      const cleaned = await denoiseBuffer(engine.buffer);
      await persistBuffer({
        name: `${active.name} · без шума`,
        buffer: cleaned,
        source: active.source,
        markers,
        chapters,
        artist,
        transcript,
      });
      toast.success("Шум убран");
    } catch {
      toast.error("Не удалось убрать шум");
    }
  }

  async function normalizeActive() {
    const engine = getEngine();
    if (!engine.buffer || !active) return;
    const target = eq.loudnessTarget ?? -16;
    const result = normalizeLoudness(engine.buffer, target);
    await persistBuffer({
      name: `${active.name} · ${target.toFixed(0)} LUFS`,
      buffer: result.buffer,
      source: active.source,
      markers,
      chapters,
      artist,
      transcript,
    });
    toast.success(`Громкость: ${formatLufs(result.after.lufs)}`);
  }

  async function applyEdit(
    suffix: string,
    next: AudioBuffer,
    remap?: { kind: "delete" | "crop"; start: number; end: number },
  ) {
    const engine = getEngine();
    if (!engine.buffer || !active) return;
    pushHistory();
    let nextMarkers = markers;
    let nextTranscript = transcript;
    let nextChapters = chapters;
    if (remap?.kind === "delete") {
      nextMarkers = deleteRangeFromMarkers(markers, remap.start, remap.end);
      nextTranscript = transcript ? remapTranscript(transcript, remap.start, remap.end) : null;
      nextChapters = deleteRangeFromChapters(chapters, remap.start, remap.end);
    } else if (remap?.kind === "crop") {
      nextMarkers = shiftMarkers(markers, -remap.start, remap.end - remap.start);
      nextTranscript = transcript
        ? remapTranscript(remapTranscript(transcript, remap.end, engine.buffer.duration + 1), 0, remap.start)
        : null;
      nextChapters = shiftChapters(
        deleteRangeFromChapters(chapters, remap.end, engine.buffer.duration + 1),
        -remap.start,
        remap.end - remap.start,
      );
    }
    await persistBuffer({
      name: `${active.name} · ${suffix}`,
      buffer: next,
      source: active.source,
      markers: nextMarkers,
      chapters: nextChapters,
      artist,
      transcript: nextTranscript,
    });
    setSelection(null);
  }

  async function undoEdit() {
    const prev = historyRef.current.undo();
    if (!prev || !active) return;
    await persistBuffer({
      name: `${active.name} · отмена`,
      buffer: prev.buffer,
      source: active.source,
      markers: prev.markers,
      chapters: prev.chapters,
      artist,
      transcript: prev.transcript,
    });
    toast.success("Правка отменена");
  }

  async function cropSelection() {
    const buf = getEngine().buffer;
    if (!buf || !selection || selection.end - selection.start < 0.02) return;
    await applyEdit("фрагмент", sliceBuffer(buf, selection.start, selection.end), {
      kind: "crop",
      start: selection.start,
      end: selection.end,
    });
    toast.success("Оставлен выделенный фрагмент");
  }

  async function deleteSelection() {
    const buf = getEngine().buffer;
    if (!buf || !selection || selection.end - selection.start < 0.02) return;
    await applyEdit("вырез", deleteRegion(buf, selection.start, selection.end), {
      kind: "delete",
      start: selection.start,
      end: selection.end,
    });
    toast.success("Фрагмент удалён");
  }

  function copySelection() {
    const buf = getEngine().buffer;
    if (!buf || !selection || selection.end - selection.start < 0.02) {
      toast.error("Выделите фрагмент на дорожке");
      return;
    }
    audioClipboard.current = sliceBuffer(buf, selection.start, selection.end);
    setCanPaste(true);
    toast.success("Фрагмент скопирован");
  }

  async function pasteClipboard() {
    const buf = getEngine().buffer;
    const piece = audioClipboard.current;
    if (!buf || !active || !piece) {
      toast.error("Буфер обмена пуст");
      return;
    }
    const at = selection ? selection.end : getEngine().currentTime();
    const next = insertAt(buf, at, piece);
    const dur = piece.duration;
    pushHistory();
    const nextMarkers = sanitizeMarkers(
      markers.map((m) => (m.t >= at - 1e-3 ? { ...m, t: m.t + dur } : m)),
      next.duration,
    );
    const nextChapters = chapters.map((c) => (c.start >= at - 1e-3 ? { ...c, start: c.start + dur } : c));
    const nextTranscript = transcript
      ? {
          ...transcript,
          duration: (transcript.duration ?? buf.duration) + dur,
          words: transcript.words.map((w) =>
            w.start >= at - 1e-3 ? { ...w, start: w.start + dur, end: w.end + dur } : w,
          ),
        }
      : null;
    await persistBuffer({
      name: `${active.name} · вставка`,
      buffer: next,
      source: active.source,
      markers: nextMarkers,
      chapters: nextChapters,
      artist,
      transcript: nextTranscript,
    });
    setSelection({ start: at, end: at + dur });
    toast.success("Фрагмент вставлен");
  }

  async function repeatSelection() {
    const buf = getEngine().buffer;
    if (!buf || !selection || selection.end - selection.start < 0.02) {
      toast.error("Выделите фрагмент на дорожке");
      return;
    }
    audioClipboard.current = sliceBuffer(buf, selection.start, selection.end);
    setCanPaste(true);
    const saved = { start: selection.start, end: selection.end };
    setSelection({ start: saved.end, end: saved.end });
    await pasteClipboard();
  }

  async function splitActive() {
    const buf = getEngine().buffer;
    if (!buf || !active) return;
    const at = selection ? selection.start : getEngine().currentTime();
    if (at <= 0.02 || at >= buf.duration - 0.02) {
      toast.error("Поставьте курсор или начало выделения внутри клипа");
      return;
    }
    pushHistory();
    const [left, right] = splitBuffer(buf, at);
    const leftMarks = sanitizeMarkers(markers.filter((m) => m.t <= at), left.duration);
    const rightMarks = shiftMarkers(markers.filter((m) => m.t > at), -at, right.duration);
    const leftTr = transcript ? remapTranscript(transcript, at, buf.duration + 1) : null;
    const rightTr = transcript ? remapTranscript(transcript, 0, at) : null;
    const leftCh = sanitizeChapters(chapters.filter((c) => c.start <= at), left.duration);
    const rightCh = shiftChapters(chapters.filter((c) => c.start > at), -at, right.duration);
    await persistBuffer({
      name: `${active.name} · 1`,
      buffer: left,
      source: active.source,
      markers: leftMarks,
      chapters: leftCh,
      artist,
      transcript: leftTr,
    });
    await persistBuffer({
      name: `${active.name} · 2`,
      buffer: right,
      source: active.source,
      markers: rightMarks,
      chapters: rightCh,
      artist,
      transcript: rightTr,
    });
    toast.success("Клип разделён на два");
  }

  async function fadeActive() {
    const buf = getEngine().buffer;
    if (!buf) return;
    if (selection && selection.end - selection.start > 0.02) {
      await applyEdit(
        "фейд",
        fadeRegion(buf, selection.start, selection.end, fadeSec, fadeSec),
      );
    } else {
      await applyEdit("фейд", fadeBuffer(buf, fadeSec, fadeSec));
    }
    toast.success("Затухание применено");
  }

  async function joinActive() {
    const buf = getEngine().buffer;
    if (!buf || !active || !joinId) {
      toast.error("Выберите второй дубль для склейки");
      return;
    }
    const stored = await getClip(joinId);
    if (!stored) return;
    const other = await getEngine().decodeBlob(stored.blob);
    pushHistory();
    const next = concatBuffers(buf, other);
    const joinedMarks = [
      ...markers,
      ...shiftMarkers(sanitizeMarkers(stored.markers, stored.duration), buf.duration, next.duration),
    ];
    const joinedCh = [
      ...chapters,
      ...shiftChapters(sanitizeChapters(stored.chapters, stored.duration), buf.duration, next.duration),
    ];
    await persistBuffer({
      name: `${active.name} + ${stored.name}`,
      buffer: next,
      source: active.source,
      markers: joinedMarks,
      chapters: joinedCh,
      artist,
      transcript,
    });
    setJoinId("");
    toast.success("Дубли склеены");
  }

  async function mixBedActive() {
    const buf = getEngine().buffer;
    const bed = getMusicBed();
    if (!buf || !bed || !active) {
      toast.error("Сначала загрузите подложку во вкладке «Запись»");
      return;
    }
    await applyEdit("сведение", mixWithDuck(buf, bed.buffer, useStudioStore.getState().duck));
    toast.success("Голос сведён с подложкой");
  }

  function previewRange(start: number, end: number) {
    const engine = getEngine();
    if (!engine.buffer) return;
    window.clearTimeout(previewTimer.current);
    const a = Math.max(0, Math.min(start, end));
    const b = Math.max(start, end);
    engine.seek(a);
    setClock(a);
    void engine.play().then(() => setPlaying(true));
    previewTimer.current = window.setTimeout(() => {
      engine.pause();
      setPlaying(false);
    }, Math.max(80, (b - a + 0.08) * 1000));
  }

  async function cutFillers(hits: FillerHit[]) {
    const buf = getEngine().buffer;
    if (!buf || !active) return;
    const cuts = cutsFromHits(hits);
    if (!cuts.length) {
      toast.error("Нечего вырезать");
      return;
    }
    pushHistory();
    let next = buf;
    let nextTr = transcript;
    let nextMk = markers;
    let nextCh = chapters;
    for (const cut of cuts) {
      next = deleteRegionWithCrossfade(next, cut.start, cut.end, 0.04);
      nextTr = nextTr ? remapTranscript(nextTr, cut.start, cut.end) : null;
      nextMk = deleteRangeFromMarkers(nextMk, cut.start, cut.end);
      nextCh = deleteRangeFromChapters(nextCh, cut.start, cut.end);
    }
    await persistBuffer({
      name: `${active.name} · паразиты`,
      buffer: next,
      source: active.source,
      markers: nextMk,
      chapters: nextCh,
      artist,
      transcript: nextTr,
    });
    toast.success("Фрагменты вырезаны. Можно отменить в монтаже.");
  }

  async function revoiceWord(index: number, text: string, voiceId: string) {
    const buf = getEngine().buffer;
    const word = transcript?.words[index];
    if (!buf || !active || !transcript || !word) return;
    toast.message("Синтезирую слово…");
    const res = await synthesizeSpeech({ data: { text, voiceId, language: "ru" } });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    const bytes = Uint8Array.from(atob(res.audio), (c) => c.charCodeAt(0));
    const raw = await getEngine().decodeBlob(new Blob([bytes], { type: res.mime || "audio/mpeg" }));
    const target = regionRms(buf, word.start, word.end);
    const matched = scaleToRms(raw, target > 1e-5 ? target : 0.05);
    pushHistory();
    const next = replaceRegionWithCrossfade(buf, word.start, word.end, matched, 0.04);
    const newEnd = word.start + matched.duration;
    const nextTr = replaceWordTiming(transcript, index, {
      text,
      start: word.start,
      end: newEnd,
      synthetic: true,
    });
    const delta = newEnd - word.end;
    const nextMk = sanitizeMarkers(
      markers.map((m) => (m.t >= word.end ? { ...m, t: m.t + delta } : m)),
      next.duration,
    );
    const nextCh = sanitizeChapters(
      chapters.map((c) => (c.start >= word.end ? { ...c, start: c.start + delta } : c)),
      next.duration,
    );
    await persistBuffer({
      name: `${active.name} · переозвучка`,
      buffer: next,
      source: active.source,
      markers: nextMk,
      chapters: nextCh,
      artist,
      transcript: nextTr,
    });
    toast.success("Слово вклеено. Оно отмечено как синтетическое.");
  }

  async function persistChapters(next: Chapter[]) {
    setChapters(next);
    if (!activeId) return;
    const stored = await getClip(activeId);
    if (!stored) return;
    await saveClip({
      id: stored.id,
      name: stored.name,
      blob: stored.blob,
      duration: stored.duration,
      sampleRate: stored.sampleRate,
      channels: stored.channels,
      source: stored.source,
      mime: stored.mime,
      notes: stored.notes,
      artist,
      markers: stored.markers,
      chapters: next,
      transcript: stored.transcript,
      createdAt: stored.createdAt,
    });
    scheduleAutoBackup(autoBackup);
    await refresh();
  }

  async function persistArtist(value: string) {
    setArtist(value);
    if (!activeId) return;
    const stored = await getClip(activeId);
    if (!stored) return;
    await saveClip({
      id: stored.id,
      name: stored.name,
      blob: stored.blob,
      duration: stored.duration,
      sampleRate: stored.sampleRate,
      channels: stored.channels,
      source: stored.source,
      mime: stored.mime,
      notes: stored.notes,
      artist: value,
      markers: stored.markers,
      chapters: stored.chapters,
      transcript: stored.transcript,
      createdAt: stored.createdAt,
    });
  }

  function seekTo(seconds: number) {
    getEngine().seek(seconds);
    setClock(seconds);
  }

  function zoomBy(factor: number) {
    const buf = getEngine().buffer;
    if (!buf) return;
    const vis = Math.max(0.05, (viewEnd - viewStart) * factor);
    const mid = (viewStart + viewEnd) / 2;
    let start = mid - vis / 2;
    let end = mid + vis / 2;
    if (start < 0) {
      start = 0;
      end = Math.min(buf.duration, vis);
    }
    if (end > buf.duration) {
      end = buf.duration;
      start = Math.max(0, end - vis);
    }
    setViewStart(start);
    setViewEnd(end);
  }

  async function transcribeClip(id: string | null, opts?: { force?: boolean }) {
    if (!id) {
      toast.error("Нет клипа");
      return;
    }
    let stored = await getClip(id);
    if (!stored) {
      toast.error("Нет клипа");
      return;
    }
    const player = useStudioStore.getState().activeId === id ? getEngine().buffer : null;
    const playerDur = player?.duration ?? 0;
    if (player && !durationClose(playerDur, stored.duration)) {
      // Player holds different audio than the library clip (old name, new take).
      // Save it as its own «Запись …» instead of overwriting the previous clip.
      const rec = useStudioStore.getState().record;
      const n = useStudioStore.getState().bumpTake();
      stored = await persistBuffer({
        name: formatTakeName(rec.nameTemplate, n, rec.inputMode),
        buffer: player,
        source: "record",
        mime: "audio/wav",
        chapters: [],
        transcript: null,
      });
      id = stored.id;
    }
    const audioDur = (useStudioStore.getState().activeId === id ? getEngine().buffer?.duration : null) ?? stored.duration;
    if (!opts?.force && stored.transcript?.text && transcriptFitsAudio(stored.transcript, audioDur)) return;
    if (stored.transcript && !transcriptFitsAudio(stored.transcript, audioDur)) {
      setTranscript(null);
      setTranscriptClipId(id);
    }
    const gen = ++transcribeGen.current;
    setTranscribing(true);
    setSttProgress("Готовлю аудио…");
    setTranscriptError(null);
    toast.message("Расшифровка…");
    try {
      const live = useStudioStore.getState().activeId === id ? getEngine().buffer : null;
      const engine = getEngine();
      await engine.ensure();
      const sourceBuf = live ?? (await engine.decodeBlob(stored.blob));
      const audioDuration = sourceBuf.duration;
      const res = await transcribeAudio(sourceBuf, {
        onProgress: (p) => {
          if (gen === transcribeGen.current) setSttProgress(p.label);
        },
      });
      if (gen !== transcribeGen.current) return;
      if (useStudioStore.getState().activeId !== id) return;
      if (!res.ok) {
        const msg = isNeedsConnection(res.error) ? res.error : localizeVoiceError(res.error, "stt");
        setTranscriptError(msg);
        if (isNeedsConnection(res.error)) openSettings("connection");
        toast.error(msg);
        return;
      }
      if (!res.text) {
        setTranscriptError("Речь не распознана");
        toast.message("Речь не распознана");
        return;
      }
      const next = {
        ...res.transcript,
        duration: res.transcript.duration && res.transcript.duration > 0 ? res.transcript.duration : audioDuration,
      };
      if (!transcriptFitsAudio(next, audioDuration)) {
        // Still save the text but stamp it with the audio we actually sent.
        next.duration = audioDuration;
      }
      setTranscript(next);
      setTranscriptClipId(id);
      await saveClip({
        id: stored.id,
        name: stored.name,
        blob: stored.blob,
        duration: stored.duration,
        sampleRate: stored.sampleRate,
        channels: stored.channels,
        source: stored.source,
        mime: stored.mime,
        notes: stored.notes,
        artist: stored.artist,
        markers: stored.markers,
        chapters: stored.chapters,
        transcript: next,
        createdAt: stored.createdAt,
      });
      scheduleAutoBackup(autoBackup);
      await refresh();
      toast.success("Расшифровка готова");
      setTab("studio");
    } catch (e) {
      if (gen !== transcribeGen.current) return;
      const msg = localizeVoiceError(e instanceof Error ? e.message : "", "stt");
      setTranscriptError(msg);
      toast.error(msg);
    } finally {
      if (gen === transcribeGen.current) {
        setTranscribing(false);
        setSttProgress("");
      }
    }
  }


  async function persistProofedTranscript(next: Transcript) {
    if (!activeId) return;
    const stored = await getClip(activeId);
    if (!stored) return;
    setTranscript(next);
    setTranscriptClipId(activeId);
    await saveClip({
      id: stored.id,
      name: stored.name,
      blob: stored.blob,
      duration: stored.duration,
      sampleRate: stored.sampleRate,
      channels: stored.channels,
      source: stored.source,
      mime: stored.mime,
      notes: stored.notes,
      artist: stored.artist,
      markers: stored.markers,
      chapters: stored.chapters,
      transcript: next,
      createdAt: stored.createdAt,
    });
    scheduleAutoBackup(autoBackup);
    await refresh();
  }

  async function transcribeActive() {
    await transcribeClip(activeId, { force: true });
  }

  const duration = getEngine().buffer?.duration ?? active?.duration ?? 0;
  const shownTranscript = visibleTranscript(activeId, transcriptClipId, transcript, duration);

  return (
    <div
      className="mx-auto flex w-full max-w-lg flex-col overflow-hidden bg-background text-foreground"
      style={{ height: viewportH }}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 px-5 pb-1.5 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          <p className="font-display text-lg italic leading-none tracking-tight text-foreground">
            {t("app.name")}
          </p>
          <p className="mt-0.5 text-2xs uppercase tracking-logo text-muted-foreground">
            Студия голоса
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <InstallButton />
          <Button
            size="icon-sm"
            variant="secondary"
            aria-label={t("header.settings")}
            onClick={() => {
              setSettingsTab("connection");
              setSettingsOpen(true);
            }}
          >
            <Settings />
          </Button>
          <Button
            size="icon-sm"
            variant="secondary"
            aria-label={t("header.export")}
            onClick={() => setExportOpen(true)}
            disabled={!active}
          >
            <Download />
          </Button>
        </div>
      </header>

      <ClipDeck
        tab={tab}
        keyboardOpen={keyboardOpen}
        active={active}
        activeId={activeId}
        clips={clips}
        clock={clock}
        duration={duration}
        playing={playing}
        loop={loop}
        setLoop={setLoop}
        region={selection}
        setRegion={setSelection}
        viewStart={viewStart}
        viewEnd={viewEnd}
        onViewChange={(start, end) => {
          setViewStart(start);
          setViewEnd(end);
        }}
        fadeSec={fadeSec}
        setFadeSec={setFadeSec}
        joinId={joinId}
        setJoinId={setJoinId}
        loudness={loudness}
        markers={markers}
        onSeek={seekTo}
        onTogglePlay={() => void togglePlay()}
        onZoomIn={() => zoomBy(0.6)}
        onZoomOut={() => zoomBy(1.5)}
        onCrop={() => void cropSelection()}
        onDelete={() => void deleteSelection()}
        onSplit={() => void splitActive()}
        onFade={() => void fadeActive()}
        onUndo={() => void undoEdit()}
        onCopy={() => copySelection()}
        onPaste={() => void pasteClipboard()}
        onRepeat={() => void repeatSelection()}
        canPaste={canPaste}
        onJoin={() => void joinActive()}
        onMixBed={() => void mixBedActive()}
        onTrim={() => void trimActive()}
        onDenoise={() => void denoiseActive()}
        onNormalize={() => void normalizeActive()}
        onTranscribe={() => void transcribeActive()}
      />

      <main data-studio-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3">
        {tab === "studio" ? (
          <div>
            {isNeedsConnection(transcriptError) ? <NeedsConnectionBanner error={transcriptError} /> : null}
            {active ? (
              <TranscriptPanel
                transcript={shownTranscript}
                currentTime={clock}
                clones={clones}
                defaultVoiceId={clones[0]?.id ?? ttsVoiceId}
                transcribing={transcribing}
                error={isNeedsConnection(transcriptError) ? null : transcriptError}
                hasClip={Boolean(active)}
                progress={sttProgress}
                onSeek={seekTo}
                onDeleteRange={(start, end) => {
                  const buf = getEngine().buffer;
                  if (!buf) return;
                  void applyEdit("вырез", deleteRegion(buf, start, end), { kind: "delete", start, end });
                }}
                onRevoice={(index, text, voiceId) => revoiceWord(index, text, voiceId)}
                onTranscribe={() => void transcribeActive()}
                onApplyTranscript={(next) => void persistProofedTranscript(next)}
              />
            ) : null}
            {shownTranscript?.words.length ? (
              <FillerPanel
                transcript={shownTranscript}
                onPreview={previewRange}
                onCut={(hits) => void cutFillers(hits)}
              />
            ) : null}
            <ChaptersPanel
              chapters={chapters}
              markers={markers}
              transcript={shownTranscript}
              duration={duration}
              currentTime={clock}
              onChange={(next) => void persistChapters(next)}
              onSeek={seekTo}
            />
            <BriefPanel
              transcript={shownTranscript}
              duration={duration}
              onApplyChapters={(next) => void persistChapters(next)}
              onAudio={(blob, name) => void handleSynthAudio(blob, name)}
            />
            <TemplatesPanel
              name={active?.name ?? "sonara"}
              artist={artist}
              chapters={chapters}
              markers={markers}
              onArtist={(value) => void persistArtist(value)}
            />
            <EqConsole eq={eq} onChange={setEq} onReplace={replaceEq} />
          </div>
        ) : null}
        {tab === "record" ? (
          <div className="grid gap-3">
            <RecorderPanel
              onCaptured={(r) => handleRecorded(r)}
              onGoStudio={() => setTab("studio")}
            />
            <MyVoicePanel />
            <MusicBedPanel />
          </div>
        ) : null}
        {tab === "synth" ? (
          <SynthPanel
            keyboardOpen={keyboardOpen}
            onAudio={(blob, name) => void handleSynthAudio(blob, name)}
            onVoiceSample={(blob, name) => void handleVoiceSample(blob, name)}
          />
        ) : null}
        {tab === "library" ? (
          <LibraryPanel
            clips={clips}
            activeId={activeId}
            query={query}
            onQuery={setQuery}
            onOpen={(id, time) => {
              void loadClip(id, time);
              setTab("studio");
            }}
            onRename={(id, name) => void handleRename(id, name)}
            onDelete={(id) => void handleDelete(id)}
            onImport={(files) => void importFiles(files)}
            onExportBackup={() => {
              void (async () => {
                try {
                  const { count } = await exportLibraryArchive();
                  toast.success(count ? `Резервная копия: ${count} файлов` : "Библиотека пуста");
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Не удалось сохранить архив");
                }
              })();
            }}
            onImportBackup={(file) => {
              void (async () => {
                try {
                  const { added, skipped } = await importLibraryZip(file);
                  await refresh();
                  toast.success(`Восстановлено ${added}, пропущено ${skipped}`);
                  scheduleAutoBackup(autoBackup);
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Не удалось открыть архив");
                }
              })();
            }}
          />
        ) : null}
      </main>

      {!keyboardOpen ? (
        <nav className="z-20 grid shrink-0 grid-cols-4 border-t border-border bg-background px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1">
          {TAB_ITEMS.map((item) => {
            const Icon = item.icon;
            const on = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-2xs font-medium transition-colors duration-150",
                  on ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <Icon className={cn("size-5", on && "text-primary")} />
                {t(item.labelKey)}
              </button>
            );
          })}
        </nav>
      ) : null}

      <SettingsPanel
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
      />

      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        defaultName={active?.name ?? "sonara"}
        artist={artist}
        chapters={chapters}
        onSaved={() => void refresh()}
      />
    </div>
  );
}
