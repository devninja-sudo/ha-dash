import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, resolveDataDirectory, findRepositoryRoot } from "./config.js";

test("resolves development data directory relative to repository root", () => {
  const resolved = resolveDataDirectory(
    {},
    { repositoryRoot: "/srv/ha-dash-worktree" },
  );

  assert.equal(resolved.mode, "development");
  assert.equal(resolved.dataDirectory, "/srv/ha-dash-worktree/data");
});

test("uses /var/lib/ha-dash in production", () => {
  const config = loadConfig(
    { NODE_ENV: "production" },
    { repositoryRoot: "/srv/ha-dash-worktree" },
  );

  assert.equal(config.mode, "production");
  assert.equal(config.dataDirectory, "/var/lib/ha-dash");
  assert.equal(config.databasePath, "/var/lib/ha-dash/ha-dash.sqlite");
});

test("explicit DATA_DIR overrides defaults and relative paths use repository root", () => {
  const relative = loadConfig(
    { DATA_DIR: "runtime-data" },
    { repositoryRoot: "/srv/ha-dash-worktree" },
  );
  const absolute = loadConfig(
    { DATA_DIR: "/mnt/ha-dash-data" },
    { repositoryRoot: "/srv/ha-dash-worktree" },
  );

  assert.equal(relative.dataDirectory, "/srv/ha-dash-worktree/runtime-data");
  assert.equal(relative.databasePath, "/srv/ha-dash-worktree/runtime-data/ha-dash.sqlite");
  assert.equal(absolute.dataDirectory, "/mnt/ha-dash-data");
  assert.equal(absolute.databasePath, "/mnt/ha-dash-data/ha-dash.sqlite");
});

test("repository root discovery remains independent of the process working directory", () => {
  assert.equal(findRepositoryRoot("/tmp", "/root/ha-dash"), "/root/ha-dash");
});

test("loads HA configuration from environment and never stores a token in SQLite config", () => {
  const config = loadConfig({
    HA_WEBSOCKET_URL: "http://192.168.1.20:8123/api/websocket",
    HA_ACCESS_TOKEN: "read-only-test-token",
    HA_CONNECTION_TIMEOUT_MS: "8000",
    HA_RECONNECT_BASE_MS: "1000",
    HA_RECONNECT_MAX_MS: "20000",
    HA_RECONNECT_JITTER_MS: "250",
  }, { repositoryRoot: "/srv/ha-dash-worktree" });

  assert.equal(config.homeAssistant.url, "ws://192.168.1.20:8123/api/websocket");
  assert.equal(config.homeAssistant.token, "read-only-test-token");
  assert.equal(config.homeAssistant.connectionTimeoutMs, 8000);
  assert.equal(config.homeAssistant.reconnectBaseMs, 1000);
  assert.equal(config.homeAssistant.reconnectMaxMs, 20000);
  assert.equal(config.homeAssistant.reconnectJitterMs, 250);
});

test("loads an HA token only from a protected token file", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-ha-token-"));
  const tokenFile = join(directory, "ha-token");
  writeFileSync(tokenFile, "file-test-token", { mode: 0o600 });

  try {
    const config = loadConfig({
      HA_WEBSOCKET_URL: "ws://ha.local:8123/api/websocket",
      HA_TOKEN_FILE: tokenFile,
    }, { repositoryRoot: directory });
    assert.equal(config.homeAssistant.token, "file-test-token");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects an HA token file with unsafe permissions", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-ha-token-perms-"));
  const tokenFile = join(directory, "ha-token");
  writeFileSync(tokenFile, "unsafe-test-token", { mode: 0o644 });

  try {
    assert.throws(
      () => loadConfig({
        HA_WEBSOCKET_URL: "ws://ha.local:8123/api/websocket",
        HA_TOKEN_FILE: tokenFile,
      }, { repositoryRoot: directory }),
      /0600/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
