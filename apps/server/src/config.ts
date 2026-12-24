import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface ServerConfig {
  host: string;
  port: number;
  dataDirectory: string;
  databasePath: string;
  webDirectory: string;
  mode: "development" | "production";
  homeAssistant: HomeAssistantServerConfig;
  victoriaMetrics: VictoriaMetricsConfig;
}

export interface VictoriaMetricsConfig {
  url?: string | undefined;
  bearerToken?: string | undefined;
  timeoutMs: number;
  maxConcurrent: number;
  maxRangeMs: number;
  minStepSeconds: number;
  maxSamples: number;
  maxSeries: number;
  maxResponseBytes: number;
  cacheTtlMs: number;
  instantCacheTtlMs: number;
  cacheMaxBytes: number;
}

export interface ConfigOptions {
  repositoryRoot?: string;
}

export interface HomeAssistantServerConfig {
  url?: string | undefined;
  token?: string | undefined;
  tokenFile: string;
  connectionTimeoutMs: number;
  reconnectBaseMs: number;
  reconnectMaxMs: number;
  reconnectJitterMs: number;
  reconnectMaxAttempts: number;
}

function positiveInteger(value: string | undefined, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error("A numeric configuration value is outside the allowed range");
  }
  return parsed;
}

function readHomeAssistantToken(environment: NodeJS.ProcessEnv, tokenFile: string): string | undefined {
  const environmentToken = environment.HA_ACCESS_TOKEN ?? environment.HA_TOKEN;
  if (environmentToken?.trim()) return environmentToken.trim();
  if (!existsSync(tokenFile)) return undefined;
  const fileStats = statSync(tokenFile);
  if (!fileStats.isFile() || (fileStats.mode & 0o077) !== 0) {
    throw new Error("HA token file must be a regular file with permissions 0600 or stricter");
  }

  const token = readFileSync(tokenFile, "utf8").trim();
  if (!token) throw new Error("HA token file is empty");
  return token;
}

export function normalizeHomeAssistantUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  const url = new URL(value.trim());
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new Error("HA_WEBSOCKET_URL must use ws:// or wss://");
  }
  return url.toString();
}

export function normalizeVictoriaMetricsUrl(value: string | undefined): string | undefined {
  if (!value?.trim()) return undefined;
  const url = new URL(value.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("VM_URL must be an HTTP(S) base URL without credentials, query, or fragment");
  }
  return url.toString().replace(/\/+$/, "");
}

