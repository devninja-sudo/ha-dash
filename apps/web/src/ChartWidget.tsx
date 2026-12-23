import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import type { ChartConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import type { MetricsStatus, useDashboard } from "./use-dashboard.js";
import type { MetricsResult } from "../../../shared/protocol.js";
import { seriesName } from "./values.js";

const TimeSeriesChart = lazy(() => import("./TimeSeriesChart.js"));
class ChartErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch() { console.error("Das Diagramm konnte nicht geladen werden."); }
  override render() {
    return this.state.failed ? <div className="chart-empty" role="alert">Das Diagramm konnte nicht geladen werden. Bitte lade die Seite neu.</div> : this.props.children;
  }
}

const ranges = {
  "1h": { durationMs: 3600_000, stepSeconds: 60 },
  "6h": { durationMs: 6 * 3600_000, stepSeconds: 300 },
  "24h": { durationMs: 24 * 3600_000, stepSeconds: 900 },
  "7T": { durationMs: 7 * 86400_000, stepSeconds: 3600 },
} as const;
type Range = keyof typeof ranges;
type SeriesResult = Extract<MetricsResult, { kind: "series" }>;

export function ChartWidget({ config, metricsStatus, connection, requestRange, onConfigure, anchor }: {
  config: ChartConfig;
  metricsStatus: MetricsStatus;
  connection: ReturnType<typeof useDashboard>["connection"];
  requestRange: ReturnType<typeof useDashboard>["requestRange"];
  onConfigure?: (() => void) | undefined;
  anchor?: string | undefined;
}) {
  const [range, setRange] = useState<Range>(config.defaultRange ?? "24h");
  const [result, setResult] = useState<SeriesResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const previousQuery = useRef("");
  const canQuery = metricsStatus === "connected" || metricsStatus === "error";
  useEffect(() => { setRange(config.defaultRange ?? "24h"); }, [config.defaultRange]);
  useEffect(() => {
    if (!config.refreshSeconds) return;
    const timer = window.setInterval(() => setRefreshKey((key) => key + 1), config.refreshSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [config.refreshSeconds]);
  useEffect(() => {
    const queryKey = `${range}\0${config.expression}`;
    if (previousQuery.current !== queryKey) setResult(null);
    previousQuery.current = queryKey;
    setError(null);
    if (!config.expression.trim() || connection !== "connected" || !canQuery) {
      setLoading(false);
      return;
    }
    let active = true;
    const { durationMs, stepSeconds } = ranges[range];
    const endMs = Math.floor(Date.now() / (stepSeconds * 1000)) * stepSeconds * 1000;
    const request = requestRange({ expression: config.expression, startMs: endMs - durationMs, endMs, stepSeconds });
    setLoading(true);
    request.promise.then((data) => {
      if (!active) return;
      setResult(data);
      setError(null);
    }).catch((failure: unknown) => {
      if (!active || !(failure instanceof Error) || failure.message === "Abfrage abgebrochen") return;
      setError(failure.message);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; request.cancel(); };
  }, [config.expression, connection, canQuery, range, requestRange, refreshKey]);

  const empty = !config.expression.trim() ? "Keine Abfrage konfiguriert"
    : connection !== "connected" ? "Backend nicht erreichbar"
      : metricsStatus === "disabled" ? "VictoriaMetrics nicht konfiguriert"
        : error ?? (metricsStatus === "connecting" || loading ? "Messwerte werden geladen …"
          : metricsStatus === "error" ? "VictoriaMetrics nicht erreichbar" : "Keine Messwerte im Zeitraum");
  return <section className={`widget chart-widget span-${config.size}`} id={anchor} aria-label={config.title || "Verlauf"}>
    <div className="widget-heading">
      <h2>{config.title || "Verlauf"}</h2>
      <div className="heading-actions">{result && (result.stale || error || connection !== "connected" || metricsStatus === "error") && <span className="widget-status">Daten möglicherweise veraltet</span>}
        {onConfigure && <button className="icon-button" aria-label="Diagramm konfigurieren" onClick={onConfigure}><Icon name="settings" /></button>}</div>
    </div>
    {result && error && <div className="widget-status" role="status">{error}</div>}
    <div className="chart-toolbar">
      <div className="range-switch" aria-label="Zeitraum auswählen">
        {(Object.keys(ranges) as Range[]).map((value) => <button key={value} aria-pressed={range === value}
          className={range === value ? "is-selected" : ""} onClick={() => setRange(value)}>{value}</button>)}
      </div>
      <button className="secondary-button" disabled={!config.expression || connection !== "connected" || !canQuery}
        onClick={() => setRefreshKey((key) => key + 1)}>Aktualisieren</button>
    </div>
    {result && result.series.some((series) => series.points.length > 0)
      ? <><ChartErrorBoundary><Suspense fallback={<div className="chart-empty">Diagramm wird geladen …</div>}><TimeSeriesChart result={result} config={config} /></Suspense></ChartErrorBoundary>
        {(config.showLegend ?? true) && <div className="chart-legend">{result.series.map((series, index) => <span key={JSON.stringify(series.labels)}>
          <i style={{ background: index === 0 ? (config.color ?? "#83cbb0") : ["#83cbb0", "#8dbce3", "#e7c889", "#bdade2", "#e5a89a"][index % 5] }} />
          {seriesName(series.labels, index)}
        </span>)}</div>}</>
      : <div className="chart-empty">{empty}</div>}
  </section>;
}
