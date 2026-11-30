import { create } from "zustand";
import { persist } from "zustand/middleware";
import { defaultEq, type ClipMeta, type EqState, type StudioTab } from "@/lib/audio/types";
import {
  defaultRecordSettings,
  sanitizeRecordSettings,
  type RecordSettings,
} from "@/lib/audio/record-settings";
import {
  applyProfileToEq,
  MAX_PROFILES_PER_SCOPE,
  pickScope,
  sanitizeProfiles,
  type ProfileScope,
  type UserProfile,
} from "@/lib/audio/profiles";
import {
  sanitizeClones,
  sanitizeTtsVoiceId,
  MAX_CLONES,
  type ClonedVoice,
} from "@/lib/voice/clones";
import {
  defaultDuckSettings,
  sanitizeDuckSettings,
  type DuckSettings,
} from "@/lib/audio/ducking";

const TAB_IDS: StudioTab[] = ["studio", "record", "synth", "library"];

function clampSec(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}


function sanitizeEditorExpanded(
  value: unknown,
): Partial<Record<StudioTab, boolean>> {
  if (!value || typeof value !== "object") return {};
  const src = value as Record<string, unknown>;
  const out: Partial<Record<StudioTab, boolean>> = {};
  for (const tab of TAB_IDS) {
    if (src[tab] === true) out[tab] = true;
  }
  return out;
}

interface StudioState {
  tab: StudioTab;
  eq: EqState;
  clips: ClipMeta[];
  activeId: string | null;
  query: string;
  loop: boolean;
  monitor: boolean;
  record: RecordSettings;
  takeCount: number;
  profiles: UserProfile[];
  activeByScope: Partial<Record<ProfileScope, string>>;
  clones: ClonedVoice[];
  ttsVoiceId: string;
  duck: DuckSettings;
  mixOnRecord: boolean;
  editorExpanded: Partial<Record<StudioTab, boolean>>;
  autoBackup: boolean;
  fillerPauseThreshold: number;
  chapterPauseSec: number;
  setTab: (tab: StudioTab) => void;
  setEq: (patch: Partial<EqState>) => void;
  replaceEq: (eq: EqState) => void;
  setClips: (clips: ClipMeta[]) => void;
  setActiveId: (id: string | null) => void;
  setQuery: (query: string) => void;
  setLoop: (loop: boolean) => void;
  setMonitor: (monitor: boolean) => void;
  setRecord: (patch: Partial<RecordSettings>) => void;
  bumpTake: () => number;
  saveProfile: (scope: ProfileScope, name: string) => { ok: true; id: string } | { ok: false; error: string };
  applyProfile: (id: string) => void;
  renameProfile: (id: string, name: string) => { ok: true } | { ok: false; error: string };
  deleteProfile: (id: string) => void;
  setTtsVoiceId: (id: string) => void;
  addClone: (voice: ClonedVoice) => { ok: true } | { ok: false; error: string };
  removeClone: (id: string) => void;
  setDuck: (patch: Partial<DuckSettings>) => void;
  setMixOnRecord: (on: boolean) => void;
  setEditorExpanded: (tab: StudioTab, on: boolean) => void;
  setAutoBackup: (on: boolean) => void;
  setFillerPauseThreshold: (sec: number) => void;
  setChapterPauseSec: (sec: number) => void;
}

