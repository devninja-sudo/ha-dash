import { z } from "zod";

export const BUILDER_AGGREGATIONS = ["none", "avg", "min", "max", "sum"] as const;
const labelName = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).max(256);

/** Strukturierte Diagrammabfrage; daraus wird der PromQL-Ausdruck erzeugt. */
export const chartBuilderSchema = z.object({
  metric: z.string().regex(/^[a-zA-Z_:][a-zA-Z0-9_:]*$/).max(256),
  unit: z.string().max(40).optional(),
  filters: z.array(z.object({
    label: labelName,
    values: z.array(z.string().min(1).max(256)).min(1).max(50),
  }).strict()).max(10),
  /** Zählerwerte (z. B. kWh gesamt) als Zuwachs pro Stunde statt als Gesamtstand darstellen. */
  perHour: z.boolean().optional(),
  aggregation: z.enum(BUILDER_AGGREGATIONS),
  groupBy: labelName.optional(),
}).strict();

export type ChartBuilder = z.infer<typeof chartBuilderSchema>;

const quote = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function buildExpression(builder: ChartBuilder): string {
  const matchers = builder.filters.map(({ label, values }) => values.length === 1
    ? `${label}="${quote(values[0] ?? "")}"`
    : `${label}=~"${quote(values.map(escapeRegex).join("|"))}"`);
  const base = `${builder.metric}${matchers.length ? `{${matchers.join(",")}}` : ""}`;
  const selector = builder.perHour ? `increase(${base}[1h])` : base;
  if (builder.aggregation === "none") return selector;
  return `${builder.aggregation}${builder.groupBy ? ` by (${builder.groupBy})` : ""}(${selector})`;
}

const UNIT_SUFFIXES: Record<string, string> = {
  celsius: "°C", fahrenheit: "°F", percent: "%", kwh: "kWh", wh: "Wh", watt: "W", kw: "kW",
  volt: "V", ampere: "A", hpa: "hPa", bar: "bar", lux: "lx", ppm: "ppm", db: "dB", hz: "Hz",
  mbit_s: "Mbit/s", km_h: "km/h", m_s: "m/s", mm: "mm", cubic_m: "m³", eur: "€",
};

/** Die HA-Prometheus-Schnittstelle kodiert die Einheit im Metriknamen (z. B. `…_celsius`). */
export function unitOfMetric(name: string): string | undefined {
  for (const [key, unit] of Object.entries(UNIT_SUFFIXES)) if (name.endsWith(`_${key}`)) return unit;
  return undefined;
}
