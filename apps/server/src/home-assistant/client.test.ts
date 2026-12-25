import assert from "node:assert/strict";
import test from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { HomeAssistantWebSocketClient, normalizeHomeAssistantState } from "./client.js";
import { HomeAssistantStateStore } from "./state-store.js";
import type { HomeAssistantServerConfig } from "../config.js";

function waitFor<T>(check: () => T | undefined, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const value = check();
      if (value !== undefined) {
        clearInterval(timer);
        resolve(value);
      } else if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for mock Home Assistant"));
      }
    }, 10);
  });
}

function config(url: string, token: string, overrides: Partial<HomeAssistantServerConfig> = {}): HomeAssistantServerConfig {
  return {
    url,
    token,
    tokenFile: "/tmp/ha-dash-unused-token",
    connectionTimeoutMs: 1000,
    reconnectBaseMs: 20,
    reconnectMaxMs: 200,
    reconnectJitterMs: 10,
    reconnectMaxAttempts: 5,
    ...overrides,
  };
}

test("authenticates, receives a snapshot and processes state changes", async () => {
  const store = new HomeAssistantStateStore();
  const server = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  server.on("connection", (socket) => {
    socket.send(JSON.stringify({ type: "auth_required", ha_version: "2026.1" }));
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "auth") {
        socket.send(JSON.stringify(
          message.access_token === "valid-test-token"
            ? { type: "auth_ok", ha_version: "2026.1" }
            : { type: "auth_invalid", message: "Invalid access token" },
        ));
      }
      if (message.type === "get_states") {
        socket.send(JSON.stringify({
          id: message.id,
          type: "result",
          success: true,
          result: [{
            entity_id: "sensor.temperature",
            state: "21.5",
            attributes: { unit_of_measurement: "°C" },
            last_changed: "2026-01-01T00:00:00Z",
            last_updated: "2026-01-01T00:00:00Z",
          }],
        }));
      }
      if (message.type === "subscribe_events") {
        socket.send(JSON.stringify({ id: message.id, type: "result", success: true, result: null }));
      }
    });
  });

  const client = new HomeAssistantWebSocketClient(
    config(`ws://127.0.0.1:${address.port}`, "valid-test-token"),
    store,
  );
  client.start();

  await waitFor(() => store.getEntity("sensor.temperature"));
  assert.equal(store.getEntity("sensor.temperature")?.state, "21.5");

  const socket = [...server.clients][0];
  assert.ok(socket);
  socket.send(JSON.stringify({
    type: "event",
    event: {
      event_type: "state_changed",
      data: {
        entity_id: "sensor.temperature",
        old_state: {
          entity_id: "sensor.temperature",
          state: "21.5",
          attributes: {},
          last_changed: "2026-01-01T00:00:00Z",
          last_updated: "2026-01-01T00:00:00Z",
        },
        new_state: {
          entity_id: "sensor.temperature",
          state: "22",
          attributes: { unit_of_measurement: "°C" },
          last_changed: "2026-01-01T00:01:00Z",
          last_updated: "2026-01-01T00:01:00Z",
        },
      },
    },
  }));

  await waitFor(() => store.getEntity("sensor.temperature")?.state === "22"
    ? store.getEntity("sensor.temperature")
    : undefined);
  client.close();
  for (const clientSocket of server.clients) clientSocket.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("distinguishes invalid token and does not expose it", async () => {
  const store = new HomeAssistantStateStore();
  const server = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  server.on("connection", (socket) => {
    socket.send(JSON.stringify({ type: "auth_required" }));
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "auth") {
        socket.send(JSON.stringify({ type: "auth_invalid", message: "Invalid access token" }));
      }
    });
  });

  const secretToken = "super-secret-invalid-token";
  const client = new HomeAssistantWebSocketClient(
    config(`ws://127.0.0.1:${address.port}`, secretToken),
    store,
  );
  let status: { status: string; detail?: string } = { status: "disconnected" };
  const unsubscribe = client.subscribeStatus((next) => { status = next; });
  client.start();

  await waitFor(() => status.status === "auth_error" ? status : undefined);
  assert.equal(status.status, "auth_error");
  assert.doesNotMatch(JSON.stringify(status), /super-secret-invalid-token/);

  unsubscribe();
  client.close();
  for (const clientSocket of server.clients) clientSocket.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("reconnect replaces stale state with a fresh snapshot", async () => {
  const store = new HomeAssistantStateStore();
  const server = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  let connectionCount = 0;

  server.on("connection", (socket) => {
    connectionCount += 1;
    const snapshot = connectionCount === 1
      ? [{ entity_id: "sensor.old", state: "stale", attributes: {}, last_changed: "", last_updated: "" }]
      : [{ entity_id: "sensor.new", state: "fresh", attributes: {}, last_changed: "", last_updated: "" }];
    socket.send(JSON.stringify({ type: "auth_required" }));
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "auth") socket.send(JSON.stringify({ type: "auth_ok" }));
      if (message.type === "get_states") {
        socket.send(JSON.stringify({ id: message.id, type: "result", success: true, result: snapshot }));
      }
      if (message.type === "subscribe_events") {
        socket.send(JSON.stringify({ id: message.id, type: "result", success: true, result: null }));
      }
    });
  });

  const client = new HomeAssistantWebSocketClient(
    config(`ws://127.0.0.1:${address.port}`, "valid-test-token", {
      reconnectBaseMs: 20,
      reconnectMaxMs: 50,
      reconnectJitterMs: 5,
    }),
    store,
  );
  client.start();
  await waitFor(() => store.getEntity("sensor.old"));
  const firstSocket = [...server.clients][0];
  assert.ok(firstSocket);
  firstSocket.terminate();

  await waitFor(() => store.getEntity("sensor.new"));
  assert.equal(store.getEntity("sensor.old"), undefined);
  assert.equal(store.getEntity("sensor.new")?.state, "fresh");
  assert.ok(connectionCount >= 2);

  client.close();
  for (const clientSocket of server.clients) clientSocket.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("normalizes unknown and unavailable states and preserves missing entity behavior", () => {
  const unknown = normalizeHomeAssistantState({
    entity_id: "sensor.unknown",
    state: "unknown",
    attributes: {},
  });
  const unavailable = normalizeHomeAssistantState({
    entity_id: "sensor.unavailable",
    state: "unavailable",
    attributes: {},
  });
  const store = new HomeAssistantStateStore();
  store.replaceSnapshot([unknown, unavailable]);

  assert.equal(store.getEntity("sensor.unknown")?.state, "unknown");
  assert.equal(store.getEntity("sensor.unavailable")?.state, "unavailable");
  assert.equal(store.getEntity("sensor.missing"), undefined);
});

