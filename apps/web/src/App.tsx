import { useEffect, useState } from "react";
import {
  PROTOCOL_VERSION,
  serverMessageSchema,
  type ServerMessage,
} from "../../../shared/protocol.js";

type ConnectionState = "connecting" | "connected" | "disconnected";
type HomeAssistantStatus =
  | "disabled"
  | "connecting"
  | "authenticating"
  | "snapshotting"
  | "connected"
  | "connection_error"
  | "auth_error"
  | "timeout"
  | "disconnected";

export function App() {
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [homeAssistantStatus, setHomeAssistantStatus] = useState<HomeAssistantStatus>("disabled");
  const [homeAssistantEntityCount, setHomeAssistantEntityCount] = useState(0);

  useEffect(() => {
    let active = true;
    let retryDelay = 500;
    let retryTimer: number | undefined;
    let socket: WebSocket | undefined;
    let lastSequence = -1;

    const connect = () => {
      if (!active) return;
      const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(`${scheme}//${window.location.host}/ws`);

      socket.addEventListener("open", () => {
        if (active) setConnection("connected");
        retryDelay = 500;
      });
      socket.addEventListener("message", (event: MessageEvent<string>) => {
        let rawMessage: unknown;
        try {
          rawMessage = JSON.parse(event.data);
        } catch (error) {
          console.error("Backend sent an invalid websocket message", error);
          socket?.close();
          return;
        }
        const parsed = serverMessageSchema.safeParse(rawMessage);
        if (!parsed.success) {
          console.error("Backend sent an invalid websocket message", parsed.error);
          socket?.close();
          return;
        }

        const message: ServerMessage = parsed.data;
        if (message.protocolVersion !== PROTOCOL_VERSION) {
          console.error("Unsupported backend websocket protocol version");
          socket?.close();
          return;
        }

        if (message.type === "ha.status") setHomeAssistantStatus(message.status);
        if (message.type === "ha.snapshot") {
          setHomeAssistantEntityCount(Object.keys(message.states).length);
        }
        if (message.type === "ha.state_changed") {
          setHomeAssistantEntityCount((count) => {
            if (message.newState && !message.oldState) return count + 1;
            if (!message.newState && message.oldState) return Math.max(0, count - 1);
            return count;
          });
        }

        if ("sequence" in message && message.sequence !== undefined) {
          if (lastSequence >= 0 && message.sequence > lastSequence + 1) {
            const requestId = `resync-${Date.now()}`;
            socket?.send(JSON.stringify({
              type: "system.snapshot.request",
              protocolVersion: PROTOCOL_VERSION,
              requestId,
              sinceSequence: lastSequence,
            }));
          }
          lastSequence = Math.max(lastSequence, message.sequence);
        }

        if (message.type === "system.hello") lastSequence = message.sequence;
      });
      socket.addEventListener("close", scheduleReconnect);
      socket.addEventListener("error", () => socket?.close());
    };

    const scheduleReconnect = () => {
      if (!active) return;
      setConnection("disconnected");
      retryTimer = window.setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15_000);
    };

    connect();
    return () => {
      active = false;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  return (
    <main className="app-shell">
      <header className="top-bar">
        <div className="brand">ha-dash</div>
        <nav aria-label="Dashboards">
          <button className="dashboard-tab" type="button" aria-current="page">
            Übersicht
          </button>
        </nav>
        <div className={`connection connection--${connection}`} role="status">
          <span className="connection__dot" />
          Backend {connection === "connected" ? "verbunden" : connection === "connecting" ? "verbindet" : "getrennt"}
        </div>
        {homeAssistantStatus !== "disabled" && (
          <div className="connection" role="status">
            HA {homeAssistantStatus === "connected"
              ? `${homeAssistantEntityCount} Zustände`
              : homeAssistantStatus === "auth_error"
                ? "Token ungültig"
                : homeAssistantStatus === "timeout"
                  ? "Verbindungszeitüberschreitung"
                  : "verbindet"}
          </div>
        )}
      </header>
      <section className="dashboard" aria-labelledby="dashboard-title">
        <p className="eyebrow">Lokales Smart-Home-Dashboard</p>
        <h1 id="dashboard-title">Dein Zuhause auf einen Blick</h1>
        <p className="intro">
          Das Projektgerüst ist bereit. Home-Assistant-Datenquellen und konfigurierbare Widgets folgen in
          späteren Entwicklungsschritten.
        </p>
        <div className="empty-panel">
          <span className="empty-panel__icon" aria-hidden="true">⌂</span>
          <p>Dieses Dashboard ist noch leer.</p>
          <span>Widgets und Bearbeitungsmodus sind für einen späteren Schritt vorgesehen.</span>
        </div>
      </section>
    </main>
  );
}
