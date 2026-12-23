import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import WebSocket from "ws";
import { loadConfig } from "./config.js";
import { openDatabase } from "./database.js";
import { MetricsError, VictoriaMetricsClient } from "./metrics.js";
import { createApplication } from "./server.js";
import { PROTOCOL_VERSION, serverMessageSchema } from "../../../shared/protocol.js";

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-metrics-"));
  const calls: string[] = [];
  const authorizations: (string | undefined)[] = [];
  let delayMs = 0;
  let fail = false;
  const upstream = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    calls.push(url.pathname + url.search);
    authorizations.push(request.headers.authorization);
    setTimeout(() => {
      if (fail) { response.writeHead(503).end(); return; }
      let data: unknown;
      if (url.pathname.endsWith("/query_range")) {
        const start = Number(url.searchParams.get("start"));
        const end = Number(url.searchParams.get("end"));
        const step = Number(url.searchParams.get("step"));
        const values: [number, string][] = [];
        for (let t = start; t <= end; t += step) values.push([t, String(t)]);
        data = { resultType: "matrix", result: [
          { metric: { __name__: "temperature", room: "one" }, values },
          { metric: { __name__: "temperature", room: "two" }, values },
        ] };
      } else if (url.pathname.endsWith("/query")) {
        data = { resultType: "vector", result: [{ metric: { room: "one" }, value: [1, "2.5"] }] };
      } else if (url.pathname.endsWith("/series")) {
        data = [{ __name__: "temperature", room: "one" }];
      } else {
        data = ["temperature", "humidity"];
      }
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "success", data }));
    }, delayMs);
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address();
  assert.ok(address && typeof address !== "string");
  const config = loadConfig({
    VM_URL: `http://127.0.0.1:${address.port}`,
    VM_CACHE_TTL_MS: "50", VM_INSTANT_CACHE_TTL_MS: "50", VM_TIMEOUT_MS: "100", VM_MAX_CONCURRENT: "1",
  }, { repositoryRoot: directory }).victoriaMetrics;
  const db = openDatabase(directory);
  const client = new VictoriaMetricsClient(config, db);
  return {
    client, db, calls, authorizations, directory, config,
    setDelay(value: number) { delayMs = value; },
    setFail(value: boolean) { fail = value; },
    async close(closeDb = true) {
      client.close();
      if (closeDb) db.close();
      upstream.closeAllConnections();
      await new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test("queries, labels, cache hits, expiration and range gaps", async () => {
  const f = await fixture();
  try {
    const instant = await f.client.execute({ operation: "instant", expression: "sum(rate(foo[5m]))", timeMs: 1000 });
    assert.equal(instant.kind, "series");
    assert.match(decodeURIComponent(f.calls[0] ?? ""), /sum\(rate\(foo\[5m\]\)\)/);
    const range = { operation: "range" as const, expression: "temperature", startMs: 1000, endMs: 3000, stepSeconds: 1 };
    const first = await f.client.execute(range);
    assert.equal(first.kind, "series");
    if (first.kind === "series") {
      assert.equal(first.series.length, 2);
      assert.equal(first.series[1]?.labels.room, "two");
      assert.equal(first.series[0]?.points.length, 3);
    }
    const count = f.calls.length;
    const hit = await f.client.execute(range);
    assert.equal(f.calls.length, count);
    assert.equal(hit.kind === "series" && hit.cached, true);
    const extended = await f.client.execute({ ...range, endMs: 5000 });
    assert.equal(extended.kind === "series" && extended.series[0]?.points.length, 5);
    assert.match(f.calls.at(-1) ?? "", /start=4&end=5/);
    for (const query of [
      { operation: "metric_names" as const, startMs: 1000, endMs: 2000 },
      { operation: "labels" as const, startMs: 1000, endMs: 2000 },
      { operation: "label_values" as const, label: "room", startMs: 1000, endMs: 2000 },
      { operation: "series" as const, match: '{room="one"}', startMs: 1000, endMs: 2000 },
    ]) await f.client.execute(query);
    assert.ok(f.calls.some((call) => call.startsWith("/api/v1/label/__name__/values")));
    assert.ok(f.calls.some((call) => call.startsWith("/api/v1/labels")));
    assert.ok(f.calls.some((call) => call.startsWith("/api/v1/label/room/values")));
    assert.match(f.calls.at(-1) ?? "", /series/);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const before = f.calls.length;
    await f.client.execute(range);
    assert.ok(f.calls.length > before);
    f.setFail(true);
    await assert.rejects(f.client.execute({ operation: "instant", expression: "failure", timeMs: 2000 }),
      (error: unknown) => error instanceof MetricsError && error.code === "VM_UNAVAILABLE");
    assert.equal(f.client.getStatus(), "error");
    await new Promise((resolve) => setTimeout(resolve, 60));
    const stale = await f.client.execute(range);
    assert.equal(stale.kind === "series" && stale.stale, true);
  } finally { await f.close(); }
});

test("enforces query and persistent cache limits", async () => {
  const f = await fixture();
  try {
    const limited = new VictoriaMetricsClient({ ...f.config, cacheMaxBytes: 500, minStepSeconds: 2 }, f.db);
    await assert.rejects(limited.execute({ operation: "range", expression: "up", startMs: 1000, endMs: 2000, stepSeconds: 1 }),
      (error: unknown) => error instanceof MetricsError && error.code === "VM_INVALID_QUERY");
    await limited.execute({ operation: "instant", expression: "first", timeMs: 1000 });
    await limited.execute({ operation: "instant", expression: "second", timeMs: 1000 });
    const row = f.db.prepare("SELECT SUM(size_bytes) AS size, COUNT(*) AS count FROM metric_query_cache").get() as { size: number; count: number };
    assert.ok(row.size <= 500);
    assert.equal(row.count, 1);
    const restarted = new VictoriaMetricsClient({ ...f.config, cacheMaxBytes: 1 }, f.db);
    assert.equal((f.db.prepare("SELECT COUNT(*) AS count FROM metric_query_cache").get() as { count: number }).count, 0);
    restarted.close();
    limited.close();
  } finally { await f.close(); }
});

test("sends optional authentication only to the upstream", async () => {
  const f = await fixture();
  try {
    const client = new VictoriaMetricsClient({ ...f.config, bearerToken: "test-placeholder" }, f.db);
    const result = await client.execute({ operation: "instant", expression: "up", timeMs: 1000 });
    assert.equal(f.authorizations.at(-1), "Bearer test-placeholder");
    assert.ok(!JSON.stringify(result).includes("test-placeholder"));
    const cached = JSON.stringify(f.db.prepare("SELECT * FROM metric_query_cache").all());
    assert.ok(!cached.includes("test-placeholder"));
    client.close();
  } finally { await f.close(); }
});

test("reports disabled, timeout, concurrency and cancellation", async () => {
  const f = await fixture();
  try {
    const disabled = new VictoriaMetricsClient({ ...f.config, url: undefined }, f.db);
    await assert.rejects(disabled.execute({ operation: "instant", expression: "up", timeMs: 1000 }), (e: unknown) => e instanceof MetricsError && e.code === "VM_DISABLED");
    f.setDelay(250);
    const query = { operation: "instant" as const, expression: "up", timeMs: 3000 };
    const pending = f.client.execute(query);
    await assert.rejects(f.client.execute({ ...query, timeMs: 4000 }), (e: unknown) => e instanceof MetricsError && e.code === "VM_BUSY");
    await assert.rejects(pending, (e: unknown) => e instanceof MetricsError && e.code === "VM_TIMEOUT");
    const controller = new AbortController();
    const cancelled = f.client.execute(query, controller.signal);
    controller.abort();
    await assert.rejects(cancelled, (e: unknown) => e instanceof MetricsError && e.code === "VM_CANCELLED");
  } finally { await f.close(); }
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

test("isolates WebSocket requests by client and propagates cancellation", async () => {
  const f = await fixture();
  const app = createApplication(f.db, f.directory, { metricsClient: f.client });
  const sockets: WebSocket[] = [];
  try {
    const port = await listen(app.httpServer);
    const connect = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      sockets.push(ws);
      await new Promise<void>((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
      return ws;
    };
    const first = await connect();
    const second = await connect();
    const resultFor = (ws: WebSocket, requestId: string) => new Promise<ReturnType<typeof serverMessageSchema.parse>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket response timed out")), 2000);
      ws.on("message", function handler(raw) {
        const result = serverMessageSchema.parse(JSON.parse(raw.toString()));
        if ("requestId" in result && result.requestId === requestId) {
          clearTimeout(timer);
          ws.off("message", handler);
          resolve(result);
        }
      });
    });
    const send = (ws: WebSocket, requestId: string) => ws.send(JSON.stringify({
      type: "metrics.request", protocolVersion: PROTOCOL_VERSION, requestId,
      query: { operation: "instant", expression: "up", timeMs: requestId === "pending" ? 2000 : 1000 },
    }));
    const firstResult = resultFor(first, "one");
    send(first, "one");
    const firstMessage = await firstResult;
    assert.equal(firstMessage.type, "metrics.result");
    const secondResult = resultFor(second, "two");
    send(second, "two");
    const secondMessage = await secondResult;
    assert.equal(secondMessage.type, "metrics.result");
    assert.equal(firstMessage.sequence, secondMessage.sequence);
    f.setDelay(250);
    const aborted = resultFor(first, "pending");
    send(first, "pending");
    const confirmation = resultFor(first, "cancel");
    first.send(JSON.stringify({ type: "metrics.cancel", protocolVersion: PROTOCOL_VERSION, requestId: "cancel", targetRequestId: "pending" }));
    assert.equal((await confirmation).type, "metrics.result");
    const error = await aborted;
    assert.equal(error.type === "system.error" && error.code, "VM_CANCELLED");
  } finally {
    for (const ws of sockets) ws.terminate();
    await app.close();
    await f.close(false);
  }
});
