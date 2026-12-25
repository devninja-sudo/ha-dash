import { z } from "zod";

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** Grafana-ähnlich: `base` gilt unterhalb des ersten Schritts, danach gilt die Farbe des höchsten erreichten Schritts. */
export const thresholdSetSchema = z.object({
  base: color,
  steps: z.array(z.object({ value: z.number().finite(), color }).strict()).max(8),
}).strict();

export type ThresholdSet = z.infer<typeof thresholdSetSchema>;

export const DEFAULT_THRESHOLDS: ThresholdSet = {
  base: "#83cbb0",
  steps: [{ value: 70, color: "#e7c889" }, { value: 90, color: "#e5a89a" }],
};

export function thresholdColor(set: ThresholdSet | undefined, value: number): string | undefined {
  if (!set || !Number.isFinite(value)) return undefined;
  let result = set.base;
  for (const step of [...set.steps].sort((a, b) => a.value - b.value)) if (value >= step.value) result = step.color;
  return result;
}

/** Farbsegmente für ECharts (`axisLine.lineStyle.color`) über den Bereich min–max. */
export function gaugeSegments(set: ThresholdSet | undefined, min: number, max: number): [number, string][] {
  if (!set) return [[1, "#83cbb0"]];
  const sorted = [...set.steps].filter((step) => step.value > min && step.value < max).sort((a, b) => a.value - b.value);
  const segments: [number, string][] = [];
  let color = thresholdColor(set, min) ?? set.base;
  for (const step of sorted) {
    segments.push([(step.value - min) / (max - min), color]);
    color = step.color;
  }
  segments.push([1, color]);
  return segments;
}
