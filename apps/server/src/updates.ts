import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const STATUSES = ["checking", "updating", "up-to-date", "updated", "failed", "rolled-back", "rollback-failed"] as const;
type UpdateState = (typeof STATUSES)[number];

export interface UpdateInfo {
  supported: boolean;
  version: string | null;
  status: UpdateState | "unknown";
  at: string | null;
  failed: boolean;
}

/** Reads update state written by the root updater and asks it to run via a request file. */
export class UpdateService {
  constructor(
    private readonly dataDirectory: string,
    private readonly repositoryRoot: string,
    private readonly supported: boolean,
  ) {}

  describe(): UpdateInfo {
    let version: string | null = null;
    try {
      const revision = readFileSync(join(this.repositoryRoot, ".ha-dash-revision"), "utf8").trim();
      if (/^[0-9a-f]{40,64}$/i.test(revision)) version = revision.slice(0, 7);
    } catch {
      // Development checkouts have no revision marker.
    }
    let status: UpdateInfo["status"] = "unknown";
    let at: string | null = null;
    try {
      const raw = JSON.parse(readFileSync(join(this.dataDirectory, "update-status.json"), "utf8")) as Record<string, unknown>;
      if (typeof raw.status === "string" && (STATUSES as readonly string[]).includes(raw.status)) status = raw.status as UpdateState;
      const timestamp = raw.checkedAt ?? raw.updatedAt ?? raw.startedAt;
      if (typeof timestamp === "string" && !Number.isNaN(Date.parse(timestamp))) at = new Date(timestamp).toISOString();
    } catch {
      // No update has run yet.
    }
    return { supported: this.supported, version, status, at, failed: status === "failed" || status === "rolled-back" || status === "rollback-failed" };
  }

  requestCheck(): void {
    if (!this.supported) throw new Error("Updates are only available on a production installation");
    const path = join(this.dataDirectory, "update-request");
    if (existsSync(path)) return;
    writeFileSync(path, "", { mode: 0o600 });
  }
}
