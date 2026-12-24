import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  normalizeHomeAssistantUrl,
  normalizeVictoriaMetricsUrl,
  type HomeAssistantServerConfig,
  type ServerConfig,
  type VictoriaMetricsConfig,
} from "./config.js";

export class ConnectionSettingsError extends Error {}

const storedSchema = z.object({
  homeAssistant: z.object({ url: z.string(), token: z.string().min(1) }).optional(),
  victoriaMetrics: z.object({ url: z.string(), bearerToken: z.string().min(1).optional() }).optional(),
});
type Stored = z.infer<typeof storedSchema>;

const secret = z.string().trim().min(1).max(4096);
export const connectionUpdateSchema = z.object({
  homeAssistant: z.object({ url: z.string().trim().min(1).max(512), token: secret.optional() }).nullable().optional(),
  victoriaMetrics: z.object({
    url: z.string().trim().min(1).max(512),
    bearerToken: secret.optional(),
    clearToken: z.boolean().optional(),
  }).nullable().optional(),
}).strict();
export type ConnectionUpdate = z.infer<typeof connectionUpdateSchema>;

export interface ConnectionSettingsView {
  homeAssistant: { url: string | null; tokenSet: boolean; source: "ui" | "env" | "none" };
  victoriaMetrics: { url: string | null; tokenSet: boolean; source: "ui" | "env" | "none" };
}

function withoutCredentials(url: string, normalize: (value: string) => string | undefined, label: string): string {
  let normalized: string | undefined;
  try {
    normalized = normalize(url);
  } catch {
    throw new ConnectionSettingsError(`${label}: ungültige Adresse`);
  }
  if (!normalized) throw new ConnectionSettingsError(`${label}: Adresse fehlt`);
  const parsed = new URL(normalized);
  if (parsed.username || parsed.password) {
    throw new ConnectionSettingsError(`${label}: Adresse darf keine Zugangsdaten enthalten`);
  }
  return normalized;
}

/**
 * UI-managed connection settings. Secrets live only in a 0600 file inside DATA_DIR,
 * never in SQLite, and are never returned by the API. UI values override environment values.
 */
export class ConnectionSettings {
  private readonly path: string;
  private stored: Stored = {};

  constructor(private readonly base: ServerConfig) {
    this.path = join(base.dataDirectory, "connections.json");
    if (existsSync(this.path)) {
      try {
        this.stored = storedSchema.parse(JSON.parse(readFileSync(this.path, "utf8")));
      } catch {
        console.warn("Ignoring unreadable connection settings file");
      }
    }
  }

  homeAssistantConfig(): HomeAssistantServerConfig {
    const stored = this.stored.homeAssistant;
    return stored ? { ...this.base.homeAssistant, url: stored.url, token: stored.token } : this.base.homeAssistant;
  }

  victoriaMetricsConfig(): VictoriaMetricsConfig {
    const stored = this.stored.victoriaMetrics;
    return stored ? { ...this.base.victoriaMetrics, url: stored.url, bearerToken: stored.bearerToken } : this.base.victoriaMetrics;
  }

  describe(): ConnectionSettingsView {
    const ha = this.homeAssistantConfig();
    const vm = this.victoriaMetricsConfig();
    const source = (stored: unknown, url: string | undefined) => stored ? "ui" as const : url ? "env" as const : "none" as const;
    return {
      homeAssistant: { url: ha.url ?? null, tokenSet: Boolean(ha.token), source: source(this.stored.homeAssistant, ha.url) },
      victoriaMetrics: { url: vm.url ?? null, tokenSet: Boolean(vm.bearerToken), source: source(this.stored.victoriaMetrics, vm.url) },
    };
  }

  update(input: ConnectionUpdate): void {
    const next: Stored = { ...this.stored };
    if (input.homeAssistant === null) delete next.homeAssistant;
    else if (input.homeAssistant) {
      const url = withoutCredentials(input.homeAssistant.url, normalizeHomeAssistantUrl, "Home Assistant");
      const previous = this.stored.homeAssistant;
      const token = input.homeAssistant.token ?? (previous?.url === url ? previous.token : undefined);
      if (!token) throw new ConnectionSettingsError("Home Assistant: Zugriffstoken fehlt");
      next.homeAssistant = { url, token };
    }
    if (input.victoriaMetrics === null) delete next.victoriaMetrics;
    else if (input.victoriaMetrics) {
      const url = withoutCredentials(input.victoriaMetrics.url, normalizeVictoriaMetricsUrl, "VictoriaMetrics");
      const previous = this.stored.victoriaMetrics;
      const bearerToken = input.victoriaMetrics.clearToken ? undefined
        : input.victoriaMetrics.bearerToken ?? (previous?.url === url ? previous.bearerToken : undefined);
      next.victoriaMetrics = { url, ...(bearerToken ? { bearerToken } : {}) };
    }
    this.write(next);
    this.stored = next;
  }

  private write(value: Stored): void {
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, this.path);
  }
}
