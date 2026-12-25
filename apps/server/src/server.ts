import { createReadStream, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { extname, relative, resolve, sep } from "node:path";
import type Database from "better-sqlite3";
import { WebSocket, WebSocketServer } from "ws";
import type { ServerConfig } from "./config.js";
import { dashboardConfigSchema } from "../../../shared/dashboard.js";
import {
  clientMessageSchema,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "../../../shared/protocol.js";
import type { HomeAssistantWebSocketClient, HomeAssistantStatus } from "./home-assistant/client.js";
import type { HomeAssistantStateStore, StateStoreEvent } from "./home-assistant/state-store.js";
import { MetricsError, type VictoriaMetricsClient } from "./metrics.js";
import type { UpdateService } from "./updates.js";
import { ConnectionSettingsError, connectionUpdateSchema, type ConnectionSettings } from "./connection-settings.js";

export interface RunningServer {
  httpServer: Server;
  close(): Promise<void>;
}

export interface ApplicationOptions {
  homeAssistantClient?: HomeAssistantWebSocketClient;
  homeAssistantStore?: HomeAssistantStateStore;
  metricsClient?: VictoriaMetricsClient;
  connectionSettings?: ConnectionSettings;
  updates?: UpdateService;
}

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

function dashboardRevision(layout: string, name: string): string {
  return createHash("sha256").update(JSON.stringify([name, layout])).digest("hex");
}

function serveFrontend(webDirectory: string, requestPath: string, response: import("node:http").ServerResponse): void {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(new URL(requestPath, "http://localhost").pathname);
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }

  const root = resolve(webDirectory);
  const requestedFile = resolve(root, `.${decodedPath}`);
  const relativePath = relative(root, requestedFile);
  const isWithinRoot = relativePath === "" || (!relativePath.startsWith(`..${sep}`) && relativePath !== "..");
  if (!isWithinRoot) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  let filePath = requestedFile;
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    const acceptsHtml = requestPath === "/" || extname(decodedPath) === "" ;
    if (!acceptsHtml || !existsSync(resolve(root, "index.html"))) {
      response.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    filePath = resolve(root, "index.html");
  }

  response.writeHead(200, {
    "content-type": MIME_TYPES[extname(filePath)] ?? "application/octet-stream",
    "cache-control": filePath.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
}

const MAX_SETTINGS_BODY_BYTES = 16 * 1024;

function sendJson(response: import("node:http").ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function readJsonBody(request: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_SETTINGS_BODY_BYTES) {
        reject(new ConnectionSettingsError("Anfrage zu groß"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try { resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new ConnectionSettingsError("Ungültiges JSON")); }
    });
    request.on("error", reject);
  });
}

function isSameOrigin(request: import("node:http").IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === request.headers.host; } catch { return false; }
}

