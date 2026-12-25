import { mkdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function activateVersion({
  currentPath,
  candidatePath,
  dataDirectory,
  backupRoot,
  configDirectory,
  now = new Date(),
  operations,
}) {
  const timestamp = now.toISOString().replaceAll(":", "-");
  const backupDirectory = join(backupRoot, timestamp);
  const statusPath = join(dataDirectory, "update-status.json");
  const previousTarget = await operations.readCurrentTarget(currentPath);

  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
  await operations.stopService();
  try {
    await operations.backupDatabase(join(backupDirectory, "ha-dash.sqlite"));
    await operations.backupConfiguration(configDirectory, join(backupDirectory, "etc-ha-dash"));
    await operations.atomicSwitch(currentPath, candidatePath);
    await operations.startService();

    if (await operations.waitForHealth()) {
      await writeStatus(statusPath, {
        status: "updated",
        version: candidatePath,
        previousVersion: previousTarget,
        updatedAt: now.toISOString(),
        backupDirectory,
      }, operations);
      return { status: "updated", backupDirectory, previousTarget };
    }

    throw new Error("New version did not become healthy before the startup deadline");
  } catch (error) {
    await operations.stopService().catch(() => undefined);
    try {
      if (previousTarget) {
        await operations.atomicSwitch(currentPath, previousTarget);
        await operations.restoreDatabase(join(backupDirectory, "ha-dash.sqlite"));
        await operations.startService();
        if (!(await operations.waitForHealth())) {
          throw new Error("Previous version did not become healthy after rollback");
        }
      } else {
        await operations.removeCurrent(currentPath);
      }
    } catch (rollbackError) {
      await writeStatus(statusPath, {
        status: "rollback-failed",
        version: candidatePath,
        previousVersion: previousTarget,
        updatedAt: now.toISOString(),
        backupDirectory,
        error: String(error),
        rollbackError: String(rollbackError),
      }, operations);
      throw new AggregateError([error, rollbackError], "Update and rollback both failed");
    }

    await writeStatus(statusPath, {
      status: "rolled-back",
      version: candidatePath,
      previousVersion: previousTarget,
      updatedAt: now.toISOString(),
      backupDirectory,
      error: String(error),
    }, operations);
    throw error;
  }
}

export async function writeStatus(path, status, operations = {}) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporaryPath = `${path}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, path);
  await operations.setStatusOwnership?.(path);
  operations.log?.(`Update status: ${status.status}`);
}
