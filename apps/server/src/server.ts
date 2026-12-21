import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, relative, resolve, sep } from "node:path";
import type Database from "better-sqlite3";
import { WebSocket, WebSocketServer } from "ws";
import type { ServerConfig } from "./config.js";
import {
  clientMessageSchema,
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  type ServerMessage,
} from "../../../shared/protocol.js";
import type { HomeAssistantWebSocketClient, HomeAssistantStatus } from "./home-assistant/client.js";
import type { HomeAssistantStateStore, StateStoreEvent } from "./home-assistant/state-store.js";

export interface RunningServer {
  httpServer: Server;
  close(): Promise<void>;
}

export interface ApplicationOptions {
  homeAssistantClient?: HomeAssistantWebSocketClient;
  homeAssistantStore?: HomeAssistantStateStore;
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
  let nextSequence = 1;
  let closed = false;
  let unsubscribeHomeAssistantStatus: (() => void) | undefined;
  let unsubscribeHomeAssistantStore: (() => void) | undefined;

  const sendServerMessage = (
    webSocket: WebSocket,
    message: ServerMessage,
  ): void => {
    if (webSocket.readyState === WebSocket.OPEN) {
      webSocket.send(JSON.stringify(message));
    }
  };

  const broadcastServerMessage = (message: (sequence: number) => ServerMessage): void => {
    if (closed) return;
    const sequence = nextSequence++;
    for (const client of webSocketServer.clients) {
      sendServerMessage(client, message(sequence));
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
        sequence: nextSequence++,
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
      sequence: nextSequence++,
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
        sequence: nextSequence++,
        ...(status.detail ? { detail: status.detail } : {}),
      });
    }
    sendHomeAssistantSnapshot(webSocket);

    webSocket.on("message", (payload) => {
      if (Buffer.byteLength(payload.toString()) > MAX_MESSAGE_BYTES) {
        sendServerMessage(webSocket, {
          type: "system.error",
          protocolVersion: PROTOCOL_VERSION,
          code: "PAYLOAD_TOO_LARGE",
          message: "Message exceeds the maximum payload size",
          retryable: false,
          sequence: nextSequence++,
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
          sequence: nextSequence++,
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
          sequence: nextSequence++,
        });
        return;
      }

      const parsed = clientMessageSchema.safeParse(rawMessage);
      if (!parsed.success) {
        const unknownType =
          rawObject &&
          "type" in rawObject &&
          typeof rawObject.type === "string" &&
          !["system.ping", "system.snapshot.request"].includes(rawObject.type);

        sendServerMessage(webSocket, {
          type: "system.error",
          protocolVersion: PROTOCOL_VERSION,
          ...(requestId ? { requestId } : {}),
          code: unknownType ? "UNKNOWN_MESSAGE_TYPE" : "INVALID_MESSAGE",
          message: unknownType ? "Unknown message type" : "Invalid message",
          retryable: false,
          sequence: nextSequence++,
        });
        return;
      }

      if (parsed.data.type === "system.ping") {
        sendServerMessage(webSocket, {
          type: "system.pong",
          protocolVersion: PROTOCOL_VERSION,
          requestId: parsed.data.requestId,
          sequence: nextSequence++,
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
          sequence: nextSequence++,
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
      options.homeAssistantClient?.close();
      for (const client of webSocketServer.clients) client.terminate();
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

export function listen(server: Server, config: ServerConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}
