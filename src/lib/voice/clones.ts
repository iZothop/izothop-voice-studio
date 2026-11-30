import { TTS_VOICES } from "./voices";

export type ClonedVoice = {
  id: string;
  name: string;
  createdAt: number;
};

export const MAX_CLONES = 12;

const BUILTIN = new Set<string>(TTS_VOICES.map((v) => v.id));

export function sanitizeClones(raw: unknown): ClonedVoice[] {
  if (!Array.isArray(raw)) return [];
  const out: ClonedVoice[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<ClonedVoice>;
    const id = String(row.id ?? "").trim().toLowerCase();
    const name = String(row.name ?? "").trim().slice(0, 48);
    if (!/^[a-z0-9]{8}$/.test(id) || !name) continue;
    if (out.some((v) => v.id === id)) continue;
    out.push({
      id,
      name,
      createdAt: typeof row.createdAt === "number" ? row.createdAt : Date.now(),
    });
    if (out.length >= MAX_CLONES) break;
  }
  return out;
}

export function sanitizeTtsVoiceId(raw: unknown, clones: ClonedVoice[]): string {
  const id = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (BUILTIN.has(id) || clones.some((c) => c.id === id)) return id;
  return "eve";
}
