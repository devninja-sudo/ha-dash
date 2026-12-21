import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import WebSocket, { type RawData } from "ws";
import { openDatabase } from "../database.js";
import { createApplication, listen } from "../server.js";
import { HomeAssistantStateStore } from "./state-store.js";

function withTimeout<T>(promise: Promise<T>, timeoutMs = 3000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for dashboard HA message")), timeoutMs);
      timer.unref();
    }),
  ]);
}

function waitForMessageType(socket: WebSocket, type: string): Promise<unknown> {
  return withTimeout(new Promise<unknown>((resolve, reject) => {
    const listener = (raw: RawData) => {
      const message = JSON.parse(raw.toString()) as { type: string };
      if (message.type === type) {
        socket.off("message", listener);
        resolve(message);
      }
    };
    socket.on("message", listener);
    socket.once("error", reject);
  }));
}

test("serves HA snapshots and events to multiple dashboard clients", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-dashboard-ha-"));
  const webDirectory = join(directory, "web");
  mkdirSync(webDirectory);
  writeFileSync(join(webDirectory, "index.html"), "<h1>ha-dash</h1>");
  const database = openDatabase(directory);
  const store = new HomeAssistantStateStore();
  const application = createApplication(database, webDirectory, { homeAssistantStore: store });

  await listen(application.httpServer, {
    host: "127.0.0.1",
    port: 0,
    dataDirectory: directory,
    databasePath: join(directory, "ha-dash.sqlite"),
    webDirectory,
    mode: "development",
    homeAssistant: {
      tokenFile: join(directory, "ha-token"),
      connectionTimeoutMs: 10000,
      reconnectBaseMs: 500,
      reconnectMaxMs: 30000,
      reconnectJitterMs: 500,
      reconnectMaxAttempts: 0,
    },
  });

  const address = application.httpServer.address();
  assert.ok(address && typeof address !== "string");
  const url = `ws://127.0.0.1:${address.port}/ws`;
  const first = new WebSocket(url);
  const second = new WebSocket(url);

  try {
    await Promise.all([
      new Promise<void>((resolve, reject) => {
        first.once("open", resolve);
        first.once("error", reject);
      }),
      new Promise<void>((resolve, reject) => {
        second.once("open", resolve);
        second.once("error", reject);
      }),
    ]);

    const firstSnapshot = waitForMessageType(first, "ha.snapshot");
    const secondSnapshot = waitForMessageType(second, "ha.snapshot");

    store.replaceSnapshot([{
      entityId: "light.kitchen",
      state: "on",
      attributes: { friendly_name: "Kitchen" },
      lastChanged: "2026-01-01T00:00:00Z",
      lastUpdated: "2026-01-01T00:00:00Z",
      contextId: "context-1",
    }]);

    const snapshotMessages = await Promise.all([firstSnapshot, secondSnapshot]);
    for (const message of snapshotMessages) {
      assert.equal((message as { type: string }).type, "ha.snapshot");
      assert.ok((message as { states: object }).states);
    }

    const firstEvent = waitForMessageType(first, "ha.state_changed");
    const secondEvent = waitForMessageType(second, "ha.state_changed");
    store.applyChange(
      "light.kitchen",
      {
        entityId: "light.kitchen",
        state: "on",
        attributes: {},
        lastChanged: "",
        lastUpdated: "",
        contextId: null,
      },
      {
        entityId: "light.kitchen",
        state: "off",
        attributes: {},
        lastChanged: "2026-01-01T00:01:00Z",
        lastUpdated: "2026-01-01T00:01:00Z",
        contextId: "context-2",
      },
    );

    const eventMessages = await Promise.all([firstEvent, secondEvent]);
    for (const message of eventMessages) {
      assert.equal((message as { type: string }).type, "ha.state_changed");
      assert.equal((message as { entityId: string }).entityId, "light.kitchen");
    }
  } finally {
    first.terminate();
    second.terminate();
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
