import type { EntityConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import type { Entity } from "./use-dashboard.js";
import { entityName, entityValue } from "./values.js";

export function EntityWidget({ config, entities, connected, onConfigure, anchor }: {
  config: EntityConfig; entities: Record<string, Entity>; connected: boolean; onConfigure?: (() => void) | undefined; anchor?: string | undefined;
}) {
  return <section className={`widget entities-widget span-${config.size}`} id={anchor} aria-label={config.title || "Entitäten"}>
    <div className="widget-heading">
      <h2>{config.title || "Entitäten"}</h2>
      {onConfigure && <button className="icon-button" onClick={onConfigure} aria-label="Entitäten konfigurieren"><Icon name="settings" /></button>}
    </div>
    {config.ids.length === 0
      ? <div className="entity-empty">Keine Entitäten konfiguriert</div>
      : <div className="entity-grid">{config.ids.map((id) => {
        const entity = entities[id];
        const domain = id.split(".")[0];
        const deviceClass = entity?.attributes.device_class;
        const icon = domain === "light" ? "light" : domain === "switch" || domain === "input_boolean" ? "switch"
          : deviceClass === "temperature" || domain === "climate" ? "temperature"
            : deviceClass === "humidity" || deviceClass === "moisture" ? "humidity" : "sensor";
        const active = entity?.state === "on";
        return <article className="entity-card" key={id}>
          <span className={`entity-icon${active ? " entity-icon--active" : ""}`}><Icon name={icon} /></span>
          <div className="entity-copy"><span title={id}>{entityName(entity, id)}</span><strong>{connected ? entityValue(entity) : "Nicht verfügbar"}</strong></div>
        </article>;
      })}</div>}
  </section>;
}