export function createApplication(
  database: Database.Database,
  webDirectory: string,
  options: ApplicationOptions = {},
): RunningServer {
  const httpServer = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/api/health") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ status: "ok", database: "ready" }));
      return;
    }

    if (request.url === "/api/update" && options.updates) {
      if (request.method === "GET") {
        sendJson(response, 200, options.updates.describe());
        return;
      }
      if (request.method === "POST") {
        if (!isSameOrigin(request) || request.headers["x-requested-with"] !== "ha-dash") {
          sendJson(response, 403, { error: "Anfrage nicht zulässig" });
          return;
        }
        try {
          options.updates.requestCheck();
          sendJson(response, 202, options.updates.describe());
        } catch {
          sendJson(response, 400, { error: "Updates sind auf dieser Installation nicht verfügbar" });
        }
        return;
      }
    }

    if (request.url === "/api/connections" && options.connectionSettings) {
      const settings = options.connectionSettings;
      if (request.method === "GET") {
        sendJson(response, 200, settings.describe());
        return;
      }
      if (request.method === "PUT") {
        if (!isSameOrigin(request) || !request.headers["content-type"]?.startsWith("application/json")) {
          sendJson(response, 403, { error: "Anfrage nicht zulässig" });
          return;
        }
        void readJsonBody(request).then((body) => {
          const update = connectionUpdateSchema.safeParse(body);
          if (!update.success) throw new ConnectionSettingsError("Ungültige Eingaben");
          settings.update(update.data);
          if (update.data.homeAssistant !== undefined) options.homeAssistantClient?.reconfigure(settings.homeAssistantConfig());
          if (update.data.victoriaMetrics !== undefined) options.metricsClient?.reconfigure(settings.victoriaMetricsConfig());
          sendJson(response, 200, settings.describe());
        }).catch((error: unknown) => {
          if (error instanceof ConnectionSettingsError) sendJson(response, 400, { error: error.message });
          else {
            console.error("Failed to save connection settings");
            sendJson(response, 500, { error: "Einstellungen konnten nicht gespeichert werden" });
          }
        });
        return;
      }
    }

    if (
      request.method === "GET" &&
      request.url &&
      request.url !== "/api" &&
      !request.url.startsWith("/api/")
    ) {
      serveFrontend(webDirectory, request.url, response);
      return;
    }

    response.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: "Not found" }));
  });

  const webSocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
  });
  const sequences = new WeakMap<WebSocket, number>();
  let closed = false;
  let unsubscribeHomeAssistantStatus: (() => void) | undefined;
  let unsubscribeHomeAssistantStore: (() => void) | undefined;
  let unsubscribeMetricsStatus: (() => void) | undefined;
  const pendingMetrics = new Set<Promise<void>>();

  const sendServerMessage = (
    webSocket: WebSocket,
    message: ServerMessage,
  ): void => {
    if (webSocket.readyState === WebSocket.OPEN) {
      const sequence = sequences.get(webSocket) ?? 0;
      sequences.set(webSocket, sequence + 1);
      webSocket.send(JSON.stringify({ ...message, sequence }));
    }
  };

  const broadcastServerMessage = (message: (sequence: number) => ServerMessage): void => {
    if (closed) return;
    for (const client of webSocketServer.clients) {
      sendServerMessage(client, message(0));
    }
  };

  const sendHomeAssistantSnapshot = (
    webSocket: WebSocket,
    requestId?: string,
  ): void => {
    if (!options.homeAssistantStore) {
      sendServerMessage(webSocket, {
        type: "system.snapshot",
        protocolVersion: PROTOCOL_VERSION,
        requestId: requestId ?? "initial",
        snapshotId: "initial",
        cursor: "0",
        sequence: 0,
        data: {},
      });
      return;
    }
    const snapshot = options.homeAssistantStore.getSnapshot();
    sendServerMessage(webSocket, {
      type: "ha.snapshot",
      protocolVersion: PROTOCOL_VERSION,
      ...(requestId ? { requestId } : {}),
      snapshotId: snapshot.snapshotId,
      cursor: snapshot.cursor,
      sequence: 0,
      states: snapshot.states,
    });
  };

  if (options.homeAssistantStore) {
    unsubscribeHomeAssistantStore = options.homeAssistantStore.subscribe((event: StateStoreEvent) => {
      if (event.type === "snapshot") {
        broadcastServerMessage((sequence) => ({
          type: "ha.snapshot",
          protocolVersion: PROTOCOL_VERSION,
          snapshotId: event.snapshotId,
          cursor: event.cursor,
          sequence,
          states: event.states,
        }));
        return;
      }
      broadcastServerMessage((sequence) => ({
        type: "ha.state_changed",
        protocolVersion: PROTOCOL_VERSION,
        sequence,
        entityId: event.entityId,
        oldState: event.oldState,
        newState: event.newState,
      }));
    });
  }

  if (options.homeAssistantClient) {
    unsubscribeHomeAssistantStatus = options.homeAssistantClient.subscribeStatus((status: HomeAssistantStatus) => {
      const detail = status.detail;
      broadcastServerMessage((sequence) => ({
        type: "ha.status",
        protocolVersion: PROTOCOL_VERSION,
        status: status.status,
        sequence,
        ...(detail ? { detail } : {}),
      }));
    });
  }

  if (options.metricsClient) {
    unsubscribeMetricsStatus = options.metricsClient.subscribeStatus((status) => {
      broadcastServerMessage((sequence) => ({
        type: "metrics.status", protocolVersion: PROTOCOL_VERSION, status, sequence,
      }));
    });
  }

  httpServer.on("upgrade", (request, socket, head) => {
    if (request.url !== "/ws") {
      socket.destroy();
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket, request);
    });
  });

  webSocketServer.on("connection", (webSocket) => {
    const activeMetrics = new Map<string, AbortController>();
    webSocket.on("close", () => {
      for (const controller of activeMetrics.values()) controller.abort();
    });
    const hello: ServerMessage = {
      type: "system.hello",
      protocolVersion: PROTOCOL_VERSION,
      sequence: 0,
    };
    sendServerMessage(webSocket, hello);
    if (options.homeAssistantClient) {
      const status = options.homeAssistantClient.getStatus();
      sendServerMessage(webSocket, {
        type: "ha.status",
        protocolVersion: PROTOCOL_VERSION,
        status: status.status,
        sequence: 0,
        ...(status.detail ? { detail: status.detail } : {}),
      });
    }
    sendHomeAssistantSnapshot(webSocket);
    if (options.metricsClient) {
      sendServerMessage(webSocket, {
        type: "metrics.status", protocolVersion: PROTOCOL_VERSION,
        status: options.metricsClient.getStatus(), sequence: 0,
      });
    }

    webSocket.on("message", (payload) => {
      if (Buffer.byteLength(payload.toString()) > MAX_MESSAGE_BYTES) {
        sendServerMessage(webSocket, {
          type: "system.error",
          protocolVersion: PROTOCOL_VERSION,
          code: "PAYLOAD_TOO_LARGE",
          message: "Message exceeds the maximum payload size",
          retryable: false,
          sequence: 0,
        });
        webSocket.close(1009, "Message too large");
        return;
      }

      let rawMessage: unknown;
      try {
        rawMessage = JSON.parse(payload.toString());
      } catch {
        sendServerMessage(webSocket, {
          type: "system.error",
          protocolVersion: PROTOCOL_VERSION,
          code: "INVALID_MESSAGE",
          message: "Invalid JSON",
          retryable: false,
          sequence: 0,
        });
        return;
      }

      const rawObject =
        typeof rawMessage === "object" && rawMessage !== null
          ? rawMessage as Record<string, unknown>
          : undefined;
      const requestId =
        typeof rawObject?.requestId === "string" ? rawObject.requestId : undefined;

      if (
        rawObject &&
        "protocolVersion" in rawObject &&
        rawObject.protocolVersion !== PROTOCOL_VERSION
      ) {
        sendServerMessage(webSocket, {
          type: "system.error",
          protocolVersion: PROTOCOL_VERSION,
          ...(requestId ? { requestId } : {}),
          code: "UNKNOWN_PROTOCOL_VERSION",
          message: `Unsupported protocol version`,
          retryable: false,
          sequence: 0,
        });
        return;
      }

      const parsed = clientMessageSchema.safeParse(rawMessage);
      if (!parsed.success) {
        const unknownType =
          rawObject &&
          "type" in rawObject &&
          typeof rawObject.type === "string" &&
          ![
            "system.ping",
            "system.snapshot.request",
            "dashboard.config.request",
            "dashboard.config.save",
            "dashboard.list.request",
            "dashboard.delete",
            "metrics.request",
            "metrics.cancel",
            "ha.call_service",
            "ha.areas.request",
          ].includes(rawObject.type);

        sendServerMessage(webSocket, {
          type: "system.error",
          protocolVersion: PROTOCOL_VERSION,
          ...(requestId ? { requestId } : {}),
          code: unknownType ? "UNKNOWN_MESSAGE_TYPE" : "INVALID_MESSAGE",
          message: unknownType ? "Unknown message type" : "Invalid message",
          retryable: false,
          sequence: 0,
        });
        return;
      }

      if (parsed.data.type === "system.ping") {
        sendServerMessage(webSocket, {
          type: "system.pong",
          protocolVersion: PROTOCOL_VERSION,
          requestId: parsed.data.requestId,
          sequence: 0,
        });
        return;
      }

      if (parsed.data.type === "dashboard.list.request") {
        try {
          const rows = database.prepare(
            "SELECT id, name FROM dashboards ORDER BY CASE WHEN id = 'default' THEN 0 ELSE 1 END, created_at, id LIMIT 20",
          ).all() as { id: string; name: string }[];
          if (!rows.some((row) => row.id === "default")) {
            if (rows.length >= 20) rows.pop();
            rows.unshift({ id: "default", name: "Übersicht" });
          }
          sendServerMessage(webSocket, {
            type: "dashboard.list", protocolVersion: PROTOCOL_VERSION,
            requestId: parsed.data.requestId, dashboards: rows, sequence: 0,
          });
        } catch {
          console.error("Failed to load dashboard list");
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId: parsed.data.requestId,
            code: "INTERNAL_ERROR", message: "Dashboard list unavailable", retryable: false, sequence: 0,
          });
        }
        return;
      }

      if (parsed.data.type === "dashboard.config.request") {
        try {
          const dashboardId = parsed.data.dashboardId ?? "default";
          const row = database.prepare(
            "SELECT name, layout_json, updated_at FROM dashboards WHERE id = ?",
          ).get(dashboardId) as { name: string; layout_json: string; updated_at: string } | undefined;
          if (!row && dashboardId !== "default") {
            sendServerMessage(webSocket, {
              type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId: parsed.data.requestId,
              code: "INVALID_MESSAGE", message: "Dashboard not found", retryable: false, sequence: 0,
            });
            return;
          }
          const config = row
            ? dashboardConfigSchema.parse(JSON.parse(row.layout_json))
            : null;
          sendServerMessage(webSocket, {
            type: "dashboard.config",
            protocolVersion: PROTOCOL_VERSION,
            requestId: parsed.data.requestId,
            dashboardId,
            name: row?.name ?? "Übersicht",
            config,
            revision: row ? dashboardRevision(row.layout_json, row.name) : null,
            updatedAt: row?.updated_at ?? null,
            sequence: 0,
          });
        } catch {
          console.error("Failed to load the persisted dashboard configuration");
          sendServerMessage(webSocket, {
            type: "system.error",
            protocolVersion: PROTOCOL_VERSION,
            requestId: parsed.data.requestId,
            code: "INTERNAL_ERROR",
            message: "Dashboard configuration is unavailable",
            retryable: false,
            sequence: 0,
          });
        }
        return;
      }

      if (parsed.data.type === "dashboard.config.save") {
        try {
          const config = dashboardConfigSchema.parse(parsed.data.config);
          const expectedRevision = parsed.data.expectedRevision;
          const dashboardId = parsed.data.dashboardId ?? "default";
          const name = parsed.data.name;
          const saveDashboard = database.transaction((layoutJson: string) => {
            const current = database.prepare(
              "SELECT layout_json, name FROM dashboards WHERE id = ?",
            ).get(dashboardId) as { layout_json: string; name: string } | undefined;
            const revision = current ? dashboardRevision(current.layout_json, current.name) : null;
            if (revision !== expectedRevision) return null;
            if (!current && dashboardId !== "default") {
              const count = database.prepare("SELECT COUNT(*) AS count FROM dashboards WHERE id != 'default'").get() as { count: number };
              if (count.count >= 19) return null;
            }
            const savedName = name ?? current?.name ?? "Übersicht";
            database.prepare(`INSERT INTO dashboards (id, name, layout_json)
              VALUES (?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                layout_json = excluded.layout_json,
                name = excluded.name,
                updated_at = CURRENT_TIMESTAMP`).run(dashboardId, savedName, layoutJson);
            return savedName;
          });
          const layoutJson = JSON.stringify(config);
          const savedName = saveDashboard(layoutJson);
          if (!savedName) {
            sendServerMessage(webSocket, {
              type: "system.error", protocolVersion: PROTOCOL_VERSION,
              requestId: parsed.data.requestId, code: "DASHBOARD_CONFLICT",
              message: "Dashboard configuration changed", retryable: false, sequence: 0,
            });
            return;
          }
          const row = database.prepare(
            "SELECT updated_at FROM dashboards WHERE id = ?",
          ).get(dashboardId) as { updated_at: string } | undefined;
          if (!row) throw new Error("Persisted dashboard row was not found");
          sendServerMessage(webSocket, {
            type: "dashboard.saved",
            protocolVersion: PROTOCOL_VERSION,
            requestId: parsed.data.requestId,
            dashboardId,
            name: savedName,
            config,
            revision: dashboardRevision(layoutJson, savedName),
            updatedAt: row.updated_at,
            sequence: 0,
          });
        } catch {
          console.error("Failed to persist the dashboard configuration");
          sendServerMessage(webSocket, {
            type: "system.error",
            protocolVersion: PROTOCOL_VERSION,
            requestId: parsed.data.requestId,
            code: "INTERNAL_ERROR",
            message: "Dashboard configuration could not be saved",
            retryable: false,
            sequence: 0,
          });
        }
        return;
      }

      if (parsed.data.type === "dashboard.delete") {
        const { dashboardId, expectedRevision, requestId } = parsed.data;
        try {
          const remove = database.transaction(() => {
            const row = database.prepare("SELECT name, layout_json FROM dashboards WHERE id = ?")
              .get(dashboardId) as { name: string; layout_json: string } | undefined;
            if (!row || dashboardRevision(row.layout_json, row.name) !== expectedRevision) return false;
            database.prepare("DELETE FROM dashboards WHERE id = ?").run(dashboardId);
            return true;
          });
          if (!remove()) {
            sendServerMessage(webSocket, {
              type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
              code: "DASHBOARD_CONFLICT", message: "Dashboard configuration changed", retryable: false, sequence: 0,
            });
          } else {
            sendServerMessage(webSocket, {
              type: "dashboard.deleted", protocolVersion: PROTOCOL_VERSION, requestId, dashboardId, sequence: 0,
            });
          }
        } catch {
          console.error("Failed to delete dashboard");
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: "INTERNAL_ERROR", message: "Dashboard could not be deleted", retryable: false, sequence: 0,
          });
        }
        return;
      }

      if (parsed.data.type === "metrics.cancel") {
        if (parsed.data.requestId === parsed.data.targetRequestId || activeMetrics.has(parsed.data.requestId)) {
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId: parsed.data.requestId,
            code: "INVALID_MESSAGE", message: "Request ID already in use", retryable: false, sequence: 0,
          });
          return;
        }
        const controller = activeMetrics.get(parsed.data.targetRequestId);
        if (!controller) {
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId: parsed.data.requestId,
            code: "INVALID_MESSAGE", message: "Metrics request not found", retryable: false, sequence: 0,
          });
          return;
        }
        controller.abort();
        sendServerMessage(webSocket, {
          type: "metrics.result", protocolVersion: PROTOCOL_VERSION, requestId: parsed.data.requestId,
          sequence: 0, result: { kind: "cancelled" },
        });
        return;
      }

      if (parsed.data.type === "metrics.request") {
        const { requestId, query } = parsed.data;
        if (activeMetrics.has(requestId)) {
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: "INVALID_MESSAGE", message: "Request ID already in use", retryable: false, sequence: 0,
          });
          return;
        }
        if (!options.metricsClient) {
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: "VM_DISABLED", message: "Metrics integration is disabled", retryable: false, sequence: 0,
          });
          return;
        }
        const controller = new AbortController();
        activeMetrics.set(requestId, controller);
        const task = options.metricsClient.execute(query, controller.signal).then((result) => {
          sendServerMessage(webSocket, {
            type: "metrics.result", protocolVersion: PROTOCOL_VERSION, requestId, sequence: 0, result,
          });
        }).catch((error: unknown) => {
          if (error instanceof MetricsError) {
            if (error.code !== "VM_CANCELLED") console.warn(`Metrics request failed: ${error.code}`);
          } else {
            console.error("Metrics request failed internally");
          }
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: error instanceof MetricsError ? error.code : "INTERNAL_ERROR",
            message: error instanceof MetricsError ? error.message : "Metrics request failed",
            retryable: error instanceof MetricsError && error.retryable, sequence: 0,
          });
        }).finally(() => activeMetrics.delete(requestId));
        pendingMetrics.add(task);
        void task.finally(() => pendingMetrics.delete(task));
        return;
      }

      if (parsed.data.type === "ha.areas.request") {
        const { requestId } = parsed.data;
        const client = options.homeAssistantClient;
        void (client ? client.getEntityAreas() : Promise.resolve({})).then((areas) => {
          sendServerMessage(webSocket, { type: "ha.areas", protocolVersion: PROTOCOL_VERSION, requestId, sequence: 0, areas });
        });
        return;
      }

      if (parsed.data.type === "ha.call_service") {
        const { requestId, entityId, service, option, value } = parsed.data;
        const client = options.homeAssistantClient;
        if (!client || client.getStatus().status !== "connected") {
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: client ? "HA_UNAVAILABLE" : "HA_NOT_CONFIGURED",
            message: "Home Assistant is not connected", retryable: Boolean(client), sequence: 0,
          });
          return;
        }
        const domain = entityId.split(".")[0] as string;
        const entity = options.homeAssistantStore?.getStates()[entityId];
        const climate = service === "set_hvac_mode" || service === "set_temperature";
        const entityOptions = entity?.attributes[service === "set_hvac_mode" ? "hvac_modes" : "options"];
        const min = Number(entity?.attributes[climate ? "min_temp" : "min"]);
        const max = Number(entity?.attributes[climate ? "max_temp" : "max"]);
        const invalidValue = (option !== undefined && !(Array.isArray(entityOptions) && entityOptions.includes(option))) ||
          (value !== undefined && ((Number.isFinite(min) && value < min) || (Number.isFinite(max) && value > max)));
        if (!entity || invalidValue) {
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: "INVALID_MESSAGE", message: "Invalid service call", retryable: false, sequence: 0,
          });
          return;
        }
        const data: Record<string, unknown> = { entity_id: entityId };
        if (option !== undefined) data[service === "set_hvac_mode" ? "hvac_mode" : "option"] = option;
        if (value !== undefined) data[service === "set_temperature" ? "temperature" : "value"] = value;
        void client.callService(domain, service, data).then(() => {
          sendServerMessage(webSocket, { type: "ha.service_result", protocolVersion: PROTOCOL_VERSION, requestId, sequence: 0 });
        }).catch(() => {
          console.warn("Home Assistant service call failed");
          sendServerMessage(webSocket, {
            type: "system.error", protocolVersion: PROTOCOL_VERSION, requestId,
            code: "HA_SERVICE_FAILED", message: "Home Assistant service call failed", retryable: true, sequence: 0,
          });
        });
        return;
      }

      if (parsed.data.type === "system.snapshot.request") {
        if (options.homeAssistantStore) {
          sendHomeAssistantSnapshot(webSocket, parsed.data.requestId);
          return;
        }
        sendServerMessage(webSocket, {
          type: "system.snapshot",
          protocolVersion: PROTOCOL_VERSION,
          requestId: parsed.data.requestId,
          snapshotId: "initial",
          cursor: "0",
          sequence: 0,
          data: {},
        });
      }
    });
  });

  return {
    httpServer,
    close: async () => {
      if (closed) return;
      closed = true;
      unsubscribeHomeAssistantStatus?.();
      unsubscribeHomeAssistantStore?.();
      unsubscribeMetricsStatus?.();
      options.homeAssistantClient?.close();
      options.metricsClient?.close();
      for (const client of webSocketServer.clients) client.terminate();
      await Promise.allSettled(pendingMetrics);
      await new Promise<void>((resolve, reject) => {
        webSocketServer.close((error) => (error ? reject(error) : resolve()));
      });
      await new Promise<void>((resolve, reject) => {
        if (!httpServer.listening) {
          resolve();
          return;
        }
        httpServer.close((error) => (error ? reject(error) : resolve()));
      });
      database.close();
    },
  };
}

export function listen<T extends Pick<ServerConfig, "port" | "host">>(server: Server, config: T): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}
