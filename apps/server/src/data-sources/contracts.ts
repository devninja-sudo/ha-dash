export interface EntityState {
  entityId: string;
  state: string;
  attributes: Record<string, unknown>;
  lastChanged: string;
  lastUpdated: string;
  contextId: string | null;
}

export interface HomeAssistantDataSource {
  getEntities(): Promise<EntityState[]>;
  subscribeToStateChanges(
    onChange: (entity: EntityState) => void,
    onUnavailable: (entityId: string) => void,
  ): Promise<() => void>;
  callService(domain: string, service: string, data: Record<string, unknown>): Promise<void>;
}

export interface MetricPoint {
  timestampMs: number;
  value: string;
}

export interface MetricSeries {
  labels: Record<string, string>;
  points: MetricPoint[];
}
export interface MetricQuery {
  expression: string;
  startMs: number;
  endMs: number;
  stepSeconds: number;
}

export interface MetricsDataSource {
  queryRange(query: MetricQuery, signal?: AbortSignal): Promise<MetricSeries[]>;
}
