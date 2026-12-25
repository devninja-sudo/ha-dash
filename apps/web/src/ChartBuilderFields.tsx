import { useEffect, useMemo, useState } from "react";
import { BUILDER_AGGREGATIONS, buildExpression, unitOfMetric, type ChartBuilder } from "../../../shared/chart-builder.js";
import type { MetricsStatus, useDashboard } from "./use-dashboard.js";

const EXPLORE_WINDOW_MS = 7 * 86400_000;
const aggregationNames: Record<ChartBuilder["aggregation"], string> = {
  none: "Keine (jede Entität einzeln)", avg: "Mittelwert", min: "Minimum", max: "Maximum", sum: "Summe",
};

function explore(request: ReturnType<typeof useDashboard>["requestMetrics"], query: Parameters<ReturnType<typeof useDashboard>["requestMetrics"]>[0]) {
  return request(query);
}

export function ChartBuilderFields({ id, expression, builder, metricsStatus, requestMetrics, onChange }: {
  id: string;
  expression: string;
  builder: ChartBuilder | undefined;
  metricsStatus: MetricsStatus;
  requestMetrics: ReturnType<typeof useDashboard>["requestMetrics"];
  onChange: (value: { expression: string; builder: ChartBuilder | undefined }) => void;
}) {
  const [metrics, setMetrics] = useState<string[]>([]);
  const [unitFilter, setUnitFilter] = useState(builder?.unit ?? "");
  const [seriesLabels, setSeriesLabels] = useState<Record<string, string>[]>([]);
  const [error, setError] = useState<string>();
  const available = metricsStatus === "connected";
  const metric = builder?.metric ?? "";

  useEffect(() => {
    if (!available) return;
    const end = Date.now();
    const request = explore(requestMetrics, { operation: "metric_names", startMs: end - EXPLORE_WINDOW_MS, endMs: end });
    request.promise.then((result) => {
      if (result.kind === "strings") setMetrics(result.values.filter((name) => name.startsWith("homeassistant_")).sort());
      setError(undefined);
    }).catch(() => setError("Messwerte konnten nicht geladen werden."));
    return request.cancel;
  }, [available, requestMetrics]);

  useEffect(() => {
    setSeriesLabels([]);
    if (!available || !/^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(metric)) return;
    const end = Date.now();
    const request = explore(requestMetrics, { operation: "series", match: metric, startMs: end - EXPLORE_WINDOW_MS, endMs: end });
    request.promise.then((result) => { if (result.kind === "labels") setSeriesLabels(result.values); }).catch(() => undefined);
    return request.cancel;
  }, [available, metric, requestMetrics]);

  const units = useMemo(() => [...new Set(metrics.flatMap((name) => unitOfMetric(name) ?? []))].sort(), [metrics]);
  const visibleMetrics = useMemo(() => unitFilter ? metrics.filter((name) => unitOfMetric(name) === unitFilter) : metrics, [metrics, unitFilter]);
  const entities = useMemo(() => {
    const byId = new Map<string, string>();
    for (const labels of seriesLabels) if (labels.entity) byId.set(labels.entity, labels.friendly_name ?? labels.entity);
    return [...byId].sort((a, b) => a[1].localeCompare(b[1]));
  }, [seriesLabels]);
  const selected = builder?.filters.find((filter) => filter.label === "entity")?.values ?? [];

  const update = (next: Partial<ChartBuilder>) => {
    const merged: ChartBuilder = { metric, filters: [], aggregation: "none", ...builder, ...next };
    if (!merged.metric) return;
    const unit = unitOfMetric(merged.metric);
    const { unit: _unit, perHour, ...rest } = merged;
    const value: ChartBuilder = { ...rest, ...(unit ? { unit } : {}), ...(perHour ? { perHour } : {}) };
    onChange({ expression: buildExpression(value), builder: value });
  };
  const toggle = (entity: string) => {
    const values = selected.includes(entity) ? selected.filter((value) => value !== entity) : [...selected, entity];
    update({ filters: values.length ? [{ label: "entity", values }] : [] });
  };

  return <div className="chart-builder">
    <input type="hidden" name={`${id}.expression`} value={expression} readOnly />
    {available ? <>
      <div className="form-grid">
        <label>Einheit (optional)<select value={unitFilter} onChange={(event) => setUnitFilter(event.currentTarget.value)}>
          <option value="">Alle</option>{units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
        </select></label>
        <label>Messwert<select value={metric} onChange={(event) => update({ metric: event.currentTarget.value, filters: [] })}>
          <option value="">Messwert wählen</option>
          {metric && !visibleMetrics.includes(metric) && <option value={metric}>{metric}</option>}
          {visibleMetrics.map((name) => <option key={name} value={name}>{name.replace(/^homeassistant_/, "")}</option>)}
        </select></label>
        <label>Zusammenfassen<select value={builder?.aggregation ?? "none"} disabled={!metric}
          onChange={(event) => update({ aggregation: event.currentTarget.value as ChartBuilder["aggregation"] })}>
          {BUILDER_AGGREGATIONS.map((value) => <option key={value} value={value}>{aggregationNames[value]}</option>)}
        </select></label>
      </div>
      <label className="checkbox-field"><input type="checkbox" checked={builder?.perHour ?? false} disabled={!metric}
        onChange={(event) => update({ perHour: event.currentTarget.checked })} />Zuwachs pro Stunde (für Zählerwerte wie Energie in kWh)</label>
      {entities.length > 0 && <fieldset className="builder-entities"><legend>Entitäten (keine Auswahl = alle)</legend>
        {entities.map(([entity, name]) => <label key={entity} className="checkbox-field">
          <input type="checkbox" checked={selected.includes(entity)} onChange={() => toggle(entity)} />{name}</label>)}
      </fieldset>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </> : <p className="dialog-note">VictoriaMetrics ist nicht verbunden. Unten kann die Abfrage manuell eingegeben werden.</p>}
    <details open={!available || (expression !== "" && !builder)}>
      <summary>Erweitert: PromQL</summary>
      <label>PromQL-Abfrage (eine Änderung ersetzt die Auswahl oben)
        <textarea rows={2} maxLength={8192} value={expression}
          onChange={(event) => onChange({ expression: event.currentTarget.value, builder: undefined })} /></label>
    </details>
  </div>;
}
