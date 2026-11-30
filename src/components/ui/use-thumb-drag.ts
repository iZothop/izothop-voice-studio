import { useMemo, useRef, type PointerEvent, type RefObject } from "react";

export function useThumbDrag({
  axis,
  min,
  max,
  value,
  step = 0.5,
  onChange,
  trackRef,
}: {
  axis: "x" | "y";
  min: number;
  max: number;
  value: number;
  step?: number;
  onChange: (v: number) => void;
  trackRef: RefObject<HTMLElement | null>;
}) {
  const startRef = useRef({ value: 0, pos: 0, size: 1 });
  const latest = useRef({ min, max, value, step, onChange, axis });
  latest.current = { min, max, value, step, onChange, axis };

  return useMemo(() => {
    const onPointerDown = (e: PointerEvent<HTMLElement>) => {
      e.stopPropagation();
      e.preventDefault();
      const track = trackRef.current;
      const rect = track?.getBoundingClientRect();
      const size = axis === "y" ? (rect?.height ?? 160) : (rect?.width ?? 160);
      startRef.current = {
        value: latest.current.value,
        pos: axis === "y" ? e.clientY : e.clientX,
        size: Math.max(1, size),
      };
      e.currentTarget.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const { min: lo, max: hi, step: snap, onChange: emit, axis: ax } = latest.current;
      const { value: origin, pos, size } = startRef.current;
      const now = ax === "y" ? e.clientY : e.clientX;
      const delta = ax === "y" ? pos - now : now - pos;
      let next = origin + (delta / size) * (hi - lo);
      next = Math.max(lo, Math.min(hi, next));
      if (snap > 0) next = Math.round(next / snap) * snap;
      emit(Number(next.toFixed(4)));
    };

    return { onPointerDown, onPointerMove };
  }, [axis, trackRef]);
}