export const useStudioStore = create<StudioState>()(
  persist(
    (set, get) => ({
      tab: "studio",
      eq: defaultEq(),
      clips: [],
      activeId: null,
      query: "",
      loop: false,
      monitor: false,
      record: defaultRecordSettings(),
      takeCount: 1,
      profiles: [],
      activeByScope: {},
      clones: [],
      ttsVoiceId: "eve",
      duck: defaultDuckSettings(),
      mixOnRecord: true,
      editorExpanded: {},
      autoBackup: true,
      fillerPauseThreshold: 0.8,
      chapterPauseSec: 2,
      setTab: (tab) => set({ tab }),
      setEq: (patch) => set((s) => ({ eq: { ...s.eq, ...patch } })),
      replaceEq: (eq) => set({ eq }),
      setClips: (clips) => set({ clips }),
      setActiveId: (activeId) => set({ activeId }),
      setQuery: (query) => set({ query }),
      setLoop: (loop) => set({ loop }),
      setMonitor: (monitor) => set((s) => ({ monitor, record: { ...s.record, monitor } })),
      setRecord: (patch) =>
        set((s) => {
          const record = { ...s.record, ...patch };
          return { record, monitor: record.monitor };
        }),
      bumpTake: () => {
        const n = get().takeCount;
        set({ takeCount: n + 1 });
        return n;
      },
      saveProfile: (scope, name) => {
        const trimmed = name.trim().slice(0, 48);
        if (!trimmed) return { ok: false, error: "Введите название" };
        const { eq, profiles } = get();
        const inScope = profiles.filter((p) => p.scope === scope);
        const same = inScope.find((p) => p.name.toLowerCase() === trimmed.toLowerCase());
        if (same) {
          const updated: UserProfile = {
            ...same,
            name: trimmed,
            createdAt: Date.now(),
            patch: pickScope(eq, scope),
          };
          set({
            profiles: profiles.map((p) => (p.id === same.id ? updated : p)),
            activeByScope: { ...get().activeByScope, [scope]: same.id },
          });
          return { ok: true, id: same.id };
        }
        if (inScope.length >= MAX_PROFILES_PER_SCOPE) {
          return {
            ok: false,
            error: `Лимит ${MAX_PROFILES_PER_SCOPE} профилей в этой группе`,
          };
        }
        const id =
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const profile: UserProfile = {
          id,
          name: trimmed,
          scope,
          createdAt: Date.now(),
          patch: pickScope(eq, scope),
        };
        set({
          profiles: [profile, ...profiles],
          activeByScope: { ...get().activeByScope, [scope]: id },
        });
        return { ok: true, id };
      },
      applyProfile: (id) => {
        const { eq, profiles, activeByScope } = get();
        const profile = profiles.find((p) => p.id === id);
        if (!profile) return;
        set({
          eq: applyProfileToEq(eq, profile),
          activeByScope: { ...activeByScope, [profile.scope]: id },
        });
      },
      renameProfile: (id, name) => {
        const trimmed = name.trim().slice(0, 48);
        if (!trimmed) return { ok: false, error: "Введите название" };
        const { profiles } = get();
        const target = profiles.find((p) => p.id === id);
        if (!target) return { ok: false, error: "Профиль не найден" };
        const clash = profiles.some(
          (p) =>
            p.id !== id &&
            p.scope === target.scope &&
            p.name.toLowerCase() === trimmed.toLowerCase(),
        );
        if (clash) return { ok: false, error: "Такое имя уже есть в этой группе" };
        set({
          profiles: profiles.map((p) => (p.id === id ? { ...p, name: trimmed } : p)),
        });
        return { ok: true };
      },
      deleteProfile: (id) =>
        set((s) => {
          const target = s.profiles.find((p) => p.id === id);
          const activeByScope = { ...s.activeByScope };
          if (target && activeByScope[target.scope] === id) {
            delete activeByScope[target.scope];
          }
          return {
            profiles: s.profiles.filter((p) => p.id !== id),
            activeByScope,
          };
        }),
      setTtsVoiceId: (id) => {
        const voiceId = id.trim().toLowerCase();
        if (!/^[a-z0-9_-]{2,32}$/.test(voiceId)) return;
        set({ ttsVoiceId: voiceId });
      },
      addClone: (voice) => {
        const id = voice.id.trim().toLowerCase();
        const name = voice.name.trim().slice(0, 48) || "Мой голос";
        if (!/^[a-z0-9]{8}$/.test(id)) return { ok: false, error: "Неверный ID голоса" };
        const rest = get().clones.filter((c) => c.id !== id);
        if (rest.length >= MAX_CLONES) {
          return { ok: false, error: `Не больше ${MAX_CLONES} своих голосов` };
        }
        set({
          clones: [{ id, name, createdAt: voice.createdAt || Date.now() }, ...rest],
          ttsVoiceId: id,
        });
        return { ok: true };
      },
      removeClone: (id) =>
        set((s) => ({
          clones: s.clones.filter((c) => c.id !== id),
          ttsVoiceId: s.ttsVoiceId === id ? "eve" : s.ttsVoiceId,
        })),
      setDuck: (patch) => set((s) => ({ duck: { ...s.duck, ...patch } })),
      setMixOnRecord: (mixOnRecord) => set({ mixOnRecord }),
      setEditorExpanded: (tab, on) =>
        set((s) => ({
          editorExpanded: { ...s.editorExpanded, [tab]: on },
        })),
      setAutoBackup: (autoBackup) => set({ autoBackup }),
      setFillerPauseThreshold: (sec) =>
        set({ fillerPauseThreshold: clampSec(sec, 0.3, 3, 0.8) }),
      setChapterPauseSec: (sec) =>
        set({ chapterPauseSec: clampSec(sec, 0.8, 6, 2) }),
    }),
    {
      name: "sonara-studio",
      skipHydration: true,
      partialize: (s) => ({
        eq: s.eq,
        loop: s.loop,
        monitor: s.monitor,
        record: s.record,
        takeCount: s.takeCount,
        activeId: s.activeId,
        profiles: s.profiles,
        activeByScope: s.activeByScope,
        clones: s.clones,
        ttsVoiceId: s.ttsVoiceId,
        duck: s.duck,
        mixOnRecord: s.mixOnRecord,
        editorExpanded: s.editorExpanded,
        autoBackup: s.autoBackup,
        fillerPauseThreshold: s.fillerPauseThreshold,
        chapterPauseSec: s.chapterPauseSec,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<StudioState>;
        const clones = sanitizeClones(p.clones);
        return {
          ...current,
          ...p,
          eq: { ...defaultEq(), ...(p.eq ?? {}) },
          record: sanitizeRecordSettings(p.record),
          takeCount: typeof p.takeCount === "number" ? p.takeCount : 1,
          profiles: sanitizeProfiles(p.profiles),
          activeByScope: p.activeByScope ?? {},
          clones,
          ttsVoiceId: sanitizeTtsVoiceId(p.ttsVoiceId, clones),
          duck: sanitizeDuckSettings(p.duck),
          mixOnRecord: p.mixOnRecord !== false,
          editorExpanded: sanitizeEditorExpanded(p.editorExpanded),
          autoBackup: p.autoBackup !== false,
          fillerPauseThreshold: clampSec(p.fillerPauseThreshold, 0.3, 3, 0.8),
          chapterPauseSec: clampSec(p.chapterPauseSec, 0.8, 6, 2),
        };
      },
    },
  ),
);


