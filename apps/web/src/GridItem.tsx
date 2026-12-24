import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { GRID_COLUMNS, GRID_ROWS, MIN_WIDGET_HEIGHT, MIN_WIDGET_WIDTH, type GridPosition } from "../../../shared/layout.js";

type Gesture = {
  pointerId: number;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  columnStep: number;
  rowStep: number;
  position: GridPosition;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function GridItem({ position, editing, label, onChange, children }: {
  position: GridPosition;
  editing: boolean;
  label: string;
  onChange: (position: GridPosition) => void;
  children: ReactNode;
}) {
  const gesture = useRef<Gesture | null>(null);
  const start = (event: PointerEvent<HTMLButtonElement>, mode: Gesture["mode"]) => {
    if (!event.isPrimary || event.button !== 0) return;
    const grid = event.currentTarget.closest(".dashboard-grid");
    if (!(grid instanceof HTMLElement)) return;
    const style = getComputedStyle(grid);
    const columnGap = parseFloat(style.columnGap) || 0;
    const rowGap = parseFloat(style.rowGap) || 0;
    const rect = grid.getBoundingClientRect();
    gesture.current = {
      pointerId: event.pointerId, mode, startX: event.clientX, startY: event.clientY,
      columnStep: (rect.width + columnGap) / GRID_COLUMNS,
      rowStep: (rect.height + rowGap) / GRID_ROWS,
      position,
    };
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const applyDelta = (original: GridPosition, mode: Gesture["mode"], dx: number, dy: number) => {
    if (mode === "move") {
      onChange({ ...original, x: clamp(original.x + dx, 0, GRID_COLUMNS - original.w), y: clamp(original.y + dy, 0, GRID_ROWS - original.h) });
    } else {
      onChange({ ...original, w: clamp(original.w + dx, MIN_WIDGET_WIDTH, GRID_COLUMNS - original.x), h: clamp(original.h + dy, MIN_WIDGET_HEIGHT, GRID_ROWS - original.y) });
    }
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    applyDelta(current.position, current.mode,
      Math.round((event.clientX - current.startX) / current.columnStep),
      Math.round((event.clientY - current.startY) / current.rowStep));
  };
  const key = (event: KeyboardEvent<HTMLButtonElement>, mode: Gesture["mode"]) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!delta) return;
    event.preventDefault();
    applyDelta(position, mode, delta[0] ?? 0, delta[1] ?? 0);
  };
  const handle = (mode: Gesture["mode"], caption: string, symbol: string) => <button
    type="button" className={`grid-handle grid-handle--${mode}`} aria-label={`${label} ${caption}`}
    title={`${caption} (Pfeiltasten)`} onPointerDown={(event) => start(event, mode)}
    onPointerMove={move} onPointerUp={() => { gesture.current = null; }}
    onPointerCancel={() => { gesture.current = null; }} onLostPointerCapture={() => { gesture.current = null; }}
    onKeyDown={(event) => key(event, mode)}>{symbol}</button>;
  return <div className="grid-item" style={{
    gridColumn: `${position.x + 1} / span ${position.w}`, gridRow: `${position.y + 1} / span ${position.h}`,
  }}>
    <div className="grid-item-content">{children}</div>
    {editing && <>{handle("move", "verschieben", "✥")}{handle("resize", "Größe ändern", "⇲")}</>}
  </div>;
}
