import { z } from "zod";
import { canPlace, GRID_COLUMNS, GRID_ROWS, MIN_WIDGET_HEIGHT, MIN_WIDGET_WIDTH } from "./layout.js";

const sizeSchema = z.enum(["compact", "half", "wide"]);
const entityId = z.string().max(255);
const layoutSchema = z.object({
  x: z.number().int().min(0).max(GRID_COLUMNS - MIN_WIDGET_WIDTH),
  y: z.number().int().min(0).max(GRID_ROWS - MIN_WIDGET_HEIGHT),
  w: z.number().int().min(MIN_WIDGET_WIDTH).max(GRID_COLUMNS),
  h: z.number().int().min(MIN_WIDGET_HEIGHT).max(GRID_ROWS),
}).strict();
const common = { id: z.string().min(1).max(128), size: sizeSchema, layout: layoutSchema.optional() };

const energyWidgetSchema = z.object({
  ...common,
  type: z.literal("energy"),
  solar: entityId,
  grid: entityId,
  home: entityId,
  battery: entityId,
  batteryLevel: entityId,
  batteryPositive: z.enum(["charge", "discharge"]),
}).strict();

const chartWidgetSchema = z.object({
  ...common,
  type: z.literal("chart"),
  title: z.string().max(80),
  expression: z.string().max(8192),
  unit: z.string().max(40),
  presentation: z.enum(["line", "bar"]),
  defaultRange: z.enum(["1h", "6h", "24h", "7T"]).optional(),
  refreshSeconds: z.number().int().min(0).max(3600).refine((value) => value === 0 || value >= 30).optional(),
  lineWidth: z.number().min(1).max(8).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  showLegend: z.boolean().optional(),
  yMin: z.number().finite().optional(),
  yMax: z.number().finite().optional(),
}).strict().refine(
  (chart) => chart.yMin === undefined || chart.yMax === undefined || chart.yMin < chart.yMax,
  "Der untere Achsenwert muss kleiner als der obere sein",
);

const entitiesWidgetSchema = z.object({
  ...common,
  type: z.literal("entities"),
  title: z.string().max(80),
  ids: z.array(entityId.min(1)).max(30),
}).strict();

const textWidgetSchema = z.object({
  ...common,
  type: z.literal("text"),
  title: z.string().max(80),
  text: z.string().max(4000),
}).strict();

const clockWidgetSchema = z.object({
  ...common,
  type: z.literal("clock"),
  title: z.string().max(80),
  showDate: z.boolean(),
  showSeconds: z.boolean(),
}).strict();

export const dashboardConfigSchema = z.object({
  version: z.literal(2),
  widgets: z.array(z.discriminatedUnion("type", [
    energyWidgetSchema,
    chartWidgetSchema,
    entitiesWidgetSchema,
    textWidgetSchema,
    clockWidgetSchema,
  ])).max(12),
}).strict().refine(
  (config) => new Set(config.widgets.map((widget) => widget.id)).size === config.widgets.length,
  "Widget-IDs müssen eindeutig sein",
).refine(
  (config) => new TextEncoder().encode(JSON.stringify(config)).byteLength <= 48 * 1024,
  "Dashboard-Konfiguration überschreitet 48 KiB",
).refine(
  (config) => {
    const positions = config.widgets.flatMap((widget) => widget.layout ? [widget.layout] : []);
    return positions.every((position, index) => canPlace(position, positions.slice(0, index)));
  },
  "Widgets müssen innerhalb des Rasters liegen und dürfen sich nicht überlappen",
);

export type DashboardConfig = z.infer<typeof dashboardConfigSchema>;
export type WidgetConfig = DashboardConfig["widgets"][number];
export type EnergyConfig = Extract<WidgetConfig, { type: "energy" }>;
export type ChartConfig = Extract<WidgetConfig, { type: "chart" }>;
export type EntityConfig = Extract<WidgetConfig, { type: "entities" }>;
export type TextConfig = Extract<WidgetConfig, { type: "text" }>;
export type ClockConfig = Extract<WidgetConfig, { type: "clock" }>;
