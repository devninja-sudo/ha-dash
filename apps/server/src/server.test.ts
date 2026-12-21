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
