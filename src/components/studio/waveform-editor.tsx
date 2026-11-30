"use client";

import { useEffect, useRef, type PointerEvent, type WheelEvent } from "react";
import { getEngine } from "@/lib/audio/engine";
import { cn } from "@/lib/utils";
import type { Marker } from "@/lib/audio/types";

export type Region = { start: number; end: number };

function buildPeaks(
  buffer: AudioBuffer,
  width: number,
  viewStart: number,
  viewEnd: number,
): { min: Float32Array; max: Float32Array } {
  const ch = buffer.getChannelData(0);
  const min = new Float32Array(width);
  const max = new Float32Array(width);
  const start = Math.max(0, Math.floor(viewStart * buffer.sampleRate));
  const end = Math.min(ch.length, Math.ceil(viewEnd * buffer.sampleRate));
  const span = Math.max(1, end - start);
  for (let x = 0; x < width; x++) {
    let lo = 1;
    let hi = -1;
    const a = start + Math.floor((x / width) * span);
    const b = start + Math.floor(((x + 1) / width) * span);
    for (let i = a; i < Math.max(a + 1, b); i++) {
      const v = ch[i] ?? 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[x] = lo;
    max[x] = hi;
  }
  return { min, max };
}

export function WaveformEditor({
  className,
  selection,
  onSelection,
  onSeek,
  viewStart,
  viewEnd,
  onViewChange,
  markers = [],
}: {
  className?: string;
  selection: Region | null;
  onSelection: (sel: Region | null) => void;
  onSeek: (t: number) => void;
  viewStart: number;
  viewEnd: number;
  onViewChange: (start: number, end: number) => void;
  markers?: Marker[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const selRef = useRef(selection);
  const viewRef = useRef({ start: viewStart, end: viewEnd });
  const markRef = useRef(markers);
  selRef.current = selection;
  viewRef.current = { start: viewStart, end: viewEnd };
  markRef.current = markers;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const engine = getEngine();
    let raf = 0;
    let peaks: { min: Float32Array; max: Float32Array } | null = null;
    let peakKey = "";

    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w < 2 || h < 2) {
        raf = requestAnimationFrame(draw);
        return;
      }
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2d.clearRect(0, 0, w, h);

      const buf = engine.buffer;
      const view = viewRef.current;
      const vis = Math.max(0.01, view.end - view.start);
      if (buf) {
        const key = `${buf.length}:${buf.sampleRate}:${w}:${view.start.toFixed(4)}:${view.end.toFixed(4)}`;
        if (peakKey !== key) {
          peaks = buildPeaks(buf, w, view.start, view.end);
          peakKey = key;
        }
        if (peaks) {
          ctx2d.beginPath();
          ctx2d.strokeStyle = "rgba(201, 207, 216, 0.9)";
          ctx2d.lineWidth = 1.2;
          for (let x = 0; x < w; x++) {
            const y1 = (0.5 - peaks.min[x]! * 0.46) * h;
            const y2 = (0.5 - peaks.max[x]! * 0.46) * h;
            ctx2d.moveTo(x + 0.5, y1);
            ctx2d.lineTo(x + 0.5, y2);
          }
          ctx2d.stroke();
        }

        const sel = selRef.current;
        if (sel) {
          const a = ((Math.min(sel.start, sel.end) - view.start) / vis) * w;
          const b = ((Math.max(sel.start, sel.end) - view.start) / vis) * w;
          ctx2d.fillStyle = "rgba(196, 92, 74, 0.28)";
          ctx2d.fillRect(a, 0, Math.max(1, b - a), h);
          ctx2d.strokeStyle = "rgba(196, 92, 74, 0.9)";
          ctx2d.lineWidth = 1;
          ctx2d.strokeRect(a + 0.5, 0.5, Math.max(1, b - a), h - 1);
        }

        for (const m of markRef.current) {
          const x = ((m.t - view.start) / vis) * w;
          if (x < -2 || x > w + 2) continue;
          ctx2d.fillStyle = "rgba(196, 92, 74, 0.95)";
          ctx2d.fillRect(x, 0, 2, h);
          ctx2d.beginPath();
          ctx2d.moveTo(x, 0);
          ctx2d.lineTo(x + 5, 0);
          ctx2d.lineTo(x, 8);
          ctx2d.closePath();
          ctx2d.fill();
        }

        if (engine.status === "playing" || engine.status === "paused" || engine.currentTime() > 0) {
          const t = engine.currentTime();
          const x = ((t - view.start) / vis) * w;
          if (x >= 0 && x <= w) {
            ctx2d.fillStyle = "rgba(243, 241, 236, 0.9)";
            ctx2d.fillRect(x, 4, 1.5, h - 8);
          }
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  function timeAt(clientX: number): number {
    const canvas = canvasRef.current;
    const engine = getEngine();
    if (!canvas || !engine.buffer) return 0;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const vis = Math.max(0.01, viewRef.current.end - viewRef.current.start);
    return viewRef.current.start + x * vis;
  }

  const drag = useRef<{ origin: number; moved: boolean; pointers: Map<number, number> }>({
    origin: 0,
    moved: false,
    pointers: new Map(),
  });
  const pinch = useRef<{ dist: number; mid: number; vStart: number; vEnd: number } | null>(null);

  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drag.current.pointers.set(e.pointerId, e.clientX);
    if (drag.current.pointers.size === 2) {
      const pts = [...drag.current.pointers.values()];
      pinch.current = {
        dist: Math.abs(pts[0]! - pts[1]!),
        mid: timeAt((pts[0]! + pts[1]!) / 2),
        vStart: viewRef.current.start,
        vEnd: viewRef.current.end,
      };
      return;
    }
    const t = timeAt(e.clientX);
    drag.current.origin = t;
    drag.current.moved = false;
  }

  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    if (drag.current.pointers.has(e.pointerId)) {
      drag.current.pointers.set(e.pointerId, e.clientX);
    }
    if (drag.current.pointers.size === 2 && pinch.current) {
      const pts = [...drag.current.pointers.values()];
      const dist = Math.abs(pts[0]! - pts[1]!);
      if (pinch.current.dist > 4) {
        const scale = pinch.current.dist / Math.max(4, dist);
        zoomAround(pinch.current.mid, scale, pinch.current.vStart, pinch.current.vEnd);
      }
      return;
    }
    if (!drag.current.pointers.has(e.pointerId) || pinch.current) return;
    const t = timeAt(e.clientX);
    if (Math.abs(t - drag.current.origin) > 0.01) drag.current.moved = true;
    if (drag.current.moved) {
      onSelection({
        start: Math.min(drag.current.origin, t),
        end: Math.max(drag.current.origin, t),
      });
    }
  }

  function onPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    drag.current.pointers.delete(e.pointerId);
    if (drag.current.pointers.size < 2) pinch.current = null;
    if (drag.current.pointers.size > 0) return;
    if (!drag.current.moved) {
      onSeek(timeAt(e.clientX));
    }
  }

  function zoomAround(center: number, scale: number, vStart = viewRef.current.start, vEnd = viewRef.current.end) {
    const engine = getEngine();
    const dur = engine.buffer?.duration ?? 0;
    if (dur <= 0) return;
    const vis = Math.max(0.05, (vEnd - vStart) * scale);
    const clampedVis = Math.min(dur, Math.max(0.05, vis));
    let start = center - (center - vStart) * (clampedVis / Math.max(0.01, vEnd - vStart));
    let end = start + clampedVis;
    if (start < 0) {
      start = 0;
      end = clampedVis;
    }
    if (end > dur) {
      end = dur;
      start = Math.max(0, end - clampedVis);
    }
    onViewChange(start, end);
  }

  function onWheel(e: WheelEvent<HTMLCanvasElement>) {
    if (!getEngine().buffer) return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    zoomAround(timeAt(e.clientX), factor);
  }

  return (
    <canvas
      ref={canvasRef}
      className={cn("h-full w-full touch-none", className)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      role="slider"
      aria-label="Волна. Перетащите, чтобы выделить; коснитесь, чтобы перемотать"
    />
  );
}
