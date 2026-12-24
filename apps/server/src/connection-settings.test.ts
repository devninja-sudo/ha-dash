import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig } from "./config.js";
import { ConnectionSettings, ConnectionSettingsError } from "./connection-settings.js";
import { openDatabase } from "./database.js";
import { createApplication, listen } from "./server.js";

test("stores UI connection settings privately and never exposes secrets", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-connections-"));
  try {
    const config = loadConfig({ DATA_DIR: directory, VM_URL: "http://env-vm:8428" });
    const settings = new ConnectionSettings(config);
    assert.equal(settings.describe().victoriaMetrics.source, "env");

    assert.throws(() => settings.update({ homeAssistant: { url: "http://ha.local:8123" } }), ConnectionSettingsError);
    settings.update({ homeAssistant: { url: "http://ha.local:8123", token: "secret-token" } });
    assert.equal(settings.homeAssistantConfig().url, "ws://ha.local:8123/");
    assert.equal(settings.homeAssistantConfig().token, "secret-token");
    assert.doesNotMatch(JSON.stringify(settings.describe()), /secret-token/);
    assert.equal(statSync(join(directory, "connections.json")).mode & 0o777, 0o600);

    // The token is kept when only the same URL is resubmitted.
    settings.update({ homeAssistant: { url: "http://ha.local:8123" } });
    assert.equal(settings.homeAssistantConfig().token, "secret-token");
    assert.throws(() => settings.update({ homeAssistant: { url: "http://other.local:8123" } }), ConnectionSettingsError);
    assert.throws(() => settings.update({ victoriaMetrics: { url: "http://user:pw@vm:8428" } }), ConnectionSettingsError);

    settings.update({ victoriaMetrics: { url: "http://vm.local:8428/", bearerToken: "vm-secret" } });
    assert.equal(settings.victoriaMetricsConfig().url, "http://vm.local:8428");
    assert.equal(new ConnectionSettings(config).victoriaMetricsConfig().bearerToken, "vm-secret");

    settings.update({ victoriaMetrics: null });
    assert.equal(settings.victoriaMetricsConfig().url, "http://env-vm:8428");
    assert.match(readFileSync(join(directory, "connections.json"), "utf8"), /secret-token/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("connections API validates input and rejects cross-origin writes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-connections-api-"));
  const config = { ...loadConfig({ DATA_DIR: directory, HOST: "127.0.0.1" }), port: 0 };
  const application = createApplication(openDatabase(directory), join(directory, "web"), {
    connectionSettings: new ConnectionSettings(config),
  });
  try {
    await listen(application.httpServer, config);
    const address = application.httpServer.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/connections`;
    const headers = { "content-type": "application/json" };

    const saved = await fetch(url, { method: "PUT", headers, body: JSON.stringify({ victoriaMetrics: { url: "http://vm.local:8428", bearerToken: "abc" } }) });
    assert.equal(saved.status, 200);
    const body = await saved.text();
    assert.doesNotMatch(body, /abc/);
    assert.equal(JSON.parse(body).victoriaMetrics.tokenSet, true);

    assert.equal((await fetch(url, { method: "PUT", headers, body: JSON.stringify({ homeAssistant: { url: "ftp://x", token: "t" } }) })).status, 400);
    assert.equal((await fetch(url, { method: "PUT", headers, body: "not json" })).status, 400);
    assert.equal((await fetch(url, { method: "PUT", headers: { ...headers, origin: "http://evil.example" }, body: "{}" })).status, 403);
    assert.equal((await fetch(url, { method: "PUT", headers: { "content-type": "text/plain" }, body: "{}" })).status, 403);
  } finally {
    await application.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("protocol only accepts allowlisted service calls", async () => {
  const { clientMessageSchema } = await import("../../../shared/protocol.js");
  const ok = (extra: Record<string, unknown>) => clientMessageSchema.safeParse({ type: "ha.call_service", protocolVersion: 1, requestId: "r1", ...extra }).success;
  assert.equal(ok({ entityId: "light.lamp", service: "toggle" }), true);
  assert.equal(ok({ entityId: "input_select.mode", service: "select_option", option: "Eco" }), true);
  assert.equal(ok({ entityId: "number.target", service: "set_value", value: 21.5 }), true);
  assert.equal(ok({ entityId: "cover.blind", service: "close_cover" }), true);
  assert.equal(ok({ entityId: "climate.living", service: "set_temperature", value: 21 }), true);
  assert.equal(ok({ entityId: "climate.living", service: "set_hvac_mode", option: "heat" }), true);
  assert.equal(ok({ entityId: "media_player.tv", service: "media_play_pause" }), true);
  assert.equal(ok({ entityId: "media_player.tv", service: "play_media" }), false);
  assert.equal(ok({ entityId: "lock.door", service: "unlock" }), false);
  assert.equal(ok({ entityId: "light.lamp", service: "reload" }), false);
  assert.equal(ok({ entityId: "select.mode", service: "select_option" }), false);
  assert.equal(ok({ entityId: "number.target", service: "set_value", value: 1, option: "x" }), false);
  assert.equal(ok({ entityId: "light.lamp", service: "toggle", value: 1 }), false);
});
