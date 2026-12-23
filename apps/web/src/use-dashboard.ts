import { useCallback, useEffect, useRef, useState } from "react";
import {
  PROTOCOL_VERSION, serverMessageSchema, type MetricsResult, type ServerMessage,
} from "../../../shared/protocol.js";
import type { DashboardConfig } from "../../../shared/dashboard.js";

export type Entity = NonNullable<Extract<ServerMessage, { type: "ha.state_changed" }>["newState"]>;
type HaStatus = Extract<ServerMessage, { type: "ha.status" }>["status"];
export type MetricsStatus = Extract<ServerMessage, { type: "metrics.status" }>["status"];
type Connection = "connecting" | "connected" | "disconnected";
type SeriesResult = Extract<MetricsResult, { kind: "series" }>;
type RangeQuery = { expression: string; startMs: number; endMs: number; stepSeconds: number };
type Pending = { resolve: (value: SeriesResult) => void; reject: (error: Error) => void; timer: number };
type PendingDashboard = {
  resolve: (value: DashboardConfig | null) => void;
  reject: (error: Error) => void;
  timer: number;
};

export function useDashboard() {
  const [connection, setConnection] = useState<Connection>("connecting");
  const [haStatus, setHaStatus] = useState<HaStatus>("disabled");
  const [metricsStatus, setMetricsStatus] = useState<MetricsStatus>("disabled");
  const [entities, setEntities] = useState<Record<string, Entity>>({});
  const [dashboardConfig, setDashboardConfig] = useState<DashboardConfig | null>(null);
  const [dashboardRevision, setDashboardRevision] = useState<string | null>(null);
  const [dashboardConfigLoaded, setDashboardConfigLoaded] = useState(false);
  const [dashboardConfigError, setDashboardConfigError] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const pendingRef = useRef(new Map<string, Pending>());
  const pendingDashboardRef = useRef(new Map<string, PendingDashboard>());
  const nextId = useRef(0);

  const requestDashboardConfig = useCallback(() => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Backend nicht verbunden"));
    }
    const requestId = `dashboard-get-${++nextId.current}`;
    return new Promise<DashboardConfig | null>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingDashboardRef.current.delete(requestId);
        reject(new Error("Zeitüberschreitung beim Laden des Dashboards"));
      }, 15_000);
      pendingDashboardRef.current.set(requestId, { resolve, reject, timer });
      socket.send(JSON.stringify({
        type: "dashboard.config.request",
        protocolVersion: PROTOCOL_VERSION,
        requestId,
      }));
    });
  }, []);

  const saveDashboardConfig = useCallback((config: DashboardConfig, expectedRevision: string | null) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Backend nicht verbunden"));
    }
    const requestId = `dashboard-save-${++nextId.current}`;
    return new Promise<DashboardConfig>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingDashboardRef.current.delete(requestId);
        reject(new Error("Zeitüberschreitung beim Speichern des Dashboards"));
      }, 15_000);
      pendingDashboardRef.current.set(requestId, {
        resolve: (value) => {
          if (value) resolve(value);
          else reject(new Error("Backend returned no saved dashboard"));
        },
        reject,
        timer,
      });
      socket.send(JSON.stringify({
        type: "dashboard.config.save",
        protocolVersion: PROTOCOL_VERSION,
        requestId,
        config,
        expectedRevision,
      }));
    });
  }, []);

  const requestRange = useCallback((query: RangeQuery) => {
    const socket = socketRef.current;
    const requestId = `chart-${++nextId.current}`;
    let cancel = () => {};
    const promise = new Promise<SeriesResult>((resolve, reject) => {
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
        query: { operation: "range", ...query } }));
    });
    return { promise, cancel };
  }, []);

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
        void requestDashboardConfig().catch((error: unknown) => {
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
        if (message.type === "dashboard.config" || message.type === "dashboard.saved") {
          setDashboardConfig(message.config);
          setDashboardRevision(message.revision);
          setDashboardConfigLoaded(true);
          setDashboardConfigError(null);
          const pending = pendingDashboardRef.current.get(message.requestId);
          if (pending) {
            window.clearTimeout(pending.timer);
            pendingDashboardRef.current.delete(message.requestId);
            pending.resolve(message.config);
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
            dashboardPending.reject(new Error(message.code === "DASHBOARD_CONFLICT"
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
          if (message.type === "metrics.result" && message.result.kind === "series") pending.resolve(message.result);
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
  }, [requestDashboardConfig]);
  return {
    connection,
    haStatus,
    metricsStatus,
    entities,
    dashboardConfig,
    dashboardRevision,
    dashboardConfigLoaded,
    dashboardConfigError,
    saveDashboardConfig,
    requestRange,
  };
}
