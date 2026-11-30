import type { Marker } from "./types";

export function sanitizeMarkers(raw: unknown, duration?: number): Marker[] {
  if (!Array.isArray(raw)) return [];
  const out: Marker[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    let t: number | null = null;
    let label: string | undefined;
    if (typeof item === "number" && Number.isFinite(item)) t = item;
    else if (item && typeof item === "object") {
      const o = item as Record<string, unknown>;
      if (typeof o.t === "number") t = o.t;
      else if (typeof o.time === "number") t = o.time;
      if (typeof o.label === "string" && o.label.trim()) label = o.label.trim().slice(0, 48);
    }
    if (t === null || t < 0) continue;
    if (duration !== undefined && t > duration + 0.05) continue;
    const key = Math.round(t * 100);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label ? { t: Number(t.toFixed(2)), label } : { t: Number(t.toFixed(2)) });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

export function fromSeconds(times: number[], duration?: number): Marker[] {
  return sanitizeMarkers(times, duration);
}

export function shiftMarkers(markers: Marker[], delta: number, duration?: number): Marker[] {
  return sanitizeMarkers(
    markers.map((m) => ({ ...m, t: m.t + delta })),
    duration,
  );
}

export function deleteRangeFromMarkers(
  markers: Marker[],
  start: number,
  end: number,
): Marker[] {
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  const span = Math.max(0, b - a);
  const next: Marker[] = [];
  for (const m of markers) {
    if (m.t >= a - 1e-3 && m.t <= b + 1e-3) continue;
    if (m.t > b) next.push({ ...m, t: Number((m.t - span).toFixed(2)) });
    else next.push(m);
  }
  return sanitizeMarkers(next);
}

export function nextMarker(markers: Marker[], time: number, dir: 1 | -1): Marker | null {
  if (!markers.length) return null;
  if (dir > 0) return markers.find((m) => m.t > time + 0.04) ?? null;
  const before = markers.filter((m) => m.t < time - 0.04);
  return before.length ? before[before.length - 1]! : null;
}
