import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

interface AppliedMigration {
  version: number;
  name: string;
  checksum: string;
}

export function getDatabasePath(dataDirectory: string): string {
  return resolve(dataDirectory, "ha-dash.sqlite");
}

export function getMigrationsDirectory(): string {
  const sourceDirectory = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(sourceDirectory, "../../migrations"),
    resolve(sourceDirectory, "../migrations"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error("Migration directory was not found");
}

function loadMigrations(directory: string): Migration[] {
  if (!existsSync(directory)) throw new Error(`Migration directory does not exist: ${directory}`);

  return readdirSync(directory)
    .filter((fileName) => /^\d{3}_.+\.sql$/.test(fileName))
    .sort()
    .map((fileName) => {
      const match = /^(\d{3})_(.+)\.sql$/.exec(fileName);
      if (!match) throw new Error(`Invalid migration file name: ${fileName}`);
      const sql = readFileSync(join(directory, fileName), "utf8");
      return {
        version: Number(match[1]),
        name: fileName,
        sql,
        checksum: createHash("sha256").update(sql).digest("hex"),
      };
    });
}

function currentAppliedMigrations(database: Database.Database): AppliedMigration[] {
  return database
    .prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version")
    .all() as AppliedMigration[];
}

export function openDatabase(
  dataDirectory: string,
  migrationsDirectory: string = getMigrationsDirectory(),
): Database.Database {
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const databasePath = getDatabasePath(dataDirectory);
  const database = new Database(databasePath);

  try {
    chmodSync(databasePath, 0o600);
    database.pragma("journal_mode = WAL");
    database.pragma("synchronous = NORMAL");
    database.pragma("foreign_keys = ON");
    database.pragma("busy_timeout = 5000");

    database.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);

    const migrations = loadMigrations(migrationsDirectory);
    if (migrations.length === 0) throw new Error("No numbered SQL migrations were found");
    const latestMigration = migrations.at(-1);
    if (!latestMigration) throw new Error("No numbered SQL migrations were found");

    let schemaVersion = database.pragma("user_version", { simple: true }) as number;
    if (schemaVersion > latestMigration.version) {
      throw new Error(
        `Unsupported downgrade: database schema version ${schemaVersion} is newer than application migration ${latestMigration.version}`,
      );
    }

    let applied = currentAppliedMigrations(database);
    if (applied.length === 0 && schemaVersion > 0) {
      const bootstrap = migrations.filter((migration) => migration.version <= schemaVersion);
      const bootstrapTransaction = database.transaction(() => {
        for (const migration of bootstrap) {
          database
            .prepare("INSERT OR IGNORE INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)")
            .run(migration.version, migration.name, migration.checksum);
        }
      });
      bootstrapTransaction();
      applied = currentAppliedMigrations(database);
    }

    const latestApplied = applied.at(-1);
    if (latestApplied && latestApplied.version > latestMigration.version) {
      throw new Error(
        `Unsupported downgrade: migration ${latestApplied.version} has been applied, latest application migration is ${latestMigration.version}`,
      );
    }

    for (const appliedMigration of applied) {
      const migration = migrations.find((candidate) => candidate.version === appliedMigration.version);
      if (!migration) {
        throw new Error(`Applied migration ${appliedMigration.version} is missing from the application`);
      }
      if (migration.checksum !== appliedMigration.checksum) {
        throw new Error(`Applied migration ${migration.name} checksum does not match`);
      }
      if (migration.name !== appliedMigration.name) {
        throw new Error(`Applied migration ${appliedMigration.version} name does not match ${migration.name}`);
      }
    }

    if (applied.length > 0 && latestApplied && schemaVersion < latestApplied.version) {
      throw new Error(
        `Database migration state is inconsistent: user_version=${schemaVersion}, latest migration=${latestApplied.version}`,
      );
    }

    for (const migration of migrations.filter((candidate) => candidate.version > schemaVersion)) {
      if (migration.version !== schemaVersion + 1) {
        throw new Error(
          `Migration sequence is invalid: expected ${schemaVersion + 1}, received ${migration.version}`,
        );
      }

      const migrationTransaction = database.transaction(() => {
        database.exec(migration.sql);
        database
          .prepare("INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, migration.checksum);
        database.pragma(`user_version = ${migration.version}`);
      });
      migrationTransaction();
      schemaVersion = migration.version;
    }
  } catch (error) {
    database.close();
    throw error;
  }

  return database;
}
