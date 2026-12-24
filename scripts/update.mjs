#!/usr/bin/env node
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import {
  access,
  chmod,
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { activateVersion } from "./update-transaction.mjs";

const execFile = promisify(execFileCallback);
const root = resolve(process.env.HA_DASH_INSTALL_ROOT ?? "/opt/ha-dash");
const dataDirectory = resolve(process.env.DATA_DIR ?? "/var/lib/ha-dash");
const configDirectory = resolve(process.env.HA_DASH_CONFIG_DIR ?? "/etc/ha-dash");
const backupRoot = resolve(process.env.HA_DASH_BACKUP_DIR ?? "/var/backups/ha-dash");
const currentPath = join(root, "current");
const versionsDirectory = join(root, "versions");
const stagingDirectory = join(root, "staging");
const updateConfigPath = resolve(process.env.HA_DASH_UPDATE_CONFIG ?? join(configDirectory, "update.conf"));
const githubTokenPath = resolve(process.env.GITHUB_TOKEN_FILE ?? join(configDirectory, "github-token"));
const healthUrl = process.env.HA_DASH_HEALTH_URL ?? "http://127.0.0.1:3001/api/health";
const serviceName = process.env.HA_DASH_SERVICE_NAME ?? "ha-dash.service";
const askpassPath = resolve(process.env.GIT_ASKPASS_PATH ?? "/usr/local/lib/ha-dash/git-askpass");
const runningUnderTests = process.env.HA_DASH_UPDATE_TEST_MODE === "1";

function log(message) {
  console.log(`[ha-dash-update] ${message}`);
}

function parseConfig(text) {
  const values = {};
  for (const [lineNumber, rawLine] of text.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Z_]+)=([A-Za-z0-9_.\/-]+)$/.exec(line);
    if (!match) throw new Error(`Invalid update.conf entry on line ${lineNumber + 1}`);
    values[match[1]] = match[2];
  }
  return values;
}

