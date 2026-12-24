import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import Database from "better-sqlite3";
import { openDatabase } from "./database.js";

test("initializes the persistent dashboard and metric cache schema", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-db-"));
  const database = openDatabase(directory);

  try {
    const tables = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);

    assert.deepEqual(tables, [
      "app_settings",
      "dashboards",
      "metric_cache",
      "metric_query_cache",
      "schema_migrations",
    ]);
    assert.equal(database.pragma("user_version", { simple: true }), 4);
    assert.equal(database.pragma("journal_mode", { simple: true }), "wal");

    const dashboardColumns = database
      .prepare("PRAGMA table_info(dashboards)")
      .all()
      .map((row) => (row as { name: string }).name);
    assert.ok(dashboardColumns.includes("layout_schema_version"));

    const migrations = database
      .prepare("SELECT version, name FROM schema_migrations ORDER BY version")
      .all();
    assert.deepEqual(migrations, [
      { version: 1, name: "001_initial.sql" },
      { version: 2, name: "002_dashboard_layout_schema.sql" },
      { version: 3, name: "003_metric_query_cache.sql" },
      { version: 4, name: "004_energy_dashboard.sql" },
    ]);
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("upgrades an existing database without losing dashboard data", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-upgrade-"));
  const databasePath = join(directory, "ha-dash.sqlite");
  const legacy = new Database(databasePath);
  legacy.exec(`
    CREATE TABLE dashboards (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      layout_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE metric_cache (
      series_key TEXT NOT NULL,
      resolution_seconds INTEGER NOT NULL CHECK (resolution_seconds > 0),
      timestamp_ms INTEGER NOT NULL,
      value REAL NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      PRIMARY KEY (series_key, resolution_seconds, timestamp_ms)
    );
    INSERT INTO dashboards (id, name, layout_json)
      VALUES ('existing-dashboard', 'Wohnzimmer', '[{\"id\":\"keep\"}]');
    PRAGMA user_version = 1;
  `);
  legacy.close();

  const database = openDatabase(directory);
  try {
    const dashboard = database
      .prepare("SELECT id, name, layout_json, layout_schema_version FROM dashboards WHERE id = ?")
      .get("existing-dashboard");
    assert.deepEqual(dashboard, {
      id: "existing-dashboard",
      name: "Wohnzimmer",
      layout_json: "[{\"id\":\"keep\"}]",
      layout_schema_version: 1,
    });
    assert.equal(database.pragma("user_version", { simple: true }), 4);
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rolls back a failed migration transaction", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-bad-migration-"));
  const migrationsDirectory = join(directory, "migrations");
  mkdirSync(migrationsDirectory);
  writeFileSync(
    join(migrationsDirectory, "001_initial.sql"),
    "CREATE TABLE migration_test (id INTEGER PRIMARY KEY);",
  );
  writeFileSync(
    join(migrationsDirectory, "002_bad.sql"),
    "INSERT INTO missing_table (id) VALUES (1);",
  );

  assert.throws(
    () => openDatabase(join(directory, "data"), migrationsDirectory),
    /no such table|missing_table/,
  );
});

test("rejects an unsupported downgrade", () => {
  const directory = mkdtempSync(join(tmpdir(), "ha-dash-downgrade-"));
  const migrationsDirectory = join(directory, "migrations");
  mkdirSync(migrationsDirectory);
  writeFileSync(
    join(migrationsDirectory, "001_initial.sql"),
    "CREATE TABLE downgrade_test (id INTEGER PRIMARY KEY);",
  );

  const database = openDatabase(join(directory, "data"), migrationsDirectory);
  database.pragma("user_version = 99");
  database.close();

  assert.throws(
    () => openDatabase(join(directory, "data"), migrationsDirectory),
    /Unsupported downgrade/,
  );
  rmSync(directory, { recursive: true, force: true });
});
