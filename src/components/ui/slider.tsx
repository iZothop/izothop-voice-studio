import * as React from "react";
import { cn } from "@/lib/utils";
import { sliderTicks } from "@/lib/ui/slider-ticks";
import { useThumbDrag } from "./use-thumb-drag";

function TickMarks({
  min,
  max,
  step,
  orientation,
}: {
  min: number;
  max: number;
  step: number;
  orientation: "horizontal" | "vertical";
}) {
  const ticks = sliderTicks(min, max, step);
  const vertical = orientation === "vertical";
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {ticks.map((tick, i) => (
        <span
          key={`${tick.t}-${i}`}
          className={cn(
            "absolute",
            vertical
              ? cn(
                  "left-1/2 h-px -translate-x-1/2 -translate-y-1/2",
                  tick.major ? "w-5 bg-tick-major" : "w-3.5 bg-tick",
                )
              : cn(
                  "top-1/2 w-px -translate-x-1/2 -translate-y-1/2",
                  tick.major ? "h-3.5 bg-tick-major" : "h-2.5 bg-tick",
                ),
          )}
          style={
            vertical
              ? { top: `${(1 - tick.t) * 100}%` }
              : { left: `${tick.t * 100}%` }
          }
        />
      ))}
    </div>
  );
}

type SliderProps = {
  className?: string;
  min?: number;
  max?: number;
  step?: number;
  orientation?: "horizontal" | "vertical";
  value?: number[];
  onValueChange?: (value: number[]) => void;
  disabled?: boolean;
  "aria-label"?: string;
};

const Slider = React.forwardRef<HTMLDivElement, SliderProps>(
  (
    {
      className,
      min = 0,
      max = 100,
      step = 1,
      orientation = "horizontal",
      value,
      onValueChange,
      disabled,
      "aria-label": ariaLabel,
    },
    ref,
  ) => {
    const current = value?.[0] ?? min;
    const trackRef = React.useRef<HTMLDivElement>(null);
    const numericStep = typeof step === "number" && step > 0 ? step : 0.01;
    const bind = useThumbDrag({
      axis: orientation === "vertical" ? "y" : "x",
      min,
      max,
      value: current,
      step: numericStep,
      onChange: (v) => onValueChange?.([v]),
      trackRef,
    });
    const span = max - min || 1;
    const t = Math.max(0, Math.min(1, (current - min) / span));
    const vertical = orientation === "vertical";

    const nudge = (dir: number) => {
      if (disabled) return;
      const next = Math.max(min, Math.min(max, current + dir * numericStep));
      onValueChange?.([Number(next.toFixed(4))]);
    };

    return (
      <div
        ref={(node) => {
          trackRef.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        className={cn(
          "relative select-none",
          vertical ? "h-40 w-11" : "h-11 w-full",
          className,
        )}
      >
        <div className="pointer-events-none absolute inset-0">
          <TickMarks min={min} max={max} step={numericStep} orientation={orientation} />
          {vertical ? (
            <>
              <span className="absolute left-1/2 top-0 z-[1] h-full w-1.5 -translate-x-1/2 rounded-full bg-elevated" />
              <span
                className="absolute bottom-0 left-1/2 z-[1] w-1.5 -translate-x-1/2 rounded-full bg-primary"
                style={{ height: `${t * 100}%` }}
              />
            </>
          ) : (
            <>
              <span className="absolute inset-x-0 top-1/2 z-[1] h-1.5 -translate-y-1/2 rounded-full bg-elevated" />
              <span
                className="absolute left-0 top-1/2 z-[1] h-1.5 -translate-y-1/2 rounded-full bg-primary"
                style={{ width: `${t * 100}%` }}
              />
            </>
          )}
        </div>
        <button
          type="button"
          {...(disabled ? {} : bind)}
          disabled={disabled}
          className="absolute z-10 flex size-11 touch-none cursor-grab items-center justify-center rounded-full bg-transparent active:cursor-grabbing disabled:pointer-events-none disabled:opacity-50"
          style={
            vertical
              ? { left: "50%", top: `${(1 - t) * 100}%`, transform: "translate(-50%, -50%)" }
              : { top: "50%", left: `${t * 100}%`, transform: "translate(-50%, -50%)" }
          }
          role="slider"
          aria-label={ariaLabel}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={current}
          aria-orientation={orientation}
          aria-disabled={disabled || undefined}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowUp") {
              e.preventDefault();
              nudge(1);
            }
            if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
              e.preventDefault();
              nudge(-1);
            }
            if (e.key === "Home") {
              e.preventDefault();
              onValueChange?.([min]);
            }
            if (e.key === "End") {
              e.preventDefault();
              onValueChange?.([max]);
            }
          }}
        >
          <span className="block size-4 rounded-full border border-border bg-foreground shadow-border" />
        </button>
      </div>
    );
  },
);
Slider.displayName = "Slider";

export { Slider, TickMarks };