async function loadConfiguration() {
  let text = "";
  try {
    text = await readFile(updateConfigPath, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const fileConfig = parseConfig(text);
  const configuration = {
    repository: process.env.GITHUB_REPOSITORY ?? fileConfig.GITHUB_REPOSITORY ?? "devninja-sudo/ha-dash",
    channel: process.env.UPDATE_CHANNEL ?? fileConfig.UPDATE_CHANNEL ?? "branch",
    branch: process.env.UPDATE_BRANCH ?? fileConfig.UPDATE_BRANCH ?? "main",
  };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(configuration.repository)) {
    throw new Error("GITHUB_REPOSITORY must use owner/repository format");
  }
  if (!["branch", "release"].includes(configuration.channel)) {
    throw new Error("UPDATE_CHANNEL must be branch or release");
  }
  if (!/^[A-Za-z0-9_.\/-]+$/.test(configuration.branch) || configuration.branch.includes("..")) {
    throw new Error("UPDATE_BRANCH contains unsupported characters");
  }
  return configuration;
}

async function loadToken() {
  try {
    const tokenInfo = await lstat(githubTokenPath);
    if ((tokenInfo.mode & 0o077) !== 0) {
      throw new Error("GitHub token file permissions must be 0600 or stricter");
    }
    return (await readFile(githubTokenPath, "utf8")).trim();
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

async function gitEnvironment() {
  const token = await loadToken();
  if (!token) return { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  return {
    ...process.env,
    GIT_ASKPASS: askpassPath,
    GIT_TERMINAL_PROMPT: "0",
  };
}

async function getGitHubHeaders(token) {
  return {
    accept: "application/vnd.github+json",
    "user-agent": "ha-dash-updater",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function resolveTarget(configuration, token) {
  const repositoryUrl = `https://github.com/${configuration.repository}.git`;
  const headers = await getGitHubHeaders(token);
  let ref;
  let refspec;

  if (configuration.channel === "release") {
    const response = await fetch(
      `https://api.github.com/repos/${configuration.repository}/releases/latest`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    if (!response.ok) throw new Error(`GitHub latest release request failed: HTTP ${response.status}`);
    const release = await response.json();
    if (release.draft || release.prerelease || typeof release.tag_name !== "string") {
      throw new Error("GitHub returned an invalid or non-stable release");
    }
    ref = release.tag_name;
    refspec = `refs/tags/${ref}`;
  } else {
    ref = configuration.branch;
    refspec = `refs/heads/${ref}`;
  }
  if (!/^[A-Za-z0-9_.\/-]+$/.test(ref) || ref.includes("..")) {
    throw new Error("Resolved Git reference contains unsupported characters");
  }

  const { stdout } = await execFile("git", ["ls-remote", "--refs", repositoryUrl, refspec], {
    env: await gitEnvironment(),
    timeout: 30_000,
  });
  const revision = stdout.trim().split(/\s+/)[0];
  if (!/^[0-9a-f]{40,64}$/i.test(revision ?? "")) {
    throw new Error(`Could not resolve ${refspec} in ${configuration.repository}`);
  }
  return { repositoryUrl, ref, revision };
}

async function isCurrentRevision(revision) {
  try {
    const currentRealPath = await realpath(currentPath);
    const recorded = (await readFile(join(currentRealPath, ".ha-dash-revision"), "utf8")).trim();
    return recorded === revision;
  } catch {
    return false;
  }
}

async function prepareVersion(target) {
  await mkdir(stagingDirectory, { recursive: true, mode: 0o755 });
  await mkdir(versionsDirectory, { recursive: true, mode: 0o755 });
  const temporaryDirectory = await mkdtemp(join(stagingDirectory, "build-"));
  const candidatePath = join(versionsDirectory, `${target.ref.replaceAll("/", "-")}-${target.revision.slice(0, 12)}`);
  try {
    try {
      await access(candidatePath);
      const existingRevision = (await readFile(join(candidatePath, ".ha-dash-revision"), "utf8")).trim();
      if (existingRevision === target.revision) {
        await rm(temporaryDirectory, { recursive: true, force: true });
        return candidatePath;
      }
      throw new Error(`Version directory already exists with unexpected revision: ${candidatePath}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }

    await execFile("git", [
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--branch",
      target.ref,
      target.repositoryUrl,
      temporaryDirectory,
    ], {
      env: await gitEnvironment(),
      timeout: 180_000,
    });
    await execFile("chown", ["-R", "ha-dash-build:ha-dash-build", temporaryDirectory]);
    const npmCache = join(temporaryDirectory, ".npm-cache");
    const npmHome = join(temporaryDirectory, ".home");
    await mkdir(npmHome, { mode: 0o700 });
    await execFile("chown", ["ha-dash-build:ha-dash-build", npmHome]);
    const unprivilegedEnvironment = [
      "env",
      `PATH=${process.env.PATH ?? "/usr/bin:/bin"}`,
      `HOME=${npmHome}`,
      "npm_config_jobs=1",
    ];
    await execFile("runuser", [
      "-u",
      "ha-dash-build",
      "--",
      ...unprivilegedEnvironment,
      "npm",
      "ci",
      "--cache",
      npmCache,
    ], { cwd: temporaryDirectory, timeout: 600_000 });
    await execFile("runuser", [
      "-u",
      "ha-dash-build",
      "--",
      ...unprivilegedEnvironment,
      "npm",
      "run",
      "build",
    ], { cwd: temporaryDirectory, timeout: 600_000 });
    await execFile("runuser", [
      "-u",
      "ha-dash-build",
      "--",
      ...unprivilegedEnvironment,
      "npm",
      "prune",
      "--omit=dev",
    ], { cwd: temporaryDirectory, timeout: 300_000 });

    await writeFile(join(temporaryDirectory, ".ha-dash-revision"), `${target.revision}\n`, { mode: 0o644 });
    await chmod(join(temporaryDirectory, "scripts/kiosk.sh"), 0o755);
    await rm(npmCache, { recursive: true, force: true });
    await rm(npmHome, { recursive: true, force: true });
    await execFile("chown", ["-R", "root:ha-dash", temporaryDirectory]);
    await rm(join(temporaryDirectory, ".git"), { recursive: true, force: true });
    await rename(temporaryDirectory, candidatePath);
    log(`Prepared ${target.ref} (${target.revision.slice(0, 12)}) at ${candidatePath}`);
    return candidatePath;
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
}

async function atomicSwitch(path, target) {
  const temporaryLink = `${path}.next-${process.pid}`;
  await rm(temporaryLink, { force: true });
  await symlink(target, temporaryLink, "dir");
  await rename(temporaryLink, path);
}

async function readCurrentTarget(path) {
  try {
    return await readlink(path);
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
}

async function backupDatabase(destination) {
  const source = join(dataDirectory, "ha-dash.sqlite");
  try {
    await access(source);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
  await execFile("sqlite3", [source, `.backup ${destination}`]);
  const { stdout } = await execFile("sqlite3", [destination, "PRAGMA quick_check;"]);
  if (stdout.trim() !== "ok") throw new Error(`SQLite backup integrity check failed: ${stdout.trim()}`);
  await chmod(destination, 0o600);
}

async function backupConfiguration(source, destination) {
  try {
    await access(source);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  await cp(source, destination, { recursive: true, preserveTimestamps: true });
  await cp(join(dataDirectory, "connections.json"), join(destination, "connections.json"), { preserveTimestamps: true }).catch(
    (error) => {
      if (error?.code !== "ENOENT") throw error;
    },
  );
}

async function restoreDatabase(source) {
  const destination = join(dataDirectory, "ha-dash.sqlite");
  try {
    await access(source);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  await rm(`${destination}-wal`, { force: true });
  await rm(`${destination}-shm`, { force: true });
  await copyFile(source, destination);
  await chmod(destination, 0o600);
  await execFile("chown", ["ha-dash:ha-dash", destination]);
}

async function waitForHealth() {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const body = await response.json();
        if (body.status === "ok" && body.database === "ready") return true;
      }
    } catch {
      // Service may still be restarting or applying database migrations.
    }
    await sleep(1000);
  }
  return false;
}

async function writeStatus(path, status) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporaryPath = `${path}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, path);
  await execFile("chown", ["ha-dash:ha-dash", path]);
}

async function systemctl(action) {
  await execFile("systemctl", [action, serviceName], { timeout: 60_000 });
}

async function ensureRequestUnit() {
  // Installations created before the manual "check now" button lack the path unit.
  const unit = "/etc/systemd/system/ha-dash-update.path";
  try {
    await access(unit);
    return;
  } catch {
    // Not installed yet.
  }
  try {
    await copyFile(join(currentPath, "deploy/systemd/ha-dash-update.path"), unit);
    await execFile("systemctl", ["daemon-reload"]);
    await execFile("systemctl", ["enable", "--now", "ha-dash-update.path"]);
    log("Installed manual update trigger");
  } catch (error) {
    log(`Could not install manual update trigger: ${String(error)}`);
  }
}

async function main() {
  if (!runningUnderTests && process.getuid?.() !== 0) {
    throw new Error("The system update service must run as root");
  }
  await rm(join(dataDirectory, "update-request"), { force: true });
  if (!runningUnderTests) {
    await writeStatus(join(dataDirectory, "update-status.json"), {
      status: "checking",
      startedAt: new Date().toISOString(),
    });
  }
  const configuration = await loadConfiguration();
  const token = await loadToken();
  const target = await resolveTarget(configuration, token);
  log(`Resolved ${configuration.repository} ${configuration.channel} ${target.ref} to ${target.revision}`);
  if (await isCurrentRevision(target.revision)) {
    log("Installed version is already current");
    if (!runningUnderTests) await ensureRequestUnit();
    await writeStatus(join(dataDirectory, "update-status.json"), {
      status: "up-to-date",
      version: target.revision,
      checkedAt: new Date().toISOString(),
    });
    return;
  }

  if (!runningUnderTests) {
    await writeStatus(join(dataDirectory, "update-status.json"), { status: "updating", startedAt: new Date().toISOString() });
  }
  const candidatePath = await prepareVersion(target);
  const operations = {
    readCurrentTarget,
    stopService: () => systemctl("stop"),
    startService: () => systemctl("start"),
    backupDatabase,
    backupConfiguration,
    restoreDatabase,
    atomicSwitch,
    removeCurrent: (path) => rm(path, { force: true }),
    waitForHealth,
    setStatusOwnership: (path) => execFile("chown", ["ha-dash:ha-dash", path]),
    log,
  };
  await activateVersion({
    currentPath,
    candidatePath,
    dataDirectory,
    backupRoot,
    configDirectory,
    operations,
  });
  log("Update completed successfully");
  if (!runningUnderTests) await ensureRequestUnit();
}

main().catch((error) => {
  console.error("[ha-dash-update] Update failed", error);
  if (!runningUnderTests) {
    void writeStatus(join(dataDirectory, "update-status.json"), {
      status: "failed",
      updatedAt: new Date().toISOString(),
      error: String(error),
    }).catch((statusError) => {
      console.error("[ha-dash-update] Could not write update status", statusError);
    });
  }
  process.exitCode = 1;
});