test("shutdown closes the Home Assistant connection without reconnecting", async () => {
  const store = new HomeAssistantStateStore();
  const server = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  let connectionCount = 0;

  server.on("connection", (socket) => {
    connectionCount += 1;
    socket.send(JSON.stringify({ type: "auth_required" }));
  });

  const client = new HomeAssistantWebSocketClient(
    config(`ws://127.0.0.1:${address.port}`, "valid-test-token", {
      reconnectBaseMs: 20,
      reconnectMaxMs: 50,
      reconnectJitterMs: 5,
    }),
    store,
  );
  client.start();
  await waitFor(() => connectionCount > 0 ? connectionCount : undefined);
  client.close();
  await new Promise((resolve) => setTimeout(resolve, 100));

  assert.equal(connectionCount, 1);
  let status = client.getStatus();
  assert.equal(status.status, "disconnected");

  for (const clientSocket of server.clients) clientSocket.terminate();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("resolves entity areas from entity and device registries, and returns nothing without registry access", async () => {
  for (const allowed of [true, false]) {
    const store = new HomeAssistantStateStore();
    const server = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const registries: Record<string, unknown[]> = {
      "config/area_registry/list": [{ area_id: "living", name: "Wohnzimmer" }, { area_id: "kitchen", name: "Küche" }],
      "config/device_registry/list": [{ id: "dev1", area_id: "kitchen" }],
      "config/entity_registry/list": [
        { entity_id: "sensor.a", area_id: "living", device_id: "dev1" },
        { entity_id: "sensor.b", area_id: null, device_id: "dev1" },
        { entity_id: "sensor.c", area_id: null, device_id: null },
      ],
    };
    server.on("connection", (socket) => {
      socket.send(JSON.stringify({ type: "auth_required" }));
      socket.on("message", (raw) => {
        const message = JSON.parse(raw.toString());
        if (message.type === "auth") socket.send(JSON.stringify({ type: "auth_ok" }));
        else if (message.type === "get_states") socket.send(JSON.stringify({ id: message.id, type: "result", success: true, result: [] }));
        else if (message.type === "subscribe_events") socket.send(JSON.stringify({ id: message.id, type: "result", success: true, result: null }));
        else if (message.type in registries) socket.send(JSON.stringify({ id: message.id, type: "result", success: allowed, result: allowed ? registries[message.type] : null }));
      });
    });
    const client = new HomeAssistantWebSocketClient(config(`ws://127.0.0.1:${address.port}`, "valid-test-token"), store);
    client.start();
    await waitFor(() => client.getStatus().status === "connected" ? true : undefined);
    assert.deepEqual(await client.getEntityAreas(), allowed ? { "sensor.a": "Wohnzimmer", "sensor.b": "Küche" } : {});
    client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
