export type SliderTick = { t: number; major: boolean };

export function sliderTicks(min: number, max: number, step: number): SliderTick[] {
  const range = max - min;
  if (!(range > 0) || !Number.isFinite(range)) return [];

  const integerStep = Number.isInteger(step) && step >= 1;
  const halfStep = Math.abs(step - 0.5) < 1e-9;
  const bindToStep = integerStep || halfStep;

  if (bindToStep) {
    const n = Math.round(range / step);
    const maxMarks = 25;
    const stride = Math.max(1, Math.ceil(n / maxMarks));
    const out: SliderTick[] = [];
    for (let i = 0; i <= n; i += stride) {
      const value = min + i * step;
      out.push({
        t: (value - min) / range,
        major: i === 0 || i === n || Math.abs(value) < 1e-9,
      });
    }
    const last = out[out.length - 1];
    if (!last || last.t < 0.999) out.push({ t: 1, major: true });
    return out;
  }

  const marks = 9;
  return Array.from({ length: marks }, (_, i) => ({
    t: i / (marks - 1),
    major: i === 0 || i === marks - 1 || i === (marks - 1) / 2,
  }));
}
