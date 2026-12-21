import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { activateVersion } from "./update-transaction.mjs";

function createOperations(initialTarget, healthResults) {
  const calls = [];
  let activeTarget = initialTarget;
  return {
    calls,
    operations: {
      readCurrentTarget: async () => activeTarget,
      stopService: async () => calls.push("stop"),
      startService: async () => calls.push("start"),
      backupDatabase: async (path) => calls.push(`backup-db:${path}`),
      backupConfiguration: async (_source, destination) => calls.push(`backup-config:${destination}`),
      restoreDatabase: async (path) => calls.push(`restore-db:${path}`),
      atomicSwitch: async (_path, target) => {
        activeTarget = target;
        calls.push(`switch:${target}`);
      },
      removeCurrent: async () => {
        activeTarget = "";
        calls.push("remove");
      },
      waitForHealth: async () => {
        calls.push("health");
        return healthResults.shift() ?? false;
      },
      setStatusOwnership: async () => calls.push("status-owner"),
      log: (message) => calls.push(message),
    },
    getActiveTarget: () => activeTarget,
  };
}

test("activates a healthy version after database and config backups", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ha-dash-update-ok-"));
  const { calls, operations, getActiveTarget } = createOperations("/opt/ha-dash/versions/old", [true]);

  try {
    const result = await activateVersion({
      currentPath: join(directory, "current"),
      candidatePath: "/opt/ha-dash/versions/new",
      dataDirectory: join(directory, "data"),
      backupRoot: join(directory, "backups"),
      configDirectory: join(directory, "etc"),
      now: new Date("2026-01-02T03:04:05.000Z"),
      operations,
    });

    assert.equal(result.status, "updated");
    assert.equal(getActiveTarget(), "/opt/ha-dash/versions/new");
    assert.ok(calls.some((call) => call.startsWith("backup-db:")));
    assert.ok(calls.some((call) => call.startsWith("backup-config:")));
    assert.equal(JSON.parse(await readFile(join(directory, "data/update-status.json"), "utf8")).status, "updated");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("restores the previous version and database after unhealthy activation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ha-dash-update-rollback-"));
  const previous = "/opt/ha-dash/versions/old";
  const { calls, operations, getActiveTarget } = createOperations(previous, [false, true]);

  try {
    await assert.rejects(
      activateVersion({
        currentPath: join(directory, "current"),
        candidatePath: "/opt/ha-dash/versions/new",
        dataDirectory: join(directory, "data"),
        backupRoot: join(directory, "backups"),
        configDirectory: join(directory, "etc"),
        now: new Date("2026-01-02T03:04:05.000Z"),
        operations,
      }),
      /did not become healthy/,
    );

    assert.equal(getActiveTarget(), previous);
    assert.ok(calls.some((call) => call.startsWith("restore-db:")));
    assert.equal(JSON.parse(await readFile(join(directory, "data/update-status.json"), "utf8")).status, "rolled-back");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
