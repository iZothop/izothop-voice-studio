"use client";

import { useEffect, useRef } from "react";
import { getEngine } from "@/lib/audio/engine";
import { cn } from "@/lib/utils";

function buildPeaks(buffer: AudioBuffer, width: number): { min: Float32Array; max: Float32Array } {
  const ch = buffer.getChannelData(0);
  const min = new Float32Array(width);
  const max = new Float32Array(width);
  const step = Math.max(1, Math.floor(ch.length / width));
  for (let x = 0; x < width; x++) {
    let lo = 1;
    let hi = -1;
    const start = x * step;
    for (let i = 0; i < step; i++) {
      const v = ch[start + i] ?? 0;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[x] = lo;
    max[x] = hi;
  }
  return { min, max };
}

export function Waveform({
  className,
  live = false,
}: {
  className?: string;
  live?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const engine = getEngine();
    let raf = 0;
    const data = new Uint8Array(2048);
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
      if (buf && !live) {
        const key = `${buf.length}:${buf.sampleRate}:${w}`;
        if (peakKey !== key) {
          peaks = buildPeaks(buf, w);
          peakKey = key;
        }
        if (peaks) {
          ctx2d.beginPath();
          ctx2d.strokeStyle = "rgba(201, 207, 216, 0.85)";
          ctx2d.lineWidth = 1.25;
          for (let x = 0; x < w; x++) {
            const y1 = (0.5 - peaks.min[x]! * 0.46) * h;
            const y2 = (0.5 - peaks.max[x]! * 0.46) * h;
            ctx2d.moveTo(x, y1);
            ctx2d.lineTo(x, y2);
          }
          ctx2d.stroke();
        }

        if (engine.status === "playing" || engine.status === "paused") {
          const t = engine.currentTime();
          const x = (t / buf.duration) * w;
          ctx2d.fillStyle = "rgba(243, 241, 236, 0.85)";
          ctx2d.fillRect(x, 8, 1.5, h - 16);
        }
      } else {
        engine.getTimeData(data);
        const ctxLen = data.length;
        const len = Math.min(engine.analyserSize() * 2, ctxLen);
        ctx2d.beginPath();
        ctx2d.strokeStyle = "rgba(201, 207, 216, 0.9)";
        ctx2d.lineWidth = 1.5;
        for (let i = 0; i < len; i++) {
          const x = (i / Math.max(1, len - 1)) * w;
          const v = (data[i]! - 128) / 128;
          const y = h / 2 + v * (h * 0.42);
          if (i === 0) ctx2d.moveTo(x, y);
          else ctx2d.lineTo(x, y);
        }
        ctx2d.stroke();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [live]);

  return (
    <canvas
      ref={canvasRef}
      className={cn("h-full w-full", className)}
      aria-hidden
    />
  );
}

export function Spectrum({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const engine = getEngine();
    const data = new Uint8Array(1024);
    let raf = 0;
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
      engine.getFrequencyData(data);
      const bins = engine.analyserSize();
      const barW = w / 64;
      for (let i = 0; i < 64; i++) {
        const idx = Math.floor((i / 64) * bins);
        const v = (data[idx] ?? 0) / 255;
        const bh = v * h;
        ctx2d.fillStyle = `rgba(201, 207, 216, ${0.08 + v * 0.28})`;
        ctx2d.fillRect(i * barW, h - bh, barW - 1, bh);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={canvasRef} className={cn("h-full w-full", className)} aria-hidden />;
}

export function Meter({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const engine = getEngine();
    let raf = 0;
    const loop = () => {
      const peak = engine.peakLevel();
      el.style.transform = `scaleY(${Math.min(1, peak * 1.4)})`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div
      className={cn(
        "relative h-full w-1.5 overflow-hidden rounded-full bg-elevated",
        className,
      )}
    >
      <div
        ref={ref}
        className="absolute inset-x-0 bottom-0 h-full origin-bottom rounded-full bg-meter"
        style={{ transform: "scaleY(0)" }}
      />
    </div>
  );
}
