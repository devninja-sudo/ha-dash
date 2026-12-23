import { useId } from "react";
import type { EnergyConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import type { Entity } from "./use-dashboard.js";
import { entityValue, formatPower, powerWatts } from "./values.js";

function Flow({ path, direction, color, markerId }: { path: string; direction: "forward" | "reverse" | "off"; color: string; markerId: string }) {
  return <g>
    <path d={path} className="flow-track" />
    {direction !== "off" && <path d={path} className={`flow-active flow-active--${direction}`} style={{ color }}
      markerStart={direction === "reverse" ? `url(#${markerId})` : undefined}
      markerEnd={direction === "forward" ? `url(#${markerId})` : undefined} />}
  </g>;
}

export function EnergyWidget({ config, entities, connected, onConfigure, anchor }: {
  config: EnergyConfig; entities: Record<string, Entity>; connected: boolean; onConfigure?: (() => void) | undefined; anchor?: string | undefined;
}) {
  const markerId = `energy-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const solar = powerWatts(entities[config.solar]);
  const grid = powerWatts(entities[config.grid]);
  const home = powerWatts(entities[config.home]);
  const battery = powerWatts(entities[config.battery]);
  const batteryLevel = config.batteryLevel && connected ? entityValue(entities[config.batteryLevel]) : "—";
  const batteryCharging = battery !== undefined && (config.batteryPositive === "charge" ? battery > 0 : battery < 0);
  const gridLabel = grid === undefined || grid === 0 ? "Stromnetz" : grid > 0 ? "Netzbezug" : "Einspeisung";
  const configured = Boolean(config.solar || config.grid || config.home || config.battery || config.batteryLevel);
  const live = connected && [solar, grid, home, battery].some((value) => value !== undefined);
  const status = live ? "" : !configured ? "Nicht konfiguriert" : connected ? "Keine Leistungsdaten" : "Home Assistant nicht erreichbar";
  const batteryState = battery === undefined || battery === 0 ? "" : batteryCharging ? "Laden" : "Entladen";
  return <section className={`widget energy-widget span-${config.size}`} id={anchor} aria-label="Energiefluss">
    <div className="widget-heading">
      <h2>Energiefluss</h2>
      <div className="heading-actions">{status && <span className="widget-status">{status}</span>}
        {onConfigure && <button className="icon-button" aria-label="Energiefluss konfigurieren" onClick={onConfigure}><Icon name="settings" /></button>}</div>
    </div>
    <div className="energy-visual">
      <svg className="flow-lines" viewBox="0 0 600 270" preserveAspectRatio="none" aria-hidden="true">
        <defs><marker id={markerId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7"
          markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0 L8 4 L0 8 Z" fill="context-stroke" /></marker></defs>
        <Flow markerId={markerId} path="M300 75 L300 103" color="#dfc47f" direction={solar !== undefined && solar > 0 ? "forward" : "off"} />
        <Flow markerId={markerId} path="M142 157 L230 157" color={grid !== undefined && grid < 0 ? "#d9b677" : "#7ab6ea"} direction={grid === undefined || grid === 0 ? "off" : grid > 0 ? "forward" : "reverse"} />
        <Flow markerId={markerId} path="M458 157 L370 157" color={batteryCharging ? "#8ad2b5" : "#d9b677"} direction={battery === undefined || battery === 0 ? "off" : batteryCharging ? "reverse" : "forward"} />
      </svg>
      <div className="energy-node node-solar">
        <span className="energy-icon energy-icon--sun"><Icon name="sun" /></span>
        <span className="node-label">PV-Leistung</span><strong>{formatPower(solar)}</strong>
      </div>
      <div className="energy-node node-grid">
        <span className="energy-icon energy-icon--grid"><Icon name="grid" /></span>
        <span className="node-label">{gridLabel}</span><strong>{formatPower(grid === undefined ? undefined : Math.abs(grid))}</strong>
      </div>
      <div className="energy-node node-home">
        <span className="energy-icon energy-icon--home"><Icon name="home" /></span>
        <span className="node-label">Hausverbrauch</span><strong>{formatPower(home)}</strong>
      </div>
      <div className="energy-node node-battery">
        <span className="energy-icon energy-icon--battery"><Icon name="battery" /></span>
        <span className="node-label">Batterie</span><strong>{formatPower(battery === undefined ? undefined : Math.abs(battery))}</strong>
        <span className="node-detail">{batteryLevel}{batteryState && ` · ${batteryState}`}</span>
      </div>
    </div>
  </section>;
}
