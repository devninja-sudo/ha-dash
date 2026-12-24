import type { DashboardConfig, WidgetConfig } from "./dashboard.js";

export const GRID_COLUMNS = 24;
export const GRID_ROWS = 16;
export const MIN_WIDGET_WIDTH = 4;
export const MIN_WIDGET_HEIGHT = 2;

export interface GridPosition {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function overlaps(a: GridPosition, b: GridPosition): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function canPlace(position: GridPosition, occupied: GridPosition[]): boolean {
  return Number.isInteger(position.x) && Number.isInteger(position.y) &&
    Number.isInteger(position.w) && Number.isInteger(position.h) &&
    position.x >= 0 && position.y >= 0 &&
    position.w >= MIN_WIDGET_WIDTH && position.h >= MIN_WIDGET_HEIGHT &&
    position.x + position.w <= GRID_COLUMNS && position.y + position.h <= GRID_ROWS &&
    !occupied.some((other) => overlaps(position, other));
}

export function defaultPosition(widget: WidgetConfig, occupied: GridPosition[]): GridPosition | undefined {
  const desiredWidth = widget.size === "wide" ? 24 : widget.size === "half" ? 12 : 8;
  const desiredHeight = widget.type === "chart" || widget.type === "energy" ? 8 : 4;
  for (let height = desiredHeight; height >= MIN_WIDGET_HEIGHT; height--) {
    for (let width = desiredWidth; width >= MIN_WIDGET_WIDTH; width--) {
      for (let y = 0; y <= GRID_ROWS - height; y++) {
        for (let x = 0; x <= GRID_COLUMNS - width; x++) {
          const position = { x, y, w: width, h: height };
          if (canPlace(position, occupied)) return position;
        }
      }
    }
  }
  return undefined;
}

export function positionWidgets(config: DashboardConfig): DashboardConfig {
  const place = (compact: boolean): DashboardConfig | undefined => {
    const occupied = config.widgets.flatMap((widget) => widget.layout ? [widget.layout] : []);
    const widgets: WidgetConfig[] = [];
    for (const widget of config.widgets) {
      if (widget.layout) {
        widgets.push(widget);
        continue;
      }
      let position: GridPosition | undefined;
      if (compact) {
        for (let y = 0; y <= GRID_ROWS - MIN_WIDGET_HEIGHT && !position; y++) {
          for (let x = 0; x <= GRID_COLUMNS - MIN_WIDGET_WIDTH; x++) {
            const candidate = { x, y, w: MIN_WIDGET_WIDTH, h: MIN_WIDGET_HEIGHT };
            if (canPlace(candidate, occupied)) { position = candidate; break; }
          }
        }
      } else {
        position = defaultPosition(widget, occupied);
      }
      if (!position) return undefined;
      occupied.push(position);
      widgets.push({ ...widget, layout: position });
    }
    return { ...config, widgets };
  };
  const positioned = place(false) ?? place(true);
  if (!positioned) throw new Error("Nicht genug Platz im Dashboard-Raster.");
  return positioned;
}

export function updatePosition(
  config: DashboardConfig,
  id: string,
  position: GridPosition,
): DashboardConfig | undefined {
  const occupied = config.widgets.flatMap((widget) => widget.id !== id && widget.layout ? [widget.layout] : []);
  if (!config.widgets.some((widget) => widget.id === id) || !canPlace(position, occupied)) return undefined;
  return {
    ...config,
    widgets: config.widgets.map((widget) => widget.id === id ? { ...widget, layout: position } : widget),
  };
}
