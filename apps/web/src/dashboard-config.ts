import { z } from "zod";
import { dashboardConfigSchema, type DashboardConfig, type WidgetConfig, type EnergyConfig } from "../../../shared/dashboard.js";

export type { DashboardConfig, WidgetConfig, EnergyConfig, GaugeConfig, TextConfig, ClockConfig } from "../../../shared/dashboard.js";
export type ChartConfig = Extract<WidgetConfig, { type: "chart" }>;
export type EntityConfig = Extract<WidgetConfig, { type: "entities" }>;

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

export function parseEntityIds(value: string): string[] {
  return [...new Set(value.split(/[\n,]/).map((id) => id.trim()).filter(Boolean))];
}

export function validateConfig(value: unknown): DashboardConfig {
  return dashboardConfigSchema.parse(value);
}
