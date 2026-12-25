import { useState } from "react";
import type { EntityConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import type { Entity, ServiceCall } from "./use-dashboard.js";
import { thresholdColor } from "../../../shared/thresholds.js";
import { entityName, entityValue } from "./values.js";

export function EntityWidget({ config, entities, connected, onCall, onConfigure, anchor }: {
  config: EntityConfig; entities: Record<string, Entity>; connected: boolean; onCall: (call: ServiceCall) => Promise<void>; onConfigure?: (() => void) | undefined; anchor?: string | undefined;
}) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const call = async (id: string, request: Omit<ServiceCall, "entityId">) => {
    setBusy(id); setError("");
    try { await onCall({ entityId: id, ...request }); } catch (reason) { setError(reason instanceof Error ? reason.message : "Schaltbefehl fehlgeschlagen"); } finally { setBusy(undefined); }
  };
  return <section className={`widget entities-widget span-${config.size}`} id={anchor} aria-label={config.title || "Entitäten"}>
    <div className="widget-heading">
      <h2>{config.title || "Entitäten"}</h2>
      {onConfigure && <button className="icon-button" onClick={onConfigure} aria-label="Entitäten konfigurieren"><Icon name="settings" /></button>}
    </div>
    {config.ids.length === 0
      ? <div className="entity-empty">Keine Entitäten konfiguriert</div>
      : <div className="entity-grid">{config.ids.map((id) => {
        const entity = entities[id];
        const domain = id.split(".")[0] ?? "";
        const deviceClass = entity?.attributes.device_class;
        const icon = domain === "light" ? "light" : domain === "switch" || domain === "input_boolean" ? "switch"
          : deviceClass === "temperature" || domain === "climate" ? "temperature"
            : deviceClass === "humidity" || deviceClass === "moisture" ? "humidity" : "sensor";
        const active = entity?.state === "on";
        const numeric = entity && entity.state.trim() ? Number(entity.state) : NaN;
        const accent = connected ? thresholdColor(config.entityThresholds?.[id] ?? config.thresholds, numeric) : undefined;
        const body = <>
          <span className={`entity-icon${active ? " entity-icon--active" : ""}`}><Icon name={icon} /></span>
          <div className="entity-copy"><span title={id}>{entityName(entity, id)}</span><strong style={accent ? { color: accent } : undefined}>{connected ? entityValue(entity) : "Nicht verfügbar"}</strong></div>
        </>;
        const usable = connected && entity !== undefined && entity.state !== "unavailable" && !onConfigure;
        const disabled = !usable || busy === id;
        if (["light", "switch", "input_boolean", "fan"].includes(domain)) {
          return <button type="button" className="entity-card entity-card--switch" key={id} aria-pressed={active}
            disabled={disabled} onClick={() => void call(id, { service: "toggle" })}>{body}</button>;
        }
        if (["scene", "script", "button", "input_button"].includes(domain)) {
          const service = domain === "scene" || domain === "script" ? "turn_on" : "press";
          return <button type="button" className="entity-card entity-card--switch" key={id}
            disabled={disabled} onClick={() => void call(id, { service })}>{body}</button>;
        }
        const hvacModes = Array.isArray(entity?.attributes.hvac_modes) ? (entity.attributes.hvac_modes as unknown[]).filter((mode): mode is string => typeof mode === "string") : [];
        const target = Number(entity?.attributes.temperature);
        const targetStep = Number(entity?.attributes.target_temp_step) > 0 ? Number(entity?.attributes.target_temp_step) : 0.5;
        const changeTarget = (delta: number) => {
          const minTemp = Number(entity?.attributes.min_temp);
          const maxTemp = Number(entity?.attributes.max_temp);
          let next = Number((target + delta).toFixed(2));
          if (Number.isFinite(minTemp)) next = Math.max(minTemp, next);
          if (Number.isFinite(maxTemp)) next = Math.min(maxTemp, next);
          void call(id, { service: "set_temperature", value: next });
        };
        const control = domain === "climate" ? <div className="entity-controls">
          {Number.isFinite(target) && <>
            <button type="button" className="secondary-button" aria-label="Solltemperatur verringern" disabled={disabled} onClick={() => changeTarget(-targetStep)}>−</button>
            <strong className="entity-target">{target.toLocaleString("de-DE")} °</strong>
            <button type="button" className="secondary-button" aria-label="Solltemperatur erhöhen" disabled={disabled} onClick={() => changeTarget(targetStep)}>+</button>
          </>}
          {hvacModes.length > 0 && <select className="entity-select" disabled={disabled} aria-label="Betriebsart" value={entity?.state ?? ""}
            onChange={(event) => void call(id, { service: "set_hvac_mode", option: event.currentTarget.value })}>
            {hvacModes.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
          </select>}
        </div> : domain === "media_player" ? <div className="entity-controls">
          <button type="button" className="secondary-button" aria-label="Zurück" disabled={disabled} onClick={() => void call(id, { service: "media_previous_track" })}>⏮</button>
          <button type="button" className="secondary-button" aria-label="Wiedergabe/Pause" disabled={disabled} onClick={() => void call(id, { service: "media_play_pause" })}>⏯</button>
          <button type="button" className="secondary-button" aria-label="Weiter" disabled={disabled} onClick={() => void call(id, { service: "media_next_track" })}>⏭</button>
          <button type="button" className="secondary-button" aria-label="Leiser" disabled={disabled} onClick={() => void call(id, { service: "volume_down" })}>🔉</button>
          <button type="button" className="secondary-button" aria-label="Lauter" disabled={disabled} onClick={() => void call(id, { service: "volume_up" })}>🔊</button>
        </div> : domain === "cover" ? <div className="entity-controls">
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => void call(id, { service: "open_cover" })}>Auf</button>
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => void call(id, { service: "stop_cover" })}>Stopp</button>
          <button type="button" className="secondary-button" disabled={disabled} onClick={() => void call(id, { service: "close_cover" })}>Zu</button>
        </div> : domain === "select" || domain === "input_select" ? <select className="entity-select" disabled={disabled}
          aria-label={entityName(entity, id)} value={entity?.state ?? ""} onChange={(event) => void call(id, { service: "select_option", option: event.currentTarget.value })}>
          {(Array.isArray(entity?.attributes.options) ? entity.attributes.options as unknown[] : []).filter((option): option is string => typeof option === "string")
            .map((option) => <option key={option} value={option}>{option}</option>)}
        </select> : domain === "number" || domain === "input_number" ? (() => {
          const current = Number(entity?.state);
          const step = Number(entity?.attributes.step) > 0 ? Number(entity?.attributes.step) : 1;
          const min = Number(entity?.attributes.min);
          const max = Number(entity?.attributes.max);
          const change = (delta: number) => {
            const decimals = (String(step).split(".")[1] ?? "").length;
            let next = Number((current + delta).toFixed(decimals));
            if (Number.isFinite(min)) next = Math.max(min, next);
            if (Number.isFinite(max)) next = Math.min(max, next);
            void call(id, { service: "set_value", value: next });
          };
          const valid = Number.isFinite(current);
          return <div className="entity-controls">
            <button type="button" className="secondary-button" aria-label="Verringern" disabled={disabled || !valid || (Number.isFinite(min) && current <= min)} onClick={() => change(-step)}>−</button>
            <button type="button" className="secondary-button" aria-label="Erhöhen" disabled={disabled || !valid || (Number.isFinite(max) && current >= max)} onClick={() => change(step)}>+</button>
          </div>;
        })() : null;
        return <article className={`entity-card${control ? " entity-card--control" : ""}`} key={id}>{body}{control}</article>;
      })}</div>}
    {error && <div className="notice" role="alert">{error}</div>}
  </section>;
}
