import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import { metricSeriesSchema, type MetricsQuery, type MetricsResult } from "../../../shared/protocol.js";
import type { VictoriaMetricsConfig } from "./config.js";
import type { MetricQuery, MetricSeries, MetricsDataSource } from "./data-sources/contracts.js";

type Status = "disabled" | "connecting" | "connected" | "error";
type Code = "VM_DISABLED" | "VM_UNAVAILABLE" | "VM_TIMEOUT" | "VM_BUSY" | "VM_INVALID_QUERY" | "VM_RESPONSE_TOO_LARGE" | "VM_CANCELLED";

export class MetricsError extends Error {
  constructor(public readonly code: Code, message: string, public readonly retryable = false) {
    super(message);
  }
}

const sampleSchema = z.tuple([z.number().finite().nonnegative(), z.string().regex(/^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|NaN|[+-]?Inf)$/)]);
const labelsSchema = z.record(z.string(), z.string());
const responseSchema = z.object({ status: z.literal("success"), data: z.unknown() }).passthrough();
const queryResponseSchema = z.discriminatedUnion("resultType", [
  z.object({ resultType: z.literal("matrix"), result: z.array(z.object({ metric: labelsSchema, values: z.array(sampleSchema) })) }),
  z.object({ resultType: z.literal("vector"), result: z.array(z.object({ metric: labelsSchema, value: sampleSchema })) }),
  z.object({ resultType: z.literal("scalar"), result: sampleSchema }),
]);
const seriesArraySchema = z.array(metricSeriesSchema);
type CachedRow = { response_json: string; expires_at_ms: number; start_ms: number | null; end_ms: number | null };
type CoverageRow = { cache_key: string; start_ms: number | null; end_ms: number | null };

export class VictoriaMetricsClient implements MetricsDataSource {
  private status: Status;
  private sourceKey: string;
  private readonly listeners = new Set<(status: Status) => void>();
  private readonly controllers = new Set<AbortController>();
  private active = 0;
  private closed = false;
  private probeTimer: NodeJS.Timeout | undefined;
  private retryMs = 1000;
  private generation = 0;

  constructor(private config: VictoriaMetricsConfig, private readonly db: Database.Database) {
    this.status = config.url ? "connecting" : "disabled";
    this.sourceKey = createHash("sha256").update(JSON.stringify([config.url, config.bearerToken])).digest("hex");
    this.trimCache();
  }

