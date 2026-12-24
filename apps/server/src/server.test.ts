import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import WebSocket from "ws";
import {
  clientPingSchema,
  serverErrorSchema,
  serverPongSchema,
  serverSnapshotSchema,
  serverHelloSchema,
  serverDashboardConfigSchema,
  serverDashboardSavedSchema,
  serverDashboardListSchema,
  serverDashboardDeletedSchema,
  PROTOCOL_VERSION,
} from "../../../shared/protocol.js";
import { openDatabase } from "./database.js";
import { createApplication, listen } from "./server.js";

const testServerConfig = (directory: string) => ({
  host: "127.0.0.1",
  port: 0,
  dataDirectory: directory,
  databasePath: join(directory, "ha-dash.sqlite"),
  webDirectory: join(directory, "web"),
  mode: "development" as const,
  homeAssistant: {
    tokenFile: join(directory, "ha-token"),
    connectionTimeoutMs: 10000,
    reconnectBaseMs: 500,
    reconnectMaxMs: 30000,
    reconnectJitterMs: 500,
    reconnectMaxAttempts: 0,
  },
});

function withTimeout<T>(promise: Promise<T>, label: string, timeoutMs = 3000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), timeoutMs);
      timer.unref();
    }),
  ]);
}

test("serves a health check and sends the websocket protocol greeting", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-server-"));
  const database = openDatabase(directory);
  const webDirectory = join(directory, "web");
  mkdirSync(webDirectory);
  writeFileSync(join(webDirectory, "index.html"), "<h1>production UI</h1>");
  writeFileSync(join(webDirectory, "app.js"), "console.log('built');");
  const application = createApplication(database, webDirectory);

  try {
    await listen(application.httpServer, testServerConfig(directory));
    const address = application.httpServer.address();
    assert.ok(address && typeof address !== "string");

    const health = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok", database: "ready" });
    const frontend = await fetch(`http://127.0.0.1:${address.port}/`);
    assert.equal(frontend.status, 200);
    assert.match(await frontend.text(), /production UI/);
    const asset = await fetch(`http://127.0.0.1:${address.port}/app.js`);
    assert.equal(asset.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.match(await asset.text(), /console\.log/);

    const greeting = await new Promise<string>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
      socket.once("message", (message) => {
        resolve(message.toString());
        socket.close();
      });
      socket.once("error", reject);
    });
    const hello = serverHelloSchema.parse(JSON.parse(greeting));
    assert.deepEqual(hello, {
      type: "system.hello",
      protocolVersion: PROTOCOL_VERSION,
      sequence: 0,
    });
  } finally {
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("maps valid ping requests and snapshot requests to responses", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-protocol-"));
  const database = openDatabase(directory);
  const application = createApplication(database, join(directory, "web"));
  let socket: WebSocket | undefined;

  try {
    await listen(application.httpServer, testServerConfig(directory));
    const address = application.httpServer.address();
    assert.ok(address && typeof address !== "string");

    socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    const greeting = withTimeout(new Promise<void>((resolve, reject) => {
      socket?.once("message", () => resolve());
      socket?.once("error", reject);
    }), "protocol greeting");
    await withTimeout(new Promise<void>((resolve, reject) => {
      socket?.once("open", resolve);
      socket?.once("error", reject);
    }), "socket open");
    await greeting;

    const pingRequest = clientPingSchema.parse({
      type: "system.ping",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "ping-test",
    });
    const pong = await withTimeout(new Promise<unknown>((resolve, reject) => {
      socket?.once("message", (message) => resolve(JSON.parse(message.toString())));
      socket?.once("error", reject);
      socket?.send(JSON.stringify(pingRequest));
    }), "pong");
    assert.deepEqual(serverPongSchema.parse(pong), {
      type: "system.pong",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "ping-test",
      sequence: 2,
    });

    const snapshot = await withTimeout(new Promise<unknown>((resolve, reject) => {
      socket?.once("message", (message) => resolve(JSON.parse(message.toString())));
      socket?.once("error", reject);
      socket?.send(JSON.stringify({
        type: "system.snapshot.request",
        protocolVersion: PROTOCOL_VERSION,
        requestId: "snapshot-test",
        sinceSequence: 0,
      }));
    }), "snapshot");
    assert.equal(serverSnapshotSchema.parse(snapshot).requestId, "snapshot-test");
  } finally {
    socket?.terminate();
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("persists validated dashboard configuration in SQLite over the websocket protocol", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-dashboard-config-"));
  const database = openDatabase(directory);
  const application = createApplication(database, join(directory, "web"));
  let socket: WebSocket | undefined;

  try {
    await listen(application.httpServer, testServerConfig(directory));
    const address = application.httpServer.address();
    assert.ok(address && typeof address !== "string");
    socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await withTimeout(new Promise<void>((resolve, reject) => {
      socket?.once("open", resolve);
      socket?.once("error", reject);
    }), "socket open");

    const waitFor = (type: string) => withTimeout(new Promise<Record<string, unknown>>((resolve, reject) => {
      const onError = (error: Error) => {
        socket?.off("message", onMessage);
        reject(error);
      };
      const onMessage = (payload: WebSocket.RawData) => {
        const message = JSON.parse(payload.toString()) as Record<string, unknown>;
        if (message.type !== type) return;
        socket?.off("message", onMessage);
        socket?.off("error", onError);
        resolve(message);
      };
      socket?.on("message", onMessage);
      socket?.once("error", onError);
    }), type);

    socket.send(JSON.stringify({
      type: "dashboard.config.request",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "dashboard-load-empty",
    }));
    const empty = serverDashboardConfigSchema.parse(await waitFor("dashboard.config"));
    assert.equal(empty.requestId, "dashboard-load-empty");
    assert.equal(empty.config, null);

    const config = { version: 2 as const, widgets: [{
      type: "text" as const, id: "positioned", size: "half" as const, title: "", text: "Notiz",
      layout: { x: 3, y: 5, w: 8, h: 4 },
    }] };
    socket.send(JSON.stringify({
      type: "dashboard.config.save",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "dashboard-save-test",
      config,
      expectedRevision: null,
    }));
    const saved = serverDashboardSavedSchema.parse(await waitFor("dashboard.saved"));
    assert.equal(saved.requestId, "dashboard-save-test");
    assert.deepEqual(saved.config, config);
    assert.deepEqual(JSON.parse(
      (database.prepare("SELECT layout_json FROM dashboards WHERE id = ?").get("default") as { layout_json: string }).layout_json,
    ), config);

    socket.send(JSON.stringify({
      type: "dashboard.config.request",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "dashboard-load-saved",
    }));
    const loaded = serverDashboardConfigSchema.parse(await waitFor("dashboard.config"));
    assert.equal(loaded.requestId, "dashboard-load-saved");
    assert.deepEqual(loaded.config, config);
    assert.equal(loaded.revision, saved.revision);

    socket.send(JSON.stringify({
      type: "dashboard.config.save",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "dashboard-save-stale",
      config: { version: 2, widgets: [{ type: "entities", id: "other", size: "wide", title: "", ids: [] }] },
      expectedRevision: null,
    }));
    const conflict = serverErrorSchema.parse(await waitFor("system.error"));
    assert.equal(conflict.code, "DASHBOARD_CONFLICT");
    assert.equal(conflict.requestId, "dashboard-save-stale");
    assert.deepEqual(JSON.parse(
      (database.prepare("SELECT layout_json FROM dashboards WHERE id = ?").get("default") as { layout_json: string }).layout_json,
    ), config);

    socket.send(JSON.stringify({
      type: "dashboard.config.save",
      protocolVersion: PROTOCOL_VERSION,
      requestId: "dashboard-save-current",
      config,
      expectedRevision: saved.revision,
    }));
    const current = serverDashboardSavedSchema.parse(await waitFor("dashboard.saved"));
    assert.equal(current.requestId, "dashboard-save-current");

    socket.send(JSON.stringify({
      type: "dashboard.config.save", protocolVersion: PROTOCOL_VERSION, requestId: "create-second",
      dashboardId: "second", name: "Energie", config: {
        version: 2, widgets: [{ type: "text", id: "note", size: "wide", title: "", text: "Zweiter Raum" }],
      }, expectedRevision: null,
    }));
    const second = serverDashboardSavedSchema.parse(await waitFor("dashboard.saved"));
    assert.equal(second.dashboardId, "second");
    assert.equal(second.name, "Energie");

    socket.send(JSON.stringify({
      type: "dashboard.list.request", protocolVersion: PROTOCOL_VERSION, requestId: "list-dashboards",
    }));
    const list = serverDashboardListSchema.parse(await waitFor("dashboard.list"));
    assert.deepEqual(list.dashboards, [{ id: "default", name: "Übersicht" }, { id: "energy", name: "Energie" }, { id: "second", name: "Energie" }]);

    socket.send(JSON.stringify({
      type: "dashboard.config.request", protocolVersion: PROTOCOL_VERSION, requestId: "load-second", dashboardId: "second",
    }));
    const loadedSecond = serverDashboardConfigSchema.parse(await waitFor("dashboard.config"));
    assert.deepEqual(loadedSecond.config, second.config);
    assert.equal(loadedSecond.revision, second.revision);

    socket.send(JSON.stringify({
      type: "dashboard.config.save", protocolVersion: PROTOCOL_VERSION, requestId: "rename-second",
      dashboardId: "second", name: "Haus", config: second.config, expectedRevision: second.revision,
    }));
    const renamed = serverDashboardSavedSchema.parse(await waitFor("dashboard.saved"));
    assert.equal(renamed.name, "Haus");
    assert.notEqual(renamed.revision, second.revision);
    socket.send(JSON.stringify({
      type: "dashboard.delete", protocolVersion: PROTOCOL_VERSION, requestId: "delete-stale",
      dashboardId: "second", expectedRevision: second.revision,
    }));
    assert.equal(serverErrorSchema.parse(await waitFor("system.error")).code, "DASHBOARD_CONFLICT");
    socket.send(JSON.stringify({
      type: "dashboard.delete", protocolVersion: PROTOCOL_VERSION, requestId: "delete-second",
      dashboardId: "second", expectedRevision: renamed.revision,
    }));
    assert.equal(serverDashboardDeletedSchema.parse(await waitFor("dashboard.deleted")).dashboardId, "second");
    assert.deepEqual(JSON.parse(
      (database.prepare("SELECT layout_json FROM dashboards WHERE id = ?").get("default") as { layout_json: string }).layout_json,
    ), config);
    socket.send(JSON.stringify({
      type: "dashboard.delete", protocolVersion: PROTOCOL_VERSION, requestId: "delete-default",
      dashboardId: "default", expectedRevision: current.revision,
    }));
    assert.equal(serverErrorSchema.parse(await waitFor("system.error")).code, "INVALID_MESSAGE");

    socket.terminate();
    await application.close();
    const reopened = openDatabase(directory);
    try {
      const row = reopened.prepare("SELECT layout_json FROM dashboards WHERE id = ?").get("default") as { layout_json: string };
      assert.deepEqual(JSON.parse(row.layout_json), config);
      assert.equal(reopened.prepare("SELECT id FROM dashboards WHERE id = ?").get("second"), undefined);
    } finally {
      reopened.close();
    }
  } finally {
    socket?.terminate();
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects invalid messages and unknown message types", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-protocol-errors-"));
  const database = openDatabase(directory);
  const application = createApplication(database, join(directory, "web"));
  let socket: WebSocket | undefined;

  try {
    await listen(application.httpServer, testServerConfig(directory));
    const address = application.httpServer.address();
    assert.ok(address && typeof address !== "string");
    socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);

    const greeting = withTimeout(new Promise<void>((resolve, reject) => {
      socket?.once("message", () => resolve());
      socket?.once("error", reject);
    }), "protocol greeting");
    await withTimeout(new Promise<void>((resolve, reject) => {
      socket?.once("open", resolve);
      socket?.once("error", reject);
    }), "socket open");
    await greeting;

    const invalid = await withTimeout(new Promise<unknown>((resolve, reject) => {
      socket?.once("message", (message) => resolve(JSON.parse(message.toString())));
      socket?.once("error", reject);
      socket?.send(JSON.stringify({
        type: "system.ping",
        protocolVersion: PROTOCOL_VERSION,
      }));
    }), "invalid message response");
    assert.equal(serverErrorSchema.parse(invalid).code, "INVALID_MESSAGE");

    const unknown = await withTimeout(new Promise<unknown>((resolve, reject) => {
      socket?.once("message", (message) => resolve(JSON.parse(message.toString())));
      socket?.once("error", reject);
      socket?.send(JSON.stringify({
        type: "future.unknown",
        protocolVersion: PROTOCOL_VERSION,
        requestId: "unknown-test",
      }));
    }), "unknown message response");
    assert.equal(serverErrorSchema.parse(unknown).code, "UNKNOWN_MESSAGE_TYPE");
    assert.equal(serverErrorSchema.parse(unknown).requestId, "unknown-test");
  } finally {
    socket?.terminate();
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("closes cleanly on websocket disconnect and repeated shutdown", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-shutdown-"));
  const database = openDatabase(directory);
  const application = createApplication(database, join(directory, "web"));

  try {
    await listen(application.httpServer, testServerConfig(directory));
    const address = application.httpServer.address();
    assert.ok(address && typeof address !== "string");
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    socket.close();
    await new Promise<void>((resolve) => socket.once("close", () => resolve()));
  } finally {
    await application.close();
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
