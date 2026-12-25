import { z } from "zod";
import { dashboardConfigSchema, type DashboardConfig, type WidgetConfig, type EnergyConfig } from "../../../shared/dashboard.js";

const legacySchema = z.object({
  energy: z.object({
    size: z.enum(["compact", "half", "wide"]),
    solar: z.string().max(255),
    grid: z.string().max(255),
    home: z.string().max(255),
    battery: z.string().max(255),
    batteryLevel: z.string().max(255),
    batteryPositive: z.enum(["charge", "discharge"]),
  }).strict(),
  chart: z.object({
    size: z.enum(["compact", "half", "wide"]),
    expression: z.string().max(8192),
    unit: z.string().max(40),
  }).strict(),
  entities: z.object({
    size: z.enum(["compact", "half", "wide"]),
    ids: z.array(z.string().min(1).max(255)).max(30),
  }).strict(),
}).strict();

export type { DashboardConfig, WidgetConfig, EnergyConfig, GaugeConfig, TextConfig, ClockConfig } from "../../../shared/dashboard.js";
export type ChartConfig = Extract<WidgetConfig, { type: "chart" }>;
export type EntityConfig = Extract<WidgetConfig, { type: "entities" }>;
export const CONFIG_KEY = "ha-dash.dashboard.v2";
export const LEGACY_CONFIG_KEY = "ha-dash.dashboard.v1";

export function newWidget(type: WidgetConfig["type"], id: string): WidgetConfig {
  if (type === "energy") return {
    type, id, size: "half", solar: "", grid: "", home: "", battery: "", batteryLevel: "", batteryPositive: "charge",
  };
  if (type === "chart") return { type, id, size: "half", title: "", expression: "", unit: "", presentation: "line" };
  if (type === "gauge") return { type, id, size: "compact", title: "", entity: "", min: 0, max: 100 };
  if (type === "text") return { type, id, size: "compact", title: "", text: "" };
  if (type === "clock") return { type, id, size: "compact", title: "", showDate: true, showSeconds: false };
  return { type, id, size: "wide", title: "", ids: [] };
}

export const defaultConfig: DashboardConfig = {
  version: 2,
  widgets: [],
};

export function readConfig(storage: Pick<Storage, "getItem">): { config: DashboardConfig; error?: string } {
  try {
    const saved = storage.getItem(CONFIG_KEY);
    if (saved !== null) {
      const result = dashboardConfigSchema.safeParse(JSON.parse(saved));
      return result.success
        ? { config: result.data }
        : { config: defaultConfig, error: "Dashboard-Konfiguration ungültig." };
    }
    const legacy = storage.getItem(LEGACY_CONFIG_KEY);
    if (legacy === null) return { config: defaultConfig };
    const result = legacySchema.safeParse(JSON.parse(legacy));
    if (!result.success) return { config: defaultConfig, error: "Dashboard-Konfiguration ungültig." };
    return { config: {
      version: 2,
      widgets: [
        { ...result.data.energy, type: "energy", id: "energy" },
        { ...result.data.chart, type: "chart", id: "chart", title: "", presentation: "line" },
        { ...result.data.entities, type: "entities", id: "entities", title: "" },
      ],
    } };
  } catch {
    return { config: defaultConfig, error: "Dashboard-Konfiguration nicht lesbar." };
  }
}

export function parseEntityIds(value: string): string[] {
  return [...new Set(value.split(/[\n,]/).map((id) => id.trim()).filter(Boolean))];
}

export function validateConfig(value: unknown): DashboardConfig {
  return dashboardConfigSchema.parse(value);
}