  getStatus(): Status { return this.status; }
  subscribeStatus(listener: (status: Status) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private setStatus(status: Status): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.listeners) listener(status);
  }
  start(): void {
    if (!this.config.url || this.closed || this.probeTimer) return;
    const generation = this.generation;
    const probe = async (): Promise<void> => {
      try {
        await this.fetchQuery({ operation: "instant", expression: "vector(1)", timeMs: Date.now() });
        this.retryMs = 30_000;
      } catch (error) {
        if (this.closed || generation !== this.generation) return;
        if (error instanceof MetricsError) console.warn(`Metrics connection check failed: ${error.code}`);
        else console.error("Metrics connection check failed internally");
        this.retryMs = Math.min(this.retryMs * 2, 30_000);
      }
      if (!this.closed && generation === this.generation) {
        this.probeTimer = setTimeout(() => { this.probeTimer = undefined; void probe(); }, this.retryMs);
        this.probeTimer.unref();
      }
    };
    void probe();
  }
  reconfigure(config: VictoriaMetricsConfig): void {
    this.close();
    this.config = config;
    this.closed = false;
    this.retryMs = 1000;
    this.sourceKey = createHash("sha256").update(JSON.stringify([config.url, config.bearerToken])).digest("hex");
    this.setStatus(config.url ? "connecting" : "disabled");
    this.start();
  }
  close(): void {
    this.closed = true;
    this.generation += 1;
    if (this.probeTimer) clearTimeout(this.probeTimer);
    this.probeTimer = undefined;
    for (const controller of this.controllers) controller.abort();
  }
  async queryRange(query: MetricQuery, signal?: AbortSignal): Promise<MetricSeries[]> {
    const result = await this.execute({ operation: "range", ...query }, signal);
    if (result.kind !== "series") throw new Error("Unexpected metrics result");
    return result.series;
  }

  async execute(query: MetricsQuery, signal?: AbortSignal): Promise<MetricsResult> {
    if (!this.config.url || this.closed) throw new MetricsError("VM_DISABLED", "Metrics integration is disabled");
    if (signal?.aborted) throw new MetricsError("VM_CANCELLED", "Metrics request cancelled");
    if (query.operation !== "instant") {
      if (query.startMs >= query.endMs || query.endMs - query.startMs > this.config.maxRangeMs) {
        throw new MetricsError("VM_INVALID_QUERY", "Invalid or excessive time range");
      }
    }
    if (query.operation === "range" &&
      (query.stepSeconds < this.config.minStepSeconds || Math.floor((query.endMs - query.startMs) / (query.stepSeconds * 1000)) + 1 > this.config.maxSamples)) {
      throw new MetricsError("VM_INVALID_QUERY", "Invalid step or excessive sample count");
    }
    if (query.operation === "instant" || query.operation === "range") {
      this.db.prepare(`DELETE FROM metric_query_cache WHERE cache_key IN
        (SELECT cache_key FROM metric_query_cache WHERE expires_at_ms < ? LIMIT 256)`).run(
        Date.now() - Math.max(this.config.cacheTtlMs, this.config.instantCacheTtlMs),
      );
      return this.queryCached(query, signal);
    }
    return this.fetchQuery(query, signal);
  }

  private key(query: MetricsQuery): string {
    return createHash("sha256").update(JSON.stringify([this.sourceKey, query])).digest("hex");
  }
  private read(key: string): CachedRow | undefined {
    return this.db.prepare("SELECT response_json, expires_at_ms, start_ms, end_ms FROM metric_query_cache WHERE cache_key = ?").get(key) as CachedRow | undefined;
  }
  private cachedSeries(row: CachedRow): MetricSeries[] {
    if (Buffer.byteLength(row.response_json) > this.config.maxResponseBytes) {
      throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Cached metrics response exceeds size limit");
    }
    const series = seriesArraySchema.parse(JSON.parse(row.response_json));
    if (series.length > this.config.maxSeries ||
      series.reduce((count, item) => count + item.points.length, 0) > this.config.maxSamples) {
      throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Too many cached metrics samples or series");
    }
    return series;
  }
  private trimCache(): void {
    this.db.prepare(`DELETE FROM metric_query_cache WHERE cache_key IN (
      SELECT cache_key FROM (
        SELECT cache_key, SUM(size_bytes) OVER (ORDER BY created_at_ms DESC, cache_key DESC) AS total
        FROM metric_query_cache
      ) WHERE total > ?
    )`).run(this.config.cacheMaxBytes);
  }
  private store(query: Extract<MetricsQuery, { operation: "instant" | "range" }>, series: MetricSeries[]): void {
    const json = JSON.stringify(series);
    const size = Buffer.byteLength(json) + Buffer.byteLength(query.expression) + 256;
    if (size > this.config.cacheMaxBytes) return;
    const now = Date.now();
    const transaction = this.db.transaction(() => {
      this.db.prepare(`INSERT OR REPLACE INTO metric_query_cache
        (cache_key, source_key, operation, expression, start_ms, end_ms, step_seconds, response_json, size_bytes, expires_at_ms, created_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        this.key(query), this.sourceKey, query.operation, query.expression,
        query.operation === "range" ? query.startMs : query.timeMs,
        query.operation === "range" ? query.endMs : query.timeMs,
        query.operation === "range" ? query.stepSeconds : null, json, size,
        now + (query.operation === "range" ? this.config.cacheTtlMs : this.config.instantCacheTtlMs), now,
      );
      this.trimCache();
    });
    transaction();
  }

  private async queryCached(query: Extract<MetricsQuery, { operation: "instant" | "range" }>, signal?: AbortSignal): Promise<MetricsResult> {
    const cached = this.read(this.key(query));
    if (cached && cached.expires_at_ms > Date.now()) {
      return { kind: "series", series: this.cachedSeries(cached), cached: true, stale: false };
    }
    try {
      const result = query.operation === "range"
        ? await this.queryRangeWithCoverage(query, signal)
        : await this.fetchQuery(query, signal);
      if (result.kind !== "series") throw new Error("Unexpected metrics response");
      this.store(query, result.series);
      return result;
    } catch (error) {
      if (cached && error instanceof MetricsError && ["VM_UNAVAILABLE", "VM_TIMEOUT"].includes(error.code)) {
        return { kind: "series", series: this.cachedSeries(cached), cached: true, stale: true };
      }
      throw error;
    }
  }

  private async queryRangeWithCoverage(
    query: Extract<MetricsQuery, { operation: "range" }>,
    signal?: AbortSignal,
  ): Promise<MetricsResult> {
    const step = query.stepSeconds * 1000;
    const last = Math.floor((query.endMs - query.startMs) / step);
    const rows = this.db.prepare(`SELECT cache_key, start_ms, end_ms
      FROM metric_query_cache WHERE source_key = ? AND operation = 'range'
      AND expression = ? AND step_seconds = ? AND expires_at_ms > ?
      AND end_ms >= ? AND start_ms <= ? ORDER BY start_ms LIMIT 128`).all(
      this.sourceKey, query.expression, query.stepSeconds, Date.now(), query.startMs, query.endMs,
    ) as CoverageRow[];
    const segments = rows.flatMap((row) => {
      if (row.start_ms === null || row.end_ms === null || (row.start_ms - query.startMs) % step !== 0) return [];
      return [{ start: Math.max(0, (row.start_ms - query.startMs) / step),
        end: Math.min(last, Math.floor((row.end_ms - query.startMs) / step)), row }];
    }).filter((segment) => segment.start <= segment.end);
    const collected: MetricSeries[][] = [];
    let collectedBytes = 0;
    let position = 0;
    let allCached = true;
    while (position <= last) {
      if (signal?.aborted) throw new MetricsError("VM_CANCELLED", "Metrics request cancelled");
      const covering = segments.filter((segment) => segment.start <= position && segment.end >= position)
        .sort((a, b) => b.end - a.end)[0];
      if (covering) {
        const row = this.read(covering.row.cache_key);
        if (!row || row.expires_at_ms <= Date.now()) return this.fetchQuery(query, signal);
        collectedBytes += Buffer.byteLength(row.response_json);
        if (collectedBytes > this.config.maxResponseBytes * 2) return this.fetchQuery(query, signal);
        collected.push(this.cachedSeries(row));
        position = covering.end + 1;
        continue;
      }
      const next = segments.filter((segment) => segment.start > position)
        .reduce((minimum, segment) => Math.min(minimum, segment.start), last + 1);
      const end = Math.min(last, next - 1);
      const chunk = { ...query, startMs: query.startMs + position * step, endMs: query.startMs + end * step };
      const fetched = await this.fetchQuery(chunk, signal);
      if (fetched.kind !== "series") throw new Error("Unexpected metrics response");
      collectedBytes += Buffer.byteLength(JSON.stringify(fetched.series));
      if (collectedBytes > this.config.maxResponseBytes * 2) return this.fetchQuery(query, signal);
      this.store(chunk, fetched.series);
      collected.push(fetched.series);
      allCached = false;
      position = end + 1;
    }
    const merged = new Map<string, MetricSeries>();
    for (const series of collected.flat()) {
      const key = JSON.stringify(Object.entries(series.labels).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
      let target = merged.get(key);
      if (!target) {
        target = { labels: series.labels, points: [] };
        merged.set(key, target);
      }
      target.points.push(...series.points.filter((point) =>
        point.timestampMs >= query.startMs && point.timestampMs <= query.endMs &&
        (point.timestampMs - query.startMs) % step === 0,
      ));
    }
    let count = 0;
    for (const series of merged.values()) {
      series.points = [...new Map(series.points.map((point) => [point.timestampMs, point])).values()]
        .sort((a, b) => a.timestampMs - b.timestampMs);
      count += series.points.length;
    }
    if (merged.size > this.config.maxSeries || count > this.config.maxSamples) {
      throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Too many metrics samples or series");
    }
    const series = [...merged.values()].filter((item) => item.points.length > 0);
    if (Buffer.byteLength(JSON.stringify(series)) > this.config.maxResponseBytes) {
      throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Metrics response exceeds size limit");
    }
    return { kind: "series", series, cached: allCached, stale: false };
  }

  private async fetchQuery(query: MetricsQuery, signal?: AbortSignal): Promise<MetricsResult> {
    if (this.active >= this.config.maxConcurrent) throw new MetricsError("VM_BUSY", "Too many concurrent metrics requests", true);
    this.active++;
    const generation = this.generation;
    const controller = new AbortController();
    this.controllers.add(controller);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.config.timeoutMs);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    try {
      const params = new URLSearchParams();
      let path: string;
      if (query.operation === "instant") {
        path = "query"; params.set("query", query.expression); params.set("time", String(query.timeMs / 1000));
      } else {
        params.set("start", String(query.startMs / 1000)); params.set("end", String(query.endMs / 1000));
        switch (query.operation) {
          case "range":
            path = "query_range"; params.set("query", query.expression); params.set("step", String(query.stepSeconds)); break;
          case "metric_names":
            path = "label/__name__/values"; break;
          case "labels":
            path = "labels"; break;
          case "label_values":
            path = `label/${encodeURIComponent(query.label)}/values`; break;
          case "series":
            path = "series"; params.set("match[]", query.match); break;
        }
      }
      const headers: Record<string, string> = {};
      if (this.config.bearerToken) headers.authorization = `Bearer ${this.config.bearerToken}`;
      const response = await fetch(`${this.config.url}/api/v1/${path}?${params}`, {
        headers, signal: controller.signal, redirect: "error",
      });
      if (!response.ok || !response.body) throw new MetricsError("VM_UNAVAILABLE", "Metrics upstream request failed", true);
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > this.config.maxResponseBytes) {
          controller.abort();
          throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Metrics response exceeds size limit");
        }
        chunks.push(value);
      }
      const raw: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const data = responseSchema.parse(raw).data;
      let result: MetricsResult;
      if (query.operation === "instant" || query.operation === "range") {
        const parsed = queryResponseSchema.parse(data);
        if ((query.operation === "range" && parsed.resultType !== "matrix") ||
          (query.operation === "instant" && parsed.resultType === "matrix")) throw new Error("Unexpected result type");
        const entries = parsed.resultType === "scalar" ? [{ metric: {}, values: [parsed.result] }]
          : parsed.resultType === "vector" ? parsed.result.map((entry) => ({ metric: entry.metric, values: [entry.value] }))
            : parsed.result;
        let count = 0;
        const series = entries.map((entry) => {
          count += entry.values.length;
          return { labels: entry.metric, points: entry.values.map(([time, value]) => ({ timestampMs: Math.round(time * 1000), value })) };
        });
        if (series.length > this.config.maxSeries || count > this.config.maxSamples) throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Too many metrics samples or series");
        if (query.operation === "range" && series.some((item) => item.points.some((point) =>
          point.timestampMs < query.startMs || point.timestampMs > query.endMs ||
          (point.timestampMs - query.startMs) % (query.stepSeconds * 1000) !== 0,
        ))) throw new Error("Metrics samples outside requested range");
        if (Buffer.byteLength(JSON.stringify(series)) > this.config.maxResponseBytes) {
          throw new MetricsError("VM_RESPONSE_TOO_LARGE", "Metrics response exceeds size limit");
        }
        result = { kind: "series", series: seriesArraySchema.parse(series), cached: false, stale: false };
      } else if (query.operation === "series") {
        const values = z.array(labelsSchema).max(this.config.maxSeries).parse(data);
        result = { kind: "labels", values };
      } else {
        const values = z.array(z.string()).max(this.config.maxSamples).parse(data);
        result = { kind: "strings", values };
      }
      if (generation === this.generation) this.setStatus("connected");
      return result;
    } catch (error) {
      if (signal?.aborted || this.closed || generation !== this.generation) throw new MetricsError("VM_CANCELLED", "Metrics request cancelled");
      this.setStatus("error");
      if (timedOut) throw new MetricsError("VM_TIMEOUT", "Metrics request timed out", true);
      if (error instanceof MetricsError) throw error;
      throw new MetricsError("VM_UNAVAILABLE", "Metrics upstream unavailable or returned invalid data", true);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      this.controllers.delete(controller);
      this.active--;
    }
  }
}
