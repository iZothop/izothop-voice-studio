import { defaultEq, type EqState } from "./types";

export const PROFILE_SCOPES = [
  { id: "all", label: "Все настройки", short: "Общий" },
  { id: "eq", label: "Эквалайзер", short: "EQ" },
  { id: "voice", label: "Голос", short: "Голос" },
  { id: "dynamics", label: "Динамика", short: "Динамика" },
  { id: "space", label: "Пространство", short: "Пространство" },
] as const;

export type ProfileScope = (typeof PROFILE_SCOPES)[number]["id"];

export const MAX_PROFILES_PER_SCOPE = 48;

export interface UserProfile {
  id: string;
  name: string;
  scope: ProfileScope;
  createdAt: number;
  patch: Partial<EqState>;
}

export function scopeMeta(scope: ProfileScope) {
  return PROFILE_SCOPES.find((s) => s.id === scope)!;
}

export function pickScope(eq: EqState, scope: ProfileScope): Partial<EqState> {
  switch (scope) {
    case "all":
      return structuredClone(eq);
    case "eq":
      return { bands: [...eq.bands] };
    case "voice":
      return {
        pitch: eq.pitch,
        formant: eq.formant,
        speed: eq.speed,
        presence: eq.presence,
        air: eq.air,
        lowShelf: eq.lowShelf,
        highShelf: eq.highShelf,
      };
    case "dynamics":
      return {
        compressor: { ...eq.compressor },
        gate: { ...eq.gate },
        deesser: { ...eq.deesser },
        limiter: eq.limiter,
      };
    case "space":
      return {
        reverb: { ...eq.reverb },
        delay: { ...eq.delay },
        warmth: eq.warmth,
        width: eq.width,
        outputGain: eq.outputGain,
        fadeIn: eq.fadeIn,
        fadeOut: eq.fadeOut,
        normalize: eq.normalize,
        loudnessTarget: eq.loudnessTarget,
      };
  }
}

export function mergeEq(base: EqState, patch: Partial<EqState>): EqState {
  return {
    ...base,
    ...patch,
    bands: patch.bands ? [...patch.bands] : [...base.bands],
    compressor: { ...base.compressor, ...patch.compressor },
    gate: { ...base.gate, ...patch.gate },
    deesser: { ...base.deesser, ...patch.deesser },
    reverb: { ...base.reverb, ...patch.reverb },
    delay: { ...base.delay, ...patch.delay },
  };
}

export function applyProfileToEq(eq: EqState, profile: UserProfile): EqState {
  if (profile.scope === "all") {
    return mergeEq(defaultEq(), profile.patch);
  }
  return mergeEq(eq, profile.patch);
}

export function nextProfileName(scope: ProfileScope, existing: UserProfile[]): string {
  const prefix = scopeMeta(scope).short;
  const used = new Set(
    existing
      .filter((p) => p.scope === scope)
      .map((p) => p.name.trim().toLowerCase()),
  );
  for (let i = 1; i <= MAX_PROFILES_PER_SCOPE; i++) {
    const name = `${prefix} ${i}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return `${prefix} ${Date.now().toString().slice(-4)}`;
}

export function sanitizeProfiles(raw: unknown): UserProfile[] {
  if (!Array.isArray(raw)) return [];
  const counts: Partial<Record<ProfileScope, number>> = {};
  const out: UserProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const p = item as Partial<UserProfile>;
    if (!p.id || !p.name || !p.scope || !p.patch) continue;
    if (!PROFILE_SCOPES.some((s) => s.id === p.scope)) continue;
    const n = counts[p.scope] ?? 0;
    if (n >= MAX_PROFILES_PER_SCOPE) continue;
    counts[p.scope] = n + 1;
    out.push({
      id: String(p.id),
      name: String(p.name).slice(0, 48),
      scope: p.scope,
      createdAt: typeof p.createdAt === "number" ? p.createdAt : Date.now(),
      patch: p.patch,
    });
  }
  return out;
}
