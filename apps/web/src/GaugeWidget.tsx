import { lazy, Suspense } from "react";
import type { GaugeConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import type { Entity } from "./use-dashboard.js";
import { entityName } from "./values.js";

const GaugeChart = lazy(() => import("./GaugeChart.js"));

export function GaugeWidget({ config, entities, connected, onConfigure, anchor }: {
  config: GaugeConfig; entities: Record<string, Entity>; connected: boolean; onConfigure?: (() => void) | undefined; anchor?: string | undefined;
}) {
  const entity = entities[config.entity];
  const value = connected && entity && entity.state.trim() ? Number(entity.state) : NaN;
  const unit = typeof entity?.attributes.unit_of_measurement === "string" ? entity.attributes.unit_of_measurement : "";
  const title = config.title || entityName(entity, config.entity) || "Anzeige";
  return <section className={`widget gauge-widget span-${config.size}`} id={anchor} aria-label={title}>
    <div className="widget-heading"><h2>{title}</h2>
      {onConfigure && <button className="icon-button" onClick={onConfigure} aria-label="Anzeige konfigurieren"><Icon name="settings" /></button>}</div>
    {Number.isFinite(value)
      ? <Suspense fallback={<div className="chart-empty">Anzeige wird geladen …</div>}><GaugeChart config={config} value={value} unit={unit} /></Suspense>
      : <div className="chart-empty">{!config.entity ? "Keine Entität konfiguriert" : !connected ? "Nicht verfügbar" : "Kein numerischer Wert"}</div>}
  </section>;
}
