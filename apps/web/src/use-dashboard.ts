import { useCallback, useEffect, useRef, useState } from "react";
import {
  PROTOCOL_VERSION, serverMessageSchema, type MetricsQuery, type MetricsResult, type ServerMessage,
} from "../../../shared/protocol.js";
import type { DashboardConfig } from "../../../shared/dashboard.js";

export type Entity = NonNullable<Extract<ServerMessage, { type: "ha.state_changed" }>["newState"]>;
type HaStatus = Extract<ServerMessage, { type: "ha.status" }>["status"];
export type MetricsStatus = Extract<ServerMessage, { type: "metrics.status" }>["status"];
type Connection = "connecting" | "connected" | "disconnected";
type SeriesResult = Extract<MetricsResult, { kind: "series" }>;
type RangeQuery = { expression: string; startMs: number; endMs: number; stepSeconds: number };
type Pending = { resolve: (value: MetricsResult) => void; reject: (error: Error) => void; timer: number };
type PendingDashboard = {
  resolve: (value: ServerMessage) => void;
  reject: (error: Error) => void;
  timer: number;
};

export interface ServiceCall { entityId: string; service: string; option?: string; value?: number }

export function useDashboard() {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [haStatus, setHaStatus] = useState<HaStatus>("disabled");
  const [metricsStatus, setMetricsStatus] = useState<MetricsStatus>("disabled");
  const [entities, setEntities] = useState<Record<string, Entity>>({});
  const [dashboardConfig, setDashboardConfig] = useState<DashboardConfig | null>(null);
  const [dashboardRevision, setDashboardRevision] = useState<string | null>(null);
  const [dashboardConfigLoaded, setDashboardConfigLoaded] = useState(false);
  const [dashboardConfigError, setDashboardConfigError] = useState<string | null>(null);
  const [dashboards, setDashboards] = useState<{ id: string; name: string }[]>([]);
  const [dashboardId, setDashboardId] = useState("default");
  const dashboardIdRef = useRef("default");
  const socketRef = useRef<WebSocket | null>(null);
  const pendingRef = useRef(new Map<string, Pending>());
  const pendingDashboardRef = useRef(new Map<string, PendingDashboard>());
  const nextId = useRef(0);

  const dashboardRequest = useCallback((message: Record<string, unknown>, prefix: string) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Backend nicht verbunden"));
    }
    const requestId = `${prefix}-${++nextId.current}`;
    return new Promise<ServerMessage>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingDashboardRef.current.delete(requestId);
        reject(new Error("Zeitüberschreitung bei der Dashboard-Anfrage"));
      }, 15_000);
      pendingDashboardRef.current.set(requestId, { resolve, reject, timer });
      socket.send(JSON.stringify({ ...message, protocolVersion: PROTOCOL_VERSION, requestId }));
    });
  }, []);

  const callService = useCallback(async (call: ServiceCall) => {
    await dashboardRequest({ type: "ha.call_service", ...call }, "ha-service");
  }, [dashboardRequest]);

  const requestAreas = useCallback(async (): Promise<Record<string, string>> => {
    const response = await dashboardRequest({ type: "ha.areas.request" }, "ha-areas");
    if (response.type !== "ha.areas") throw new Error("Unerwartete Antwort");
    return response.areas;
  }, [dashboardRequest]);

  const refreshDashboards = useCallback(async () => {
    const response = await dashboardRequest({ type: "dashboard.list.request" }, "dashboard-list");
    if (response.type !== "dashboard.list") throw new Error("Unerwartete Dashboard-Liste");
    setDashboards(response.dashboards);
  }, [dashboardRequest]);

  const requestDashboardConfig = useCallback(async (id: string) => {
    const response = await dashboardRequest({ type: "dashboard.config.request", dashboardId: id }, "dashboard-get");
    if (response.type !== "dashboard.config") throw new Error("Unerwartete Dashboard-Antwort");
    dashboardIdRef.current = id;
    setDashboardId(id);
    setDashboardConfig(response.config);
    setDashboardRevision(response.revision);
    setDashboardConfigLoaded(true);
    setDashboardConfigError(null);
  }, [dashboardRequest]);

  const saveDashboardConfig = useCallback((config: DashboardConfig, expectedRevision: string | null) => {
    return dashboardRequest({
      type: "dashboard.config.save", config, expectedRevision, dashboardId: dashboardIdRef.current,
    }, "dashboard-save").then((response) => {
      if (response.type !== "dashboard.saved") throw new Error("Unerwartete Dashboard-Antwort");
      setDashboardConfig(response.config);
      setDashboardRevision(response.revision);
      return response.config;
    });
  }, [dashboardRequest]);

  const createDashboard = useCallback(async (name: string) => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = `dashboard-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const response = await dashboardRequest({
      type: "dashboard.config.save", dashboardId: id, name, expectedRevision: null,
      config: { version: 2, widgets: [] },
    }, "dashboard-create");
    if (response.type !== "dashboard.saved") throw new Error("Unerwartete Dashboard-Antwort");
    await refreshDashboards();
    await requestDashboardConfig(id);
  }, [dashboardRequest, refreshDashboards, requestDashboardConfig]);

  const renameDashboard = useCallback(async (name: string, config: DashboardConfig, expectedRevision: string | null) => {
    const response = await dashboardRequest({
      type: "dashboard.config.save", dashboardId: dashboardIdRef.current, name, config, expectedRevision,
    }, "dashboard-rename");
    if (response.type !== "dashboard.saved") throw new Error("Unerwartete Dashboard-Antwort");
    setDashboardConfig(response.config);
    setDashboardRevision(response.revision);
    await refreshDashboards();
  }, [dashboardRequest, refreshDashboards]);

  const deleteDashboard = useCallback(async (id: string, revision: string) => {
    const response = await dashboardRequest({
      type: "dashboard.delete", dashboardId: id, expectedRevision: revision,
    }, "dashboard-delete");
    if (response.type !== "dashboard.deleted") throw new Error("Unerwartete Dashboard-Antwort");
    await refreshDashboards();
    await requestDashboardConfig("default");
  }, [dashboardRequest, refreshDashboards, requestDashboardConfig]);

  const requestMetrics = useCallback((query: MetricsQuery) => {
    const socket = socketRef.current;
    const requestId = `chart-${++nextId.current}`;
    let cancel = () => {};
    const promise = new Promise<MetricsResult>((resolve, reject) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        reject(new Error("Backend nicht verbunden"));
        return;
      }
      const finish = (error: string) => {
        const pending = pendingRef.current.get(requestId);
        if (!pending) return;
        window.clearTimeout(pending.timer);
        pendingRef.current.delete(requestId);
        pending.reject(new Error(error));
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({
            type: "metrics.cancel", protocolVersion: PROTOCOL_VERSION,
            requestId: `cancel-${++nextId.current}`, targetRequestId: requestId,
          }));
        }
      };
      const timer = window.setTimeout(() => finish("Zeitüberschreitung bei der Metrikabfrage"), 30_000);
      pendingRef.current.set(requestId, { resolve, reject, timer });
      cancel = () => finish("Abfrage abgebrochen");
      socket.send(JSON.stringify({ type: "metrics.request", protocolVersion: PROTOCOL_VERSION, requestId,
        query }));
    });
    return { promise, cancel };
  }, []);

  const requestRange = useCallback((query: RangeQuery) => {
    const request = requestMetrics({ operation: "range", ...query });
    const promise = request.promise.then((result): SeriesResult => {
      if (result.kind !== "series") throw new Error("Unerwartete Metrikantwort");
      return result;
    });
    return { promise, cancel: request.cancel };
  }, [requestMetrics]);

  useEffect(() => {
    let active = true;
    let retryDelay = 500;
    let retryTimer: number | undefined;
    let socket: WebSocket;
    let lastSequence = -1;
    let awaitingSnapshot = false;
    const rejectPending = () => {
      for (const pending of pendingRef.current.values()) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error("Backend-Verbindung unterbrochen"));
      }
      pendingRef.current.clear();
      for (const pending of pendingDashboardRef.current.values()) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error("Backend-Verbindung unterbrochen"));
      }
      pendingDashboardRef.current.clear();
    };
    const connect = () => {
      if (!active) return;
      const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${scheme}//${window.location.host}/ws`);
      socketRef.current = socket;
      lastSequence = -1;
      awaitingSnapshot = false;
      socket.addEventListener("open", () => {
        if (!active) return;
        setConnection("connected");
        setDashboardConfigLoaded(false);
        retryDelay = 500;
        void Promise.all([requestDashboardConfig(dashboardIdRef.current), refreshDashboards()]).catch((error: unknown) => {
          if (!active) return;
          console.error("Dashboard-Konfiguration konnte nicht geladen werden", error);
          setDashboardConfigError("Dashboard-Konfiguration konnte nicht geladen werden");
        });
      });
      socket.addEventListener("message", (event: MessageEvent<string>) => {
        let raw: unknown;
        try { raw = JSON.parse(event.data); } catch {
          console.error("Backend hat ungültiges JSON gesendet");
          socket.close();
          return;
        }
        const parsed = serverMessageSchema.safeParse(raw);
        if (!parsed.success) {
          console.error("Backend hat eine ungültige Protokollnachricht gesendet");
          socket.close();
          return;
        }
        const message = parsed.data;
        if (message.sequence !== undefined) {
          if (lastSequence >= 0 && message.sequence > lastSequence + 1 && !awaitingSnapshot) {
            awaitingSnapshot = true;
            socket.send(JSON.stringify({ type: "system.snapshot.request", protocolVersion: PROTOCOL_VERSION,
              requestId: `resync-${++nextId.current}`, sinceSequence: lastSequence }));
          }
          lastSequence = Math.max(lastSequence, message.sequence);
        }
        if (message.type === "ha.status") setHaStatus(message.status);
        if (message.type === "metrics.status") setMetricsStatus(message.status);
        if (message.type === "dashboard.config" || message.type === "dashboard.saved" ||
          message.type === "dashboard.list" || message.type === "dashboard.deleted" || message.type === "ha.service_result" || message.type === "ha.areas") {
          const pending = pendingDashboardRef.current.get(message.requestId);
          if (pending) {
            window.clearTimeout(pending.timer);
            pendingDashboardRef.current.delete(message.requestId);
            pending.resolve(message);
          }
        }
        if (message.type === "ha.snapshot") {
          awaitingSnapshot = false;
          setEntities(message.states);
        }
        if (message.type === "ha.state_changed" && !awaitingSnapshot) {
          setEntities((current) => {
            const updated = { ...current };
            if (message.newState) updated[message.entityId] = message.newState;
            else delete updated[message.entityId];
            return updated;
          });
        }
        if (message.type === "system.error" && message.requestId) {
          const dashboardPending = pendingDashboardRef.current.get(message.requestId);
          if (dashboardPending) {
            window.clearTimeout(dashboardPending.timer);
            pendingDashboardRef.current.delete(message.requestId);
            dashboardPending.reject(new Error(message.requestId.startsWith("ha-service-")
              ? "Schaltbefehl fehlgeschlagen. Ist Home Assistant verbunden und erlaubt der Token das Schalten?"
              : message.code === "DASHBOARD_CONFLICT"
              ? "Das Dashboard wurde zwischenzeitlich geändert. Bitte Änderungen sichern und die Seite neu laden."
              : "Die Dashboard-Konfiguration konnte nicht gespeichert werden."));
            if (message.requestId.startsWith("dashboard-get-")) {
              setDashboardConfigError("Dashboard-Konfiguration konnte nicht geladen werden");
            }
          }
        }
        if ((message.type === "metrics.result" || message.type === "system.error") && message.requestId) {
          const pending = pendingRef.current.get(message.requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          pendingRef.current.delete(message.requestId);
          if (message.type === "metrics.result" && message.result.kind !== "cancelled") pending.resolve(message.result);
          else pending.reject(new Error(message.type === "system.error" ? `Metrikabfrage fehlgeschlagen (${message.code})` : "Unerwartete Metrikantwort"));
        }
      });
      socket.addEventListener("close", () => {
        if (!active) return;
        socketRef.current = null;
        rejectPending();
        setConnection("disconnected");
        setHaStatus("disconnected");
        setMetricsStatus("error");
        setEntities({});
        setDashboardConfigLoaded(false);
        retryTimer = window.setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 15_000);
      });
      socket.addEventListener("error", () => socket.close());
    };
    connect();
    return () => {
      active = false;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      socketRef.current = null;
      socket.close();
      rejectPending();
    };
  }, [requestDashboardConfig, refreshDashboards]);
  return {
    callService,
    connection,
    haStatus,
    metricsStatus,
    entities,
    dashboardConfig,
    dashboards,
    dashboardId,
    dashboardRevision,
    dashboardConfigLoaded,
    dashboardConfigError,
    saveDashboardConfig,
    requestDashboardConfig,
    createDashboard,
    renameDashboard,
    deleteDashboard,
    requestRange,
    requestMetrics,
    requestAreas,
  };
}