export function findRepositoryRoot(startDirectory: string = process.cwd(), fallbackDirectory?: string): string {
  let current = resolve(startDirectory);

  while (true) {
    const packagePath = join(current, "package.json");
    if (existsSync(packagePath)) {
      try {
        const packageJson = JSON.parse(readFileSync(packagePath, "utf8")) as { workspaces?: unknown };
        if (Array.isArray(packageJson.workspaces)) return current;
      } catch {
        // Continue upward if package.json is unreadable or malformed.
      }
    }

    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  if (fallbackDirectory) return resolve(fallbackDirectory);
  return resolve(startDirectory);
}

export function resolveRepositoryRoot(options: ConfigOptions = {}): string {
  if (options.repositoryRoot) return resolve(options.repositoryRoot);

  const sourceDirectory = dirname(fileURLToPath(import.meta.url));
  return findRepositoryRoot(process.cwd(), sourceDirectory);
}

export function resolveDataDirectory(
  environment: NodeJS.ProcessEnv,
  options: ConfigOptions = {},
): { dataDirectory: string; mode: "development" | "production" } {
  const explicitDataDirectory = environment.DATA_DIR?.trim();
  const repositoryRoot = resolveRepositoryRoot(options);
  const mode =
    environment.HA_DASH_MODE === "production" || environment.NODE_ENV === "production"
      ? "production"
      : "development";

  if (explicitDataDirectory) {
    return {
      dataDirectory: resolve(explicitDataDirectory.startsWith("/") ? explicitDataDirectory : join(repositoryRoot, explicitDataDirectory)),
      mode,
    };
  }

  return {
    dataDirectory: mode === "production" ? "/var/lib/ha-dash" : join(repositoryRoot, "data"),
    mode,
  };
}

export function loadConfig(
  environment: NodeJS.ProcessEnv = process.env,
  options: ConfigOptions = {},
): ServerConfig {
  const port = Number(environment.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const resolvedData = resolveDataDirectory(environment, options);
  const databasePath = resolve(resolvedData.dataDirectory, "ha-dash.sqlite");
  const repositoryRoot = resolveRepositoryRoot(options);
  const webDirectory = resolve(environment.WEB_ROOT ?? join(repositoryRoot, "apps/web/dist"));
  const tokenFile = resolve(
    environment.HA_TOKEN_FILE ??
      (resolvedData.mode === "production" ? "/etc/ha-dash/ha-token" : join(repositoryRoot, "data/ha-token")),
  );
  const homeAssistantUrl = normalizeHomeAssistantUrl(
    environment.HA_WEBSOCKET_URL ?? environment.HA_URL ?? environment.HA_WS_URL,
  );
  const homeAssistantToken = readHomeAssistantToken(environment, tokenFile);
  if ((homeAssistantUrl && !homeAssistantToken) || (!homeAssistantUrl && homeAssistantToken)) {
    throw new Error("Home Assistant URL and access token must both be configured");
  }

  const victoriaMetricsUrl = normalizeVictoriaMetricsUrl(environment.VM_URL);
  const vmToken = environment.VM_BEARER_TOKEN?.trim() || undefined;
  if (vmToken && !victoriaMetricsUrl) throw new Error("VM_BEARER_TOKEN requires VM_URL");

  return {
    host: environment.HOST ?? "0.0.0.0",
    port,
    dataDirectory: resolvedData.dataDirectory,
    databasePath,
    webDirectory,
    mode: resolvedData.mode,
    victoriaMetrics: {
      url: victoriaMetricsUrl,
      bearerToken: vmToken,
      timeoutMs: positiveInteger(environment.VM_TIMEOUT_MS, 10_000, 120_000),
      maxConcurrent: positiveInteger(environment.VM_MAX_CONCURRENT, 4, 64),
      maxRangeMs: positiveInteger(environment.VM_MAX_RANGE_MS, 31 * 86400_000, 366 * 86400_000),
      minStepSeconds: positiveInteger(environment.VM_MIN_STEP_SECONDS, 1, 86400),
      maxSamples: positiveInteger(environment.VM_MAX_SAMPLES, 10000, 100000),
      maxSeries: positiveInteger(environment.VM_MAX_SERIES, 1000, 10000),
      maxResponseBytes: positiveInteger(environment.VM_MAX_RESPONSE_BYTES, 1024 * 1024, 10 * 1024 * 1024),
      cacheTtlMs: positiveInteger(environment.VM_CACHE_TTL_MS, 60_000, 31 * 86400_000),
      instantCacheTtlMs: positiveInteger(environment.VM_INSTANT_CACHE_TTL_MS, 60_000, 31 * 86400_000),
      cacheMaxBytes: positiveInteger(environment.VM_CACHE_MAX_BYTES, 32 * 1024 * 1024, 1024 * 1024 * 1024),
    },
    homeAssistant: {
      url: homeAssistantUrl,
      token: homeAssistantToken,
      tokenFile,
      connectionTimeoutMs: positiveInteger(environment.HA_CONNECTION_TIMEOUT_MS, 10_000, 120_000),
      reconnectBaseMs: positiveInteger(environment.HA_RECONNECT_BASE_MS, 500, 60_000),
      reconnectMaxMs: positiveInteger(environment.HA_RECONNECT_MAX_MS, 30_000, 300_000),
      reconnectJitterMs: positiveInteger(environment.HA_RECONNECT_JITTER_MS, 500, 10_000),
      reconnectMaxAttempts: Number.isInteger(Number(environment.HA_RECONNECT_MAX_ATTEMPTS ?? 0))
        ? Math.max(0, Math.min(Number(environment.HA_RECONNECT_MAX_ATTEMPTS ?? 0), 1000))
        : 0,
    },
  };
}
