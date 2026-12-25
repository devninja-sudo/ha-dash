import { useEffect, useRef, useState, type FormEvent } from "react";
import { newWidget, parseEntityIds, validateConfig, type DashboardConfig, type EnergyConfig, type GaugeConfig, type WidgetConfig } from "./dashboard-config.js";
import { EntitySearch } from "./EntitySearch.js";
import { ThresholdEditor } from "./ThresholdEditor.js";
import { ChartBuilderFields } from "./ChartBuilderFields.js";
import { Icon } from "./icons.js";
import type { ChartBuilder } from "../../../shared/chart-builder.js";
import type { Entity, MetricsStatus, useDashboard } from "./use-dashboard.js";
import { entityName } from "./values.js";

const names = { energy: "Energiefluss", chart: "Diagramm", gauge: "Anzeige", entities: "Entitäten", text: "Text", clock: "Uhr" } as const;

export function SettingsDialog({ config, entities, metricsStatus, requestMetrics, requestAreas, onClose, onSave }: {
  config: DashboardConfig;
  entities: Record<string, Entity>;
  metricsStatus: MetricsStatus;
  requestMetrics: ReturnType<typeof useDashboard>["requestMetrics"];
  requestAreas: () => Promise<Record<string, string>>;
  onClose: () => void;
  onSave: (value: DashboardConfig) => Promise<string | undefined>;
}) {
  const [widgets, setWidgets] = useState(config.widgets);
  const [newType, setNewType] = useState<WidgetConfig["type"]>("chart");
  const [chartQueries, setChartQueries] = useState<Record<string, { expression: string; builder: ChartBuilder | undefined }>>(
    () => Object.fromEntries(config.widgets.flatMap((widget) => widget.type === "chart" ? [[widget.id, { expression: widget.expression, builder: widget.builder }]] : [])),
  );
  const [areas, setAreas] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const nextId = useRef(0);
  useEffect(() => {
    let active = true;
    requestAreas().then((value) => { if (active) setAreas(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [requestAreas]);
  useEffect(() => {
    dialog.current?.showModal();
    return () => { dialog.current?.close(); };
  }, []);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (widget: WidgetConfig, field: string) => String(form.get(`${widget.id}.${field}`) ?? "");
    try {
      const saved = validateConfig({ version: 2, widgets: widgets.map((widget) => {
        const text = (field: string) => value(widget, field).trim();
        const common = { id: widget.id, type: widget.type, size: widget.size, ...(widget.layout ? { layout: widget.layout } : {}) };
        if (widget.type === "energy") return {
          ...common, solar: text("solar"), grid: text("grid"), home: text("home"), battery: text("battery"),
          batteryLevel: text("batteryLevel"), batteryPositive: text("batteryPositive"),
        };
        if (widget.type === "chart") return {
          ...common, title: text("title"), expression: value(widget, "expression"), unit: text("unit"),
          ...(chartQueries[widget.id]?.builder ? { builder: chartQueries[widget.id]?.builder } : {}),
          presentation: text("presentation"),
          defaultRange: text("defaultRange"), refreshSeconds: Number(text("refreshSeconds")),
          lineWidth: Number(text("lineWidth")), color: text("color"),
          showLegend: form.get(`${widget.id}.showLegend`) === "on",
          ...(text("yMin") !== "" ? { yMin: Number(text("yMin")) } : {}),
          ...(text("yMax") !== "" ? { yMax: Number(text("yMax")) } : {}),
        };
        if (widget.type === "text") return { ...common, title: text("title"), text: value(widget, "text") };
        if (widget.type === "clock") return {
          ...common, title: text("title"),
          showDate: form.get(`${widget.id}.showDate`) === "on",
          showSeconds: form.get(`${widget.id}.showSeconds`) === "on",
        };
        if (widget.type === "gauge") return {
          ...common, title: text("title"), entity: text("entity"), min: Number(text("min")), max: Number(text("max")),
          ...(widget.thresholds ? { thresholds: widget.thresholds } : {}),
        };
        const ids = parseEntityIds(value(widget, "ids"));
        const overrides = Object.entries(widget.entityThresholds ?? {}).filter(([entityId]) => ids.includes(entityId));
        return {
          ...common, title: text("title"), ids,
          ...(widget.thresholds ? { thresholds: widget.thresholds } : {}),
          ...(overrides.length ? { entityThresholds: Object.fromEntries(overrides) } : {}),
        };
      }) });
      setSaving(true);
      const saveError = await onSave(saved);
      if (saveError) setError(saveError);
      else onClose();
    } catch {
      setError("Eingaben ungültig oder konnten nicht gespeichert werden. Maximal 12 Widgets, 30 Entitäten je Gruppe, 8192 Zeichen je Abfrage und 48 KiB insgesamt.");
    } finally {
      setSaving(false);
    }
  };
  const patchWidget = (id: string, patch: Record<string, unknown>) => setWidgets((current) => current.map((widget) => {
    if (widget.id !== id) return widget;
    const next = { ...widget, ...patch } as Record<string, unknown>;
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    return next as WidgetConfig;
  }));
  const move = (index: number, direction: -1 | 1) => setWidgets((current) => {
    const reordered = [...current];
    const target = index + direction;
    if (target < 0 || target >= reordered.length) return current;
    const [item] = reordered.splice(index, 1);
    if (item) reordered.splice(target, 0, item);
    return reordered;
  });
  const add = () => {
    let id: string;
    do { id = `widget-${Date.now()}-${++nextId.current}`; } while (widgets.some((widget) => widget.id === id));
    setWidgets((current) => [...current, newWidget(newType, id)]);
  };
  const idInput = (widget: EnergyConfig | GaugeConfig, name: "entity" | "solar" | "grid" | "home" | "battery" | "batteryLevel", label: string) => {
    const current = (widget as Record<string, unknown>)[name] as string;
    return <div className="entity-field">
      <label>{label}<input key={current} name={`${widget.id}.${name}`} defaultValue={current} list="entity-options" maxLength={255} /></label>
      <EntitySearch entities={entities} areas={areas} selected={current ? [current] : []}
        onSelect={(entityId) => patchWidget(widget.id, { [name]: entityId })} />
    </div>;
  };

  return <dialog ref={dialog} className="settings-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }} aria-labelledby="settings-heading">
    <form onSubmit={save}>
      <div className="dialog-heading"><h2 id="settings-heading">Dashboard konfigurieren</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Schließen"><Icon name="close" /></button></div>
      <datalist id="entity-options">{Object.values(entities).sort((a, b) => a.entityId.localeCompare(b.entityId)).map((entity) =>
        <option key={entity.entityId} value={entity.entityId}>{entityName(entity, entity.entityId)}</option>)}</datalist>
      {widgets.map((widget, index) => <fieldset key={widget.id}>
        <legend>{names[widget.type]} {index + 1}</legend>
        <div className="widget-edit-actions">
          <button type="button" className="secondary-button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`${names[widget.type]} ${index + 1} nach oben`}>↑</button>
          <button type="button" className="secondary-button" disabled={index === widgets.length - 1} onClick={() => move(index, 1)} aria-label={`${names[widget.type]} ${index + 1} nach unten`}>↓</button>
          <button type="button" className="secondary-button" onClick={() => setWidgets((current) => current.filter((entry) => entry.id !== widget.id))}>Entfernen</button>
        </div>
        {widget.type === "energy" && <>
          <p>Netz: positiv = Bezug, negativ = Einspeisung. Leistungssensoren: W, kW oder MW.</p>
          <div className="form-grid">{idInput(widget, "solar", "PV-Leistung")}{idInput(widget, "grid", "Netzleistung")}
            {idInput(widget, "home", "Hausverbrauch")}{idInput(widget, "battery", "Batterieleistung")}
            {idInput(widget, "batteryLevel", "Batterieladestand")}
            <label>Batterie-Vorzeichen<select name={`${widget.id}.batteryPositive`} defaultValue={widget.batteryPositive}>
              <option value="charge">Positiv = Laden</option><option value="discharge">Positiv = Entladen</option>
            </select></label></div>
        </>}
        {widget.type === "chart" && <>
          <ChartBuilderFields id={widget.id} expression={chartQueries[widget.id]?.expression ?? ""} builder={chartQueries[widget.id]?.builder}
            metricsStatus={metricsStatus} requestMetrics={requestMetrics}
            onChange={(value) => setChartQueries((current) => ({ ...current, [widget.id]: value }))} />
          <div className="form-grid">
            <label>Titel<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
            <label>Achsen-Einheit<input key={chartQueries[widget.id]?.builder?.unit ?? ""} name={`${widget.id}.unit`} maxLength={40} defaultValue={chartQueries[widget.id]?.builder?.unit ?? widget.unit} /></label>
            <label>Diagrammtyp<select name={`${widget.id}.presentation`} defaultValue={widget.presentation}>
              <option value="line">Linien</option><option value="area">Fläche</option><option value="bar">Balken</option>
            </select></label>
            <label>Standard-Zeitraum<select name={`${widget.id}.defaultRange`} defaultValue={widget.defaultRange ?? "24h"}>
              <option value="1h">1 Stunde</option><option value="6h">6 Stunden</option>
              <option value="24h">24 Stunden</option><option value="7T">7 Tage</option>
            </select></label>
            <label>Aktualisierung<select name={`${widget.id}.refreshSeconds`} defaultValue={widget.refreshSeconds ?? 0}>
              <option value="0">Manuell</option><option value="30">30 Sekunden</option>
              <option value="60">1 Minute</option><option value="300">5 Minuten</option>
              <option value="900">15 Minuten</option><option value="3600">1 Stunde</option>
            </select></label>
            <label>Linienbreite<input type="number" name={`${widget.id}.lineWidth`} min={1} max={8} step="0.5" defaultValue={widget.lineWidth ?? 2} /></label>
            <label>Farbe der ersten Datenreihe<input type="color" name={`${widget.id}.color`} defaultValue={widget.color ?? "#83cbb0"} /></label>
            <label>Achsenminimum (leer = automatisch)<input type="number" step="any" name={`${widget.id}.yMin`} defaultValue={widget.yMin ?? ""} /></label>
            <label>Achsenmaximum (leer = automatisch)<input type="number" step="any" name={`${widget.id}.yMax`} defaultValue={widget.yMax ?? ""} /></label>
          </div>
          <label className="checkbox-field"><input type="checkbox" name={`${widget.id}.showLegend`} defaultChecked={widget.showLegend ?? true} />Legende anzeigen</label>
        </>}
        {widget.type === "entities" && <>
          <label>Titel<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
          <EntityPicker id={widget.id} initialIds={widget.ids} entities={entities} areas={areas}
            onIds={(ids) => patchWidget(widget.id, { ids })} />
          <fieldset className="threshold-fieldset"><legend>Schwellwerte der Kachel</legend>
            <p className="dialog-note">Gilt für alle numerischen Entitäten dieser Kachel (Farbe des Werts).</p>
            <ThresholdEditor value={widget.thresholds} onChange={(thresholds) => patchWidget(widget.id, { thresholds })} />
            {widget.ids.length > 0 && <details><summary>Pro Entität anpassen</summary>
              {widget.ids.map((entityId) => <div key={entityId} className="threshold-entity">
                <strong>{entityName(entities[entityId], entityId)}</strong>
                <ThresholdEditor value={widget.entityThresholds?.[entityId]} enableLabel="Eigene Schwellwerte" removeLabel="Kachel-Schwellwerte verwenden"
                  onChange={(set) => {
                    const { [entityId]: _removed, ...rest } = widget.entityThresholds ?? {};
                    patchWidget(widget.id, { entityThresholds: set ? { ...rest, [entityId]: set } : rest });
                  }} />
              </div>)}
            </details>}
          </fieldset>
        </>}
        {widget.type === "gauge" && <>
          <div className="form-grid">
            <label>Titel (leer = Entitätsname)<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
            {idInput(widget, "entity", "Entität")}
            <label>Minimum<input type="number" step="any" name={`${widget.id}.min`} defaultValue={widget.min} required /></label>
            <label>Maximum<input type="number" step="any" name={`${widget.id}.max`} defaultValue={widget.max} required /></label>
          </div>
          <fieldset className="threshold-fieldset"><legend>Farbbereiche</legend>
            <ThresholdEditor value={widget.thresholds} onChange={(thresholds) => patchWidget(widget.id, { thresholds })} />
          </fieldset>
        </>}
        {widget.type === "text" && <>
          <label>Titel<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
          <label>Text<textarea name={`${widget.id}.text`} rows={4} maxLength={4000} defaultValue={widget.text} /></label>
        </>}
        {widget.type === "clock" && <>
          <label>Titel<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
          <label className="checkbox-field"><input type="checkbox" name={`${widget.id}.showDate`} defaultChecked={widget.showDate} />Datum anzeigen</label>
          <label className="checkbox-field"><input type="checkbox" name={`${widget.id}.showSeconds`} defaultChecked={widget.showSeconds} />Sekunden anzeigen</label>
        </>}
      </fieldset>)}
      <div className="add-widget">
        <label>Widgettyp<select value={newType} onChange={(event) => {
          const value = event.currentTarget.value;
          if (value === "energy" || value === "chart" || value === "gauge" || value === "entities" || value === "text" || value === "clock") setNewType(value);
        }}><option value="energy">Energiefluss</option><option value="chart">Diagramm</option><option value="gauge">Anzeige (Gauge)</option><option value="entities">Entitäten</option><option value="text">Text</option><option value="clock">Uhr</option></select></label>
        <button type="button" className="secondary-button" onClick={add} disabled={widgets.length >= 12}>Widget hinzufügen</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Abbrechen</button>
        <button type="submit" className="primary-button" disabled={saving}>{saving ? "Übernimmt …" : "Übernehmen"}</button></div>
    </form>
  </dialog>;
}

function EntityPicker({ id, initialIds, entities, areas, onIds }: {
  id: string; initialIds: string[]; entities: Record<string, Entity>; areas: Record<string, string>; onIds: (ids: string[]) => void;
}) {
  const [text, setText] = useState(initialIds.join("\n"));
  const selected = parseEntityIds(text);
  return <>
    <EntitySearch entities={entities} areas={areas} selected={selected} label="Entitäten suchen und hinzufügen" onSelect={(entityId) => {
      const next = selected.includes(entityId) ? selected.filter((value) => value !== entityId) : [...selected, entityId];
      setText(next.join("\n"));
      onIds(next);
    }} />
    <label>Entitäts-IDs (Komma oder Zeilenumbruch)<textarea name={`${id}.ids`} rows={3} value={text} onChange={(event) => { setText(event.currentTarget.value); onIds(parseEntityIds(event.currentTarget.value)); }} /></label>
  </>;
}
