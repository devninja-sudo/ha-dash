import { useEffect, useRef, useState, type FormEvent } from "react";
import { newWidget, parseEntityIds, validateConfig, type DashboardConfig, type EnergyConfig, type WidgetConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import type { Entity } from "./use-dashboard.js";
import { entityName } from "./values.js";

const names = { energy: "Energiefluss", chart: "Diagramm", entities: "Entitäten" } as const;

export function SettingsDialog({ config, entities, onClose, onSave }: {
  config: DashboardConfig;
  entities: Record<string, Entity>;
  onClose: () => void;
  onSave: (value: DashboardConfig) => string | undefined;
}) {
  const [widgets, setWidgets] = useState(config.widgets);
  const [newType, setNewType] = useState<WidgetConfig["type"]>("chart");
  const [error, setError] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  const nextId = useRef(0);
  useEffect(() => {
    dialog.current?.showModal();
    return () => { dialog.current?.close(); };
  }, []);

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (widget: WidgetConfig, field: string) => String(form.get(`${widget.id}.${field}`) ?? "");
    try {
      const saved = validateConfig({ version: 2, widgets: widgets.map((widget) => {
        const text = (field: string) => value(widget, field).trim();
        const common = { id: widget.id, type: widget.type, size: text("size") };
        if (widget.type === "energy") return {
          ...common, solar: text("solar"), grid: text("grid"), home: text("home"), battery: text("battery"),
          batteryLevel: text("batteryLevel"), batteryPositive: text("batteryPositive"),
        };
        if (widget.type === "chart") return {
          ...common, title: text("title"), expression: value(widget, "expression"), unit: text("unit"),
          presentation: text("presentation"),
        };
        return { ...common, title: text("title"), ids: parseEntityIds(value(widget, "ids")) };
      }) });
      const saveError = onSave(saved);
      if (saveError) setError(saveError);
      else onClose();
    } catch {
      setError("Eingaben ungültig. Maximal 12 Widgets, 30 Entitäten je Gruppe und 8192 Zeichen je Abfrage.");
    }
  };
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
  const idInput = (widget: EnergyConfig, name: "solar" | "grid" | "home" | "battery" | "batteryLevel", label: string) =>
    <label>{label}<input name={`${widget.id}.${name}`} defaultValue={widget[name]} list="entity-options" maxLength={255} /></label>;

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
          <label>PromQL-Abfrage<textarea name={`${widget.id}.expression`} rows={2} maxLength={8192} defaultValue={widget.expression} /></label>
          <div className="form-grid">
            <label>Titel<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
            <label>Achsen-Einheit<input name={`${widget.id}.unit`} maxLength={40} defaultValue={widget.unit} /></label>
            <label>Diagrammtyp<select name={`${widget.id}.presentation`} defaultValue={widget.presentation}>
              <option value="line">Linien</option><option value="bar">Balken</option>
            </select></label>
          </div>
        </>}
        {widget.type === "entities" && <>
          <label>Titel<input name={`${widget.id}.title`} maxLength={80} defaultValue={widget.title} /></label>
          <label>Entitäts-IDs (Komma oder Zeilenumbruch)<textarea name={`${widget.id}.ids`} rows={3} defaultValue={widget.ids.join("\n")} /></label>
        </>}
        <label className="size-field">Widgetgröße<select name={`${widget.id}.size`} defaultValue={widget.size}>
          <option value="compact">Kompakt</option><option value="half">Halb</option><option value="wide">Breit</option>
        </select></label>
      </fieldset>)}
      <div className="add-widget">
        <label>Widgettyp<select value={newType} onChange={(event) => {
          const value = event.currentTarget.value;
          if (value === "energy" || value === "chart" || value === "entities") setNewType(value);
        }}><option value="energy">Energiefluss</option><option value="chart">Diagramm</option><option value="entities">Entitäten</option></select></label>
        <button type="button" className="secondary-button" onClick={add} disabled={widgets.length >= 12}>Widget hinzufügen</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Abbrechen</button>
        <button type="submit" className="primary-button">Speichern</button></div>
    </form>
  </dialog>;
}
