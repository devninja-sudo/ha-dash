import { randomUUID } from "node:crypto";
import type { EntityState } from "../data-sources/contracts.js";

export type StateStoreEvent =
  | { type: "snapshot"; snapshotId: string; cursor: string; states: Record<string, EntityState> }
  | { type: "change"; entityId: string; oldState: EntityState | null; newState: EntityState | null };

export class HomeAssistantStateStore {
  private readonly states = new Map<string, EntityState>();
  private readonly listeners = new Set<(event: StateStoreEvent) => void>();
  private snapshotId = "initial";
  private cursor = "0";
  private generation = 0;

  subscribe(listener: (event: StateStoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  replaceSnapshot(states: readonly EntityState[]): void {
    this.states.clear();
    for (const state of states) this.states.set(state.entityId, state);
    this.generation += 1;
    this.snapshotId = randomUUID();
    this.cursor = String(this.generation);
    this.emit({
      type: "snapshot",
      snapshotId: this.snapshotId,
      cursor: this.cursor,
      states: this.getStates(),
    });
  }

  applyChange(entityId: string, oldState: EntityState | null, newState: EntityState | null): void {
    if (newState) {
      this.states.set(entityId, newState);
    } else {
      this.states.delete(entityId);
    }
    this.generation += 1;
    this.cursor = String(this.generation);
    this.emit({ type: "change", entityId, oldState, newState });
  }

  getEntity(entityId: string): EntityState | undefined {
    return this.states.get(entityId);
  }

  getStates(): Record<string, EntityState> {
    return Object.fromEntries([...this.states.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }

  getSnapshot(): { snapshotId: string; cursor: string; states: Record<string, EntityState> } {
    return {
      snapshotId: this.snapshotId,
      cursor: this.cursor,
      states: this.getStates(),
    };
  }

  clear(): void {
    this.states.clear();
  }

  private emit(event: StateStoreEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
