import { useEffect, useMemo, useState } from "react";
import { positionWidgets, updatePosition, type GridPosition } from "../../../shared/layout.js";
import { GaugeWidget } from "./GaugeWidget.js";
import { ChartWidget } from "./ChartWidget.js";
import { EntityWidget } from "./EntityWidget.js";
import { EnergyWidget } from "./EnergyWidget.js";
import { GridItem } from "./GridItem.js";
import { InfoWidget } from "./InfoWidget.js";
import { newWidget, readConfig, type DashboardConfig, type WidgetConfig } from "./dashboard-config.js";
import { Icon } from "./icons.js";
import { ConnectionsDialog } from "./ConnectionsDialog.js";
import { UpdateDialog } from "./UpdateDialog.js";
import { AddWidgetDialog, DashboardsDialog } from "./EditDialogs.js";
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
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [dashboardsOpen, setDashboardsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [newType, setNewType] = useState<WidgetConfig["type"]>("chart");
  const [editRevision, setEditRevision] = useState<string | null>(null);
  const [draft, setDraft] = useState<DashboardConfig | null>(null);
  const [draftBaseline, setDraftBaseline] = useState("");
  const [dashboardName, setDashboardName] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const [dashboardBusy, setDashboardBusy] = useState(false);
  const [dashboardError, setDashboardError] = useState("");
  const persistedConfig = dashboard.dashboardConfig ?? saved.config;
  const positioned = useMemo(() => {
    try { return { config: positionWidgets(persistedConfig), error: "" }; }
    catch (error) { return { config: persistedConfig, error: error instanceof Error ? error.message : "Das Raster konnte nicht erstellt werden." }; }
  }, [persistedConfig]);
  const config = draft ?? positioned.config;
  const dirty = draft !== null && JSON.stringify(draft) !== draftBaseline;
  const activeDashboard = dashboard.dashboards.find((entry) => entry.id === dashboard.dashboardId);
  useEffect(() => setRenameValue(activeDashboard?.name ?? ""), [activeDashboard?.name, dashboard.dashboardId]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const haConnected = dashboard.connection === "connected" && dashboard.haStatus === "connected";
  const entities = haConnected ? dashboard.entities : {};
  const save = async () => {
    if (!draft || dashboardBusy) return;
    setDashboardBusy(true);
    setDashboardError("");
    try {
      const persisted = await dashboard.saveDashboardConfig(draft, editRevision);
      if (dashboard.dashboardId === "default") setSaved({ config: persisted });
      setDraft(null);
      setEditing(false);
    } catch (error) {
      setDashboardError(error instanceof Error ? error.message : "Die Konfiguration konnte nicht auf dem Backend gespeichert werden.");
    } finally {
      setDashboardBusy(false);
    }
  };
  const startEditing = () => {
    if (!dashboard.dashboardConfigLoaded || dashboardBusy || positioned.error) return;
    setDraft(positioned.config);
    setDraftBaseline(JSON.stringify(positioned.config));
    setEditRevision(dashboard.dashboardRevision);
    setDashboardError("");
    setEditing(true);
  };
  const discard = () => {
    if (dirty && !window.confirm("Ungespeicherte Änderungen verwerfen?")) return;
    setDraft(null);
    setDashboardError("");
    setEditing(false);
  };
  const openSettings = () => {
    if (!dashboard.dashboardConfigLoaded || dashboardBusy) return;
    setSettingsOpen(true);
  };
  const updateLayout = (id: string, position: GridPosition) => {
    if (!draft || dashboardBusy) return;
    const updated = updatePosition(draft, id, position);
    if (!updated) {
      setDashboardError("Hier ist nicht genug freier Platz im Raster.");
      return;
    }
    setDashboardError("");
    setDraft(updated);
  };
  const addWidget = () => {
    if (!draft || dashboardBusy) return;
    let id: string;
    do { id = `widget-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`; } while (draft.widgets.some((widget) => widget.id === id));
    try {
      setDraft(positionWidgets({ ...draft, widgets: [...draft.widgets, newWidget(newType, id)] }));
      setDashboardError("");
      setAddOpen(false);
      setSettingsOpen(true);
    } catch (error) {
      setAddOpen(false);
      setDashboardError(error instanceof Error ? error.message : "Kein Platz mehr im Raster.");
    }
  };
  const updateWidgets = async (value: DashboardConfig): Promise<string | undefined> => {
    try {
      setDraft(positionWidgets(value));
      setDashboardError("");
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : "Widgets konnten nicht angeordnet werden.";
    }
  };
  const changeDashboard = async (id: string) => {
    if (dirty) return;
    setDashboardBusy(true);
    setDashboardError("");
    try {
      await dashboard.requestDashboardConfig(id);
      setEditing(false);
      setDraft(null);
    } catch (error) {
      setDashboardError(error instanceof Error ? error.message : "Dashboard konnte nicht geladen werden.");
    } finally {
      setDashboardBusy(false);
    }
  };
  const createDashboard = async () => {
    const name = dashboardName.trim();
    if (!name) return;
    setDashboardBusy(true);
    setDashboardError("");
    try {
      await dashboard.createDashboard(name);
      setDashboardName("");
      setEditing(false);
      setDraft(null);
    } catch (error) {
      setDashboardError(error instanceof Error ? error.message : "Dashboard konnte nicht erstellt werden.");
    } finally {
      setDashboardBusy(false);
    }
  };
  const deleteDashboard = async () => {
    if (!dashboard.dashboardRevision || dashboard.dashboardId === "default" ||
      !window.confirm(`Dashboard „${activeDashboard?.name ?? ""}“ wirklich löschen?`)) return;
    setDashboardBusy(true);
    setDashboardError("");
    try {
      await dashboard.deleteDashboard(dashboard.dashboardId, dashboard.dashboardRevision);
      setEditing(false);
      setDraft(null);
    } catch (error) {
      setDashboardError(error instanceof Error ? error.message : "Dashboard konnte nicht gelöscht werden.");
    } finally {
      setDashboardBusy(false);
    }
  };
  const renameDashboard = async () => {
    const name = renameValue.trim();
    if (!name) return;
    setDashboardBusy(true);
    setDashboardError("");
    try {
      await dashboard.renameDashboard(name, persistedConfig, editRevision);
      setEditing(false);
      setDraft(null);
    } catch (error) {
      setDashboardError(error instanceof Error ? error.message : "Dashboard konnte nicht umbenannt werden.");
    } finally {
      setDashboardBusy(false);
    }
  };
  const needsHa = config.widgets.some((widget) => widget.type === "energy"
    ? Boolean(widget.solar || widget.grid || widget.home || widget.battery || widget.batteryLevel)
    : widget.type === "entities" ? widget.ids.length > 0 : widget.type === "gauge" && Boolean(widget.entity));
  const haError = dashboard.haStatus === "auth_error" ? "Home Assistant: Authentifizierung fehlgeschlagen"
    : dashboard.haStatus === "timeout" ? "Home Assistant: Zeitüberschreitung"
      : dashboard.haStatus === "disabled" ? "Home Assistant nicht konfiguriert"
        : dashboard.haStatus === "connection_error" || dashboard.haStatus === "disconnected" ? "Home Assistant nicht erreichbar" : "";
  const nav = (action: () => void) => () => { setMenuOpen(false); action(); };
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menuOpen]);
  return <div className="app-shell" id="top">
    <button type="button" className="menu-button" aria-label="Menü öffnen" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}><Icon name="menu" /></button>
    {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}
    <aside className={`sidebar${menuOpen ? " sidebar--open" : ""}`} aria-hidden={!menuOpen} inert={!menuOpen}>
      <a className="brand" href="#top" aria-label="ha-dash Startseite"><span className="brand-mark"><Icon name="home" /></span>
        <span>ha<span className="brand-accent">.</span>dash</span></a>
      <nav className="navigation" aria-label="Hauptnavigation">
        {dashboard.dashboards.map((entry) => <button key={entry.id} type="button"
          className={`nav-link${entry.id === dashboard.dashboardId ? " nav-link--active" : ""}`}
          disabled={dashboardBusy || !dashboard.dashboardConfigLoaded || dirty}
          aria-current={entry.id === dashboard.dashboardId ? "page" : undefined}
          onClick={nav(() => void changeDashboard(entry.id))}><Icon name={entry.id === "energy" ? "sun" : "home"} /><span>{entry.name}</span></button>)}
      </nav>
      <div className="sidebar-bottom">
        <button className="nav-link" onClick={nav(() => setUpdatesOpen(true))}>
          <Icon name="chart" /><span>Updates</span>
        </button>
        <button className="nav-link" onClick={nav(() => setConnectionsOpen(true))}>
          <Icon name="devices" /><span>Verbindungen</span>
        </button>
        <button className="nav-link" disabled={!dashboard.dashboardConfigLoaded || dashboardBusy || (!editing && !!positioned.error)}
          aria-pressed={editing} onClick={nav(editing ? discard : startEditing)}>
          <Icon name="settings" /><span>{editing ? "Bearbeiten beenden" : "Bearbeiten"}</span>
        </button>
      </div>
    </aside>
    <main className="main-content">
      <header className="top-bar">
        <h1 className="visually-hidden">{activeDashboard?.name ?? "Übersicht"}</h1>
        <Clock />
      </header>
      <div className="content">
        {!dashboard.dashboardConfig && saved.error && <div className="notice" role="alert">{saved.error}</div>}
        {dashboard.dashboardConfigError && <div className="notice" role="alert">{dashboard.dashboardConfigError}</div>}
        {dashboardError && <div className="notice" role="alert">{dashboardError}</div>}
        {positioned.error && !editing && <div className="notice" role="alert">{positioned.error} Bitte Konfiguration überprüfen.</div>}
        {dashboard.connection === "disconnected" && <div className="notice" role="alert">Backend nicht erreichbar</div>}
        {dashboard.connection === "connected" && needsHa && haError && <div className="notice" role="alert">{haError} <button type="button" className="secondary-button" onClick={() => setConnectionsOpen(true)}>Verbindungen einrichten</button></div>}
        {editing && <div className="edit-bar" role="toolbar" aria-label="Bearbeiten">
          <button type="button" className="secondary-button" disabled={!dashboard.dashboardConfigLoaded || dashboardBusy} onClick={() => setAddOpen(true)}>+ Widget</button>
          <button type="button" className="secondary-button" disabled={!dashboard.dashboardConfigLoaded || dashboardBusy} onClick={openSettings}>Konfigurieren</button>
          <button type="button" className="secondary-button" disabled={dashboardBusy} onClick={() => setDashboardsOpen(true)}>Dashboards</button>
          <button type="button" className="primary-button" disabled={dashboardBusy} onClick={() => void save()}>Speichern</button>
          <button type="button" className="secondary-button" disabled={dashboardBusy} onClick={discard}>Verwerfen</button>
        </div>}
        <div className="dashboard-grid-scroll"><div className={`dashboard-grid${editing ? " dashboard-grid--editing" : ""}${positioned.error && !draft ? " dashboard-grid--fallback" : ""}`}>
          {config.widgets.map((widget) => {
            const onConfigure = editing ? openSettings : undefined;
            const content = widget.type === "energy" ? <EnergyWidget config={widget} entities={entities} connected={haConnected} onConfigure={onConfigure} />
              : widget.type === "chart" ? <ChartWidget config={widget} connection={dashboard.connection} metricsStatus={dashboard.metricsStatus} requestRange={dashboard.requestRange} onConfigure={onConfigure} />
                : widget.type === "entities" ? <EntityWidget config={widget} entities={entities} connected={haConnected} onCall={dashboard.callService} onConfigure={onConfigure} />
                  : widget.type === "gauge" ? <GaugeWidget config={widget} entities={entities} connected={haConnected} onConfigure={onConfigure} />
                  : <InfoWidget config={widget} onConfigure={onConfigure} />;
            if (!widget.layout || (positioned.error && !draft)) return <div key={widget.id}>{content}</div>;
            return <GridItem key={widget.id} position={widget.layout} editing={editing && !dashboardBusy}
              label={`Widget ${widget.id}`} onChange={(position) => updateLayout(widget.id, position)}>{content}</GridItem>;
          })}
        </div></div>
      </div>
    </main>
    {addOpen && <AddWidgetDialog type={newType} onType={setNewType} onAdd={addWidget} onClose={() => setAddOpen(false)} />}
    {dashboardsOpen && <DashboardsDialog name={renameValue} onName={setRenameValue} newName={dashboardName} onNewName={setDashboardName}
      canRename={!dirty && !dashboardBusy && !!renameValue.trim() && renameValue.trim() !== activeDashboard?.name}
      canCreate={!dirty && !dashboardBusy && !!dashboardName.trim() && dashboard.dashboards.length < 20}
      canDelete={!dirty && !dashboardBusy && dashboard.dashboardId !== "default" && !!dashboard.dashboardRevision}
      onRename={() => { setDashboardsOpen(false); void renameDashboard(); }}
      onCreate={() => { setDashboardsOpen(false); void createDashboard(); }}
      onDelete={() => { setDashboardsOpen(false); void deleteDashboard(); }}
      onClose={() => setDashboardsOpen(false)} />}
    {updatesOpen && <UpdateDialog onClose={() => setUpdatesOpen(false)} />}
    {connectionsOpen && <ConnectionsDialog haStatus={dashboard.haStatus} metricsStatus={dashboard.metricsStatus} onClose={() => setConnectionsOpen(false)} />}
    {settingsOpen && <SettingsDialog config={config} entities={dashboard.entities} metricsStatus={dashboard.metricsStatus} requestMetrics={dashboard.requestMetrics} requestAreas={dashboard.requestAreas} onClose={() => setSettingsOpen(false)} onSave={updateWidgets} />}
  </div>;
}
