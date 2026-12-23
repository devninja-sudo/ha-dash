import { z } from "zod";

const sizeSchema = z.enum(["compact", "half", "wide"]);
const entityId = z.string().max(255);
const common = { id: z.string().min(1).max(128), size: sizeSchema };
const energySchema = z.object({
  ...common, type: z.literal("energy"),
  solar: entityId, grid: entityId, home: entityId, battery: entityId, batteryLevel: entityId,
  batteryPositive: z.enum(["charge", "discharge"]),
}).strict();
const chartSchema = z.object({
  ...common, type: z.literal("chart"), title: z.string().max(80),
  expression: z.string().max(8192), unit: z.string().max(40),
  presentation: z.enum(["line", "bar"]),
}).strict();
const entitiesSchema = z.object({
  ...common, type: z.literal("entities"), title: z.string().max(80),
  ids: z.array(entityId.min(1)).max(30),
}).strict();
const dashboardConfigSchema = z.object({
  version: z.literal(2),
  widgets: z.array(z.discriminatedUnion("type", [energySchema, chartSchema, entitiesSchema])).max(12),
}).strict().refine(
  (config) => new Set(config.widgets.map((widget) => widget.id)).size === config.widgets.length,
  "Widget-IDs müssen eindeutig sein",
);
const legacySchema = z.object({
  energy: energySchema.omit({ id: true, type: true }),
  chart: chartSchema.omit({ id: true, type: true, title: true, presentation: true }),
  entities: entitiesSchema.omit({ id: true, type: true, title: true }),
}).strict();

export type DashboardConfig = z.infer<typeof dashboardConfigSchema>;
export type WidgetConfig = DashboardConfig["widgets"][number];
export type EnergyConfig = Extract<WidgetConfig, { type: "energy" }>;
export type ChartConfig = Extract<WidgetConfig, { type: "chart" }>;
export type EntityConfig = Extract<WidgetConfig, { type: "entities" }>;
export const CONFIG_KEY = "ha-dash.dashboard.v2";
export const LEGACY_CONFIG_KEY = "ha-dash.dashboard.v1";

export function newWidget(type: WidgetConfig["type"], id: string): WidgetConfig {
  if (type === "energy") return {
    type, id, size: "half", solar: "", grid: "", home: "", battery: "", batteryLevel: "", batteryPositive: "charge",
  };
  if (type === "chart") return { type, id, size: "half", title: "", expression: "", unit: "", presentation: "line" };
  return { type, id, size: "wide", title: "", ids: [] };
}

export const defaultConfig: DashboardConfig = {
  version: 2,
  widgets: [newWidget("energy", "energy"), newWidget("chart", "chart"), newWidget("entities", "entities")],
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
