import { useMemo, useState } from "react";
import type { Entity } from "./use-dashboard.js";
import { entityName, entityValue } from "./values.js";

const MAX_RESULTS = 50;
const text = (value: unknown) => typeof value === "string" ? value : "";

/** Aufklappbare Suche über alle HA-Entitäten mit Filtern für Raum, Domain, Geräteklasse und Einheit. */
export function EntitySearch({ entities, areas, selected = [], label = "Entität suchen", onSelect }: {
  entities: Record<string, Entity>;
  areas: Record<string, string>;
  selected?: string[];
  label?: string;
  onSelect: (entityId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("");
  const [domain, setDomain] = useState("");
  const [deviceClass, setDeviceClass] = useState("");
  const [unit, setUnit] = useState("");

  const all = useMemo(() => Object.values(entities).map((entity) => ({
    entity,
    domain: entity.entityId.split(".")[0] ?? "",
    deviceClass: text(entity.attributes.device_class),
    unit: text(entity.attributes.unit_of_measurement),
    area: areas[entity.entityId] ?? "",
    name: entityName(entity, entity.entityId),
  })), [entities, areas]);
  const options = (pick: (item: (typeof all)[number]) => string) => [...new Set(all.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de"));
  const areaOptions = useMemo(() => options((item) => item.area), [all]);
  const domainOptions = useMemo(() => options((item) => item.domain), [all]);
  const classOptions = useMemo(() => options((item) => item.deviceClass), [all]);
  const unitOptions = useMemo(() => options((item) => item.unit), [all]);

  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = open ? all.filter((item) => (!area || item.area === area) && (!domain || item.domain === domain)
    && (!deviceClass || item.deviceClass === deviceClass) && (!unit || item.unit === unit)
    && tokens.every((token) => `${item.name} ${item.entity.entityId} ${item.area}`.toLowerCase().includes(token)))
    .sort((a, b) => a.name.localeCompare(b.name, "de")) : [];
  const select = (name: string, value: string, set: (value: string) => void, choices: string[], all: string) =>
    <label>{name}<select value={value} onChange={(event) => set(event.currentTarget.value)}>
      <option value="">{all}</option>{choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}</select></label>;

  if (!open) return <button type="button" className="secondary-button" onClick={() => setOpen(true)}>{label}</button>;
  return <div className="entity-search">
    <div className="entity-search-bar">
      <label>Suche<input type="search" autoFocus value={query} placeholder="z. B. wohnzimmer temperatur" onChange={(event) => setQuery(event.currentTarget.value)} /></label>
      <button type="button" className="secondary-button" onClick={() => setOpen(false)}>Schließen</button>
    </div>
    <div className="form-grid">
      {areaOptions.length > 0 && select("Raum", area, setArea, areaOptions, "Alle Räume")}
      {select("Domain", domain, setDomain, domainOptions, "Alle")}
      {classOptions.length > 0 && select("Geräteklasse", deviceClass, setDeviceClass, classOptions, "Alle")}
      {unitOptions.length > 0 && select("Einheit", unit, setUnit, unitOptions, "Alle")}
    </div>
    {all.length === 0 ? <p className="dialog-note">Keine Entitäten verfügbar. Ist Home Assistant verbunden?</p>
      : <ul className="entity-search-results" aria-label="Suchergebnisse">
        {matches.slice(0, MAX_RESULTS).map((item) => <li key={item.entity.entityId}>
          <button type="button" aria-pressed={selected.includes(item.entity.entityId)} onClick={() => onSelect(item.entity.entityId)}>
            <span><strong>{item.name}</strong><small>{item.entity.entityId}{item.area ? ` · ${item.area}` : ""}</small></span>
            <span>{selected.includes(item.entity.entityId) ? "✓ " : ""}{entityValue(item.entity)}</span>
          </button></li>)}
        {matches.length === 0 && <li className="dialog-note">Keine Treffer</li>}
        {matches.length > MAX_RESULTS && <li className="dialog-note">{matches.length - MAX_RESULTS} weitere Treffer – Suche eingrenzen</li>}
      </ul>}
  </div>;
}
