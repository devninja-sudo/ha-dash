import { useCallback, useEffect, useState } from "react";
import { ChartWidget } from "./ChartWidget.js";
import { EntityWidget } from "./EntityWidget.js";
import { EnergyWidget } from "./EnergyWidget.js";
import { InfoWidget } from "./InfoWidget.js";
import { readConfig, type DashboardConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import { SettingsDialog } from "./SettingsDialog.js";
import { useDashboard } from "./use-dashboard.js";

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="clock"><strong>{new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" }).format(now)}</strong>
    <span>{new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" }).format(now)}</span></div>;
}

export function App() {
  const dashboard = useDashboard();
  const [saved, setSaved] = useState(() => readConfig({ getItem: (key) => window.localStorage.getItem(key) }));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editRevision, setEditRevision] = useState<string | null>(null);
  const config = dashboard.dashboardConfig ?? saved.config;
  const haConnected = dashboard.connection === "connected" && dashboard.haStatus === "connected";
  const entities = haConnected ? dashboard.entities : {};
  const save = useCallback(async (value: DashboardConfig): Promise<string | undefined> => {
    try {
      const persisted = await dashboard.saveDashboardConfig(value, editRevision);
      setSaved({ config: persisted });
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : "Die Konfiguration konnte nicht auf dem Backend gespeichert werden.";
    }
  }, [dashboard.saveDashboardConfig, editRevision]);
  const openSettings = () => {
    if (!dashboard.dashboardConfigLoaded) return;
    setEditRevision(dashboard.dashboardRevision);
    setSettingsOpen(true);
  };
  const firstEnergy = config.widgets.find((widget) => widget.type === "energy");
  const firstChart = config.widgets.find((widget) => widget.type === "chart");
  const firstEntities = config.widgets.find((widget) => widget.type === "entities");
  const needsHa = config.widgets.some((widget) => widget.type === "energy"
    ? Boolean(widget.solar || widget.grid || widget.home || widget.battery || widget.batteryLevel)
    : widget.type === "entities" && widget.ids.length > 0);
  const haError = dashboard.haStatus === "auth_error" ? "Home Assistant: Authentifizierung fehlgeschlagen"
    : dashboard.haStatus === "timeout" ? "Home Assistant: Zeitüberschreitung"
      : dashboard.haStatus === "disabled" ? "Home Assistant nicht konfiguriert"
        : dashboard.haStatus === "connection_error" || dashboard.haStatus === "disconnected" ? "Home Assistant nicht erreichbar" : "";
  return <div className="app-shell" id="top">
    <aside className="sidebar">
      <a className="brand" href="#top" aria-label="ha-dash Startseite"><span className="brand-mark"><Icon name="home" /></span>
        <span>ha<span className="brand-accent">.</span>dash</span></a>
      <nav className="navigation" aria-label="Hauptnavigation">
        <a className="nav-link nav-link--active" href="#top" aria-current="page"><Icon name="home" /><span>Übersicht</span></a>
        {firstEnergy && <a className="nav-link" href="#energy"><Icon name="sun" /><span>Energie</span></a>}
        {firstChart && <a className="nav-link" href="#history"><Icon name="chart" /><span>Verlauf</span></a>}
        {firstEntities && <a className="nav-link" href="#devices"><Icon name="devices" /><span>Entitäten</span></a>}
      </nav>
      <div className="sidebar-bottom">
        <button className="nav-link" disabled={!dashboard.dashboardConfigLoaded}
          aria-pressed={editing} onClick={() => setEditing((value) => !value)}>
          <Icon name="settings" /><span>{editing ? "Bearbeiten beenden" : "Bearbeiten"}</span>
        </button>
      </div>
    </aside>
    <main className="main-content">
      <header className="top-bar">
        <h1>Übersicht</h1>
        <Clock />
      </header>
      <div className="content">
        {!dashboard.dashboardConfig && saved.error && <div className="notice" role="alert">{saved.error}</div>}
        {dashboard.dashboardConfigError && <div className="notice" role="alert">{dashboard.dashboardConfigError}</div>}
        {dashboard.connection === "disconnected" && <div className="notice" role="alert">Backend nicht erreichbar</div>}
        {dashboard.connection === "connected" && needsHa && haError && <div className="notice" role="alert">{haError}</div>}
        {editing && <div className="edit-toolbar"><span>Bearbeitungsmodus</span>
          <button type="button" className="secondary-button" disabled={!dashboard.dashboardConfigLoaded} onClick={openSettings}>Widgets konfigurieren</button>
        </div>}
        <div className={`dashboard-grid${editing ? " dashboard-grid--editing" : ""}`}>
          {config.widgets.map((widget) => {
            const onConfigure = editing ? openSettings : undefined;
            if (widget.type === "energy") return <EnergyWidget key={widget.id} config={widget} entities={entities} connected={haConnected} onConfigure={onConfigure} anchor={firstEnergy?.id === widget.id ? "energy" : undefined} />;
            if (widget.type === "chart") return <ChartWidget key={widget.id} config={widget} connection={dashboard.connection} metricsStatus={dashboard.metricsStatus} requestRange={dashboard.requestRange} onConfigure={onConfigure} anchor={firstChart?.id === widget.id ? "history" : undefined} />;
            if (widget.type === "entities") return <EntityWidget key={widget.id} config={widget} entities={entities} connected={haConnected} onConfigure={onConfigure} anchor={firstEntities?.id === widget.id ? "devices" : undefined} />;
            return <InfoWidget key={widget.id} config={widget} onConfigure={onConfigure} />;
          })}
        </div>
      </div>
    </main>
    {settingsOpen && <SettingsDialog config={config} entities={dashboard.entities} onClose={() => setSettingsOpen(false)} onSave={save} />}
  </div>;
}
