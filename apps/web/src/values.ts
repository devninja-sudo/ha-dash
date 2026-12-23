import type { Entity } from "./use-dashboard.js";

export function entityName(entity: Entity | undefined, id: string): string {
  const name = entity?.attributes.friendly_name;
  return typeof name === "string" && name.trim() ? name : id;
}

export function entityValue(entity: Entity | undefined): string {
  if (!entity) return "Nicht gefunden";
  if (entity.state === "unknown") return "Unbekannt";
  if (entity.state === "unavailable") return "Nicht verfügbar";
  const names: Record<string, string> = { on: "An", off: "Aus", open: "Offen", closed: "Geschlossen" };
  const unit = entity.attributes.unit_of_measurement;
  return `${names[entity.state] ?? entity.state}${typeof unit === "string" && unit ? ` ${unit}` : ""}`;
}

export function powerWatts(entity: Entity | undefined): number | undefined {
  if (!entity || !entity.state.trim()) return undefined;
  const value = Number(entity.state);
  if (!Number.isFinite(value)) return undefined;
  const unit = entity.attributes.unit_of_measurement;
  const factor = unit === "W" ? 1 : unit === "kW" ? 1000 : unit === "MW" ? 1_000_000 : undefined;
  if (factor === undefined) return undefined;
  const watts = value * factor;
  return Number.isFinite(watts) ? watts : undefined;
}

export function formatPower(value: number | undefined): string {
  if (value === undefined) return "—";
  return Math.abs(value) >= 1000
    ? `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 }).format(value / 1000)} kW`
    : `${new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }).format(value)} W`;
}

export function seriesName(labels: Record<string, string>, index: number): string {
  const name = labels.__name__ ?? `Reihe ${index + 1}`;
  const rest = Object.entries(labels).filter(([key]) => key !== "__name__")
    .map(([key, value]) => `${key}=${value}`).join(", ");
  return rest ? `${name} (${rest})` : name;
}
