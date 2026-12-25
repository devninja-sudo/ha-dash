import WebSocket, { type RawData } from "ws";
import { z } from "zod";
import type { EntityState, HomeAssistantDataSource } from "../data-sources/contracts.js";
import type { HomeAssistantServerConfig } from "../config.js";
import { HomeAssistantStateStore } from "./state-store.js";

export type HomeAssistantConnectionStatus =
  | "disabled"
  | "connecting"
  | "authenticating"
  | "snapshotting"
  | "connected"
  | "connection_error"
  | "auth_error"
  | "timeout"
  | "disconnected";

export interface HomeAssistantStatus {
  status: HomeAssistantConnectionStatus;
  detail?: string;
}

const haContextSchema = z.object({
  id: z.string().optional(),
}).passthrough();

const haStateSchema = z.object({
  entity_id: z.string().min(1),
  state: z.string(),
  attributes: z.record(z.string(), z.unknown()).default({}),
  last_changed: z.string().default(""),
  last_updated: z.string().default(""),
  context: haContextSchema.optional(),
}).passthrough();

const haMessageSchema = z.object({
  type: z.string().optional(),
  id: z.number().optional(),
  success: z.boolean().optional(),
  result: z.unknown().optional(),
  event: z.unknown().optional(),
}).passthrough();

export function normalizeHomeAssistantState(raw: unknown): EntityState {
  const state = haStateSchema.parse(raw);
  return {
    entityId: state.entity_id,
    state: state.state,
    attributes: state.attributes,
    lastChanged: state.last_changed,
    lastUpdated: state.last_updated,
    contextId: state.context?.id ?? null,
  };
}

export class HomeAssistantWebSocketClient implements HomeAssistantDataSource {
  private socket: WebSocket | undefined;
  private reconnectTimer: NodeJS.Timeout | undefined;
  private connectionTimer: NodeJS.Timeout | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private authenticated = false;
  private reconnectAttempt = 0;
  private nextRequestId = 1;
  private nextServiceId = 1_000_000;
  private readonly pendingServices = new Map<number, { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private readonly pendingRegistry = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private areaCache: { at: number; value: Record<string, string> } | undefined;
  private status: HomeAssistantStatus = { status: "disconnected" };
  private readonly statusListeners = new Set<(status: HomeAssistantStatus) => void>();

  constructor(
    private config: HomeAssistantServerConfig,
    private readonly store: HomeAssistantStateStore,
  ) {}

  subscribeStatus(listener: (status: HomeAssistantStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  getStatus(): HomeAssistantStatus {
    return this.status;
  }

  async getEntities(): Promise<EntityState[]> {
    return Object.values(this.store.getStates());
  }

  async subscribeToStateChanges(
    onChange: (entity: EntityState) => void,
    onUnavailable: (entityId: string) => void,
  ): Promise<() => void> {
    return this.store.subscribe((event) => {
      if (event.type === "change" && event.newState) {
        onChange(event.newState);
        if (event.newState.state === "unavailable" || event.newState.state === "unknown") {
          onUnavailable(event.entityId);
        }
      }
      if (event.type === "change" && !event.newState) {
        onUnavailable(event.entityId);
      }
    });
  }

  async callService(domain: string, service: string, data: Record<string, unknown>): Promise<void> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.status.status !== "connected") {
      throw new Error("Home Assistant is not connected");
    }
    const id = this.nextServiceId++;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingServices.delete(id);
        reject(new Error("Home Assistant did not answer in time"));
      }, 10_000);
      this.pendingServices.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, type: "call_service", domain, service, target: { entity_id: data.entity_id }, service_data: Object.fromEntries(Object.entries(data).filter(([key]) => key !== "entity_id")) }));
    });
  }

  /** Entitäts-ID → Raumname aus den HA-Registries (Entität, sonst Gerät). Leer, wenn HA sie nicht herausgibt. */
  async getEntityAreas(): Promise<Record<string, string>> {
    if (this.areaCache && Date.now() - this.areaCache.at < 5 * 60_000) return this.areaCache.value;
    try {
      const [areas, devices, entities] = await Promise.all([
        this.registryList("config/area_registry/list"),
        this.registryList("config/device_registry/list"),
        this.registryList("config/entity_registry/list"),
      ]);
      const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
      const names = new Map<string, string>();
      for (const area of areas) {
        const { area_id, name } = record(area);
        if (typeof area_id === "string" && typeof name === "string") names.set(area_id, name);
      }
      const deviceAreas = new Map<string, string>();
      for (const device of devices) {
        const { id, area_id } = record(device);
        if (typeof id === "string" && typeof area_id === "string") deviceAreas.set(id, area_id);
      }
      const value: Record<string, string> = {};
      for (const entity of entities) {
        const { entity_id, area_id, device_id } = record(entity);
        if (typeof entity_id !== "string") continue;
        const areaId = typeof area_id === "string" ? area_id : typeof device_id === "string" ? deviceAreas.get(device_id) : undefined;
        const name = areaId ? names.get(areaId) : undefined;
        if (name) value[entity_id] = name;
      }
      this.areaCache = { at: Date.now(), value };
      return value;
    } catch {
      return {};
    }
  }

  private registryList(type: string): Promise<unknown[]> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.status.status !== "connected") {
      return Promise.reject(new Error("Home Assistant is not connected"));
    }
    const id = this.nextServiceId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRegistry.delete(id);
        reject(new Error("Home Assistant did not answer in time"));
      }, 10_000);
      this.pendingRegistry.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, type }));
    }).then((result) => {
      if (!Array.isArray(result)) throw new Error("Unexpected registry response");
      return result;
    });
  }

  private settleRegistry(id: number, result: unknown, error?: Error): boolean {
    const pending = this.pendingRegistry.get(id);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.pendingRegistry.delete(id);
    if (error) pending.reject(error);
    else pending.resolve(result);
    return true;
  }

  private settleService(id: number, error?: Error): boolean {
    const pending = this.pendingServices.get(id);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.pendingServices.delete(id);
    if (error) pending.reject(error);
    else pending.resolve();
    return true;
  }

  private failPendingServices(): void {
    for (const id of [...this.pendingRegistry.keys()]) this.settleRegistry(id, undefined, new Error("Home Assistant connection lost"));
    for (const id of [...this.pendingServices.keys()]) this.settleService(id, new Error("Home Assistant connection lost"));
  }

  start(): void {
    if (!this.config.url || !this.config.token) {
      this.setStatus({ status: "disabled" });
      return;
    }
    this.stopped = false;
    this.connect();
  }

  reconfigure(config: HomeAssistantServerConfig): void {
    this.close();
    this.config = config;
    this.reconnectAttempt = 0;
    this.store.replaceSnapshot([]);
    this.start();
  }

  close(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.connectionTimer) clearTimeout(this.connectionTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.reconnectTimer = undefined;
    this.connectionTimer = undefined;
    this.heartbeatTimer = undefined;
    this.authenticated = false;
    if (this.socket) {
      const socket = this.socket;
      this.socket = undefined;
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close(1000, "Backend shutdown");
      }
    }
    this.setStatus({ status: "disconnected" });
  }

  private connect(): void {
    if (this.stopped || !this.config.url || !this.config.token) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

    this.authenticated = false;
    this.areaCache = undefined;
    this.store.replaceSnapshot([]);
    this.setStatus({ status: "connecting" });

    try {
      this.socket = new WebSocket(this.config.url);
    } catch {
      this.setStatus({ status: "connection_error", detail: "Could not create the Home Assistant connection" });
      this.scheduleReconnect();
      return;
    }

    this.connectionTimer = setTimeout(() => {
      this.setStatus({ status: "timeout", detail: "Home Assistant connection timed out" });
      this.socket?.terminate();
    }, this.config.connectionTimeoutMs);

    const socket = this.socket;
    socket.once("open", () => {
      if (this.socket !== socket) return;
      this.setStatus({ status: "authenticating" });
    });

    socket.on("message", (raw: RawData) => {
      this.handleMessage(socket, raw);
    });

    socket.once("close", () => {
      if (this.socket !== socket) return;
      if (this.connectionTimer) clearTimeout(this.connectionTimer);
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.authenticated = false;
      if (this.stopped) return;
      if (this.status.status === "auth_error") return;
      if (this.status.status === "timeout") {
        this.scheduleReconnect();
        return;
      }
      this.setStatus({ status: "connection_error", detail: "Home Assistant connection closed" });
      this.scheduleReconnect();
    });

    socket.once("error", () => {
      // Close handling owns reconnection and status reporting.
    });
  }

  private handleMessage(socket: WebSocket, raw: RawData): void {
    if (this.socket !== socket) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString());
    } catch {
      this.setStatus({ status: "connection_error", detail: "Received invalid data from Home Assistant" });
      this.socket?.close();
      return;
    }

    const messageResult = haMessageSchema.safeParse(parsed);
    if (!messageResult.success) {
      this.setStatus({ status: "connection_error", detail: "Received an unsupported Home Assistant message" });
      this.socket?.close();
      return;
    }
    const message = messageResult.data;

    if (message.type === "auth_required") {
      this.setStatus({ status: "authenticating" });
      this.socket?.send(JSON.stringify({
        type: "auth",
        access_token: this.config.token,
      }));
      return;
    }

    if (message.type === "auth_ok") {
      this.authenticated = true;
      this.setStatus({ status: "snapshotting" });
      this.requestGetStates();
      return;
    }

    if (message.type === "auth_invalid") {
      if (this.connectionTimer) clearTimeout(this.connectionTimer);
      this.setStatus({ status: "auth_error", detail: "Home Assistant rejected the access token" });
      this.socket?.close();
      return;
    }

    if (message.type === "pong") return;

    if (message.type === "event") {
      this.handleStateChangedEvent(message.event);
      return;
    }

    if (typeof message.id === "number" && this.settleRegistry(
      message.id, message.result, message.success === true ? undefined : new Error("Home Assistant rejected the registry request"),
    )) return;

    if (typeof message.id === "number" && this.settleService(
      message.id,
      message.success === true ? undefined : new Error("Home Assistant rejected the service call"),
    )) return;

    if (typeof message.id === "number" && message.success === true) {
      if (message.id === 1) {
        this.handleStateSnapshot(message.result);
        return;
      }
      if (message.id === 2) {
        this.reconnectAttempt = 0;
        if (this.connectionTimer) clearTimeout(this.connectionTimer);
        this.setStatus({ status: "connected" });
        this.startHeartbeat();
      }
      return;
    }

    if (typeof message.id === "number" && message.success === false) {
      this.setStatus({
        status: "connection_error",
        detail: message.id === 1
          ? "Home Assistant rejected the state snapshot request"
          : "Home Assistant rejected the state change subscription",
      });
      this.socket?.close();
    }
  }

  private requestGetStates(): void {
    this.nextRequestId = 1;
    this.socket?.send(JSON.stringify({ id: 1, type: "get_states" }));
  }

  private handleStateSnapshot(result: unknown): void {
    if (!Array.isArray(result)) {
      this.setStatus({ status: "connection_error", detail: "Home Assistant returned an invalid state snapshot" });
      this.socket?.close();
      return;
    }

    const states: EntityState[] = [];
    for (const raw of result) {
      try {
        states.push(normalizeHomeAssistantState(raw));
      } catch {
        // Ignore malformed individual states; they must not poison a complete snapshot.
      }
    }
    this.store.replaceSnapshot(states);
    this.socket?.send(JSON.stringify({
      id: 2,
      type: "subscribe_events",
      event_type: "state_changed",
    }));
  }

  private handleStateChangedEvent(event: unknown): void {
    const eventSchema = z.object({
      event_type: z.literal("state_changed").optional(),
      data: z.object({
        entity_id: z.string().min(1).optional(),
        old_state: z.unknown().nullable().optional(),
        new_state: z.unknown().nullable().optional(),
      }).passthrough(),
    }).passthrough();
    const parsed = eventSchema.safeParse(event);
    if (!parsed.success) return;
    const entityId = parsed.data.data.entity_id ??
      (parsed.data.data.new_state && typeof parsed.data.data.new_state === "object" &&
       "entity_id" in parsed.data.data.new_state
        ? String(parsed.data.data.new_state.entity_id)
        : parsed.data.data.old_state && typeof parsed.data.data.old_state === "object" &&
          "entity_id" in parsed.data.data.old_state
          ? String(parsed.data.data.old_state.entity_id)
          : undefined);
    if (!entityId) return;

    let oldState: EntityState | null = null;
    let newState: EntityState | null = null;
    try {
      if (parsed.data.data.old_state) oldState = normalizeHomeAssistantState(parsed.data.data.old_state);
    } catch {
      oldState = null;
    }
    try {
      if (parsed.data.data.new_state) newState = normalizeHomeAssistantState(parsed.data.data.new_state);
    } catch {
      newState = null;
    }

    this.store.applyChange(entityId, oldState, newState);
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ id: this.nextRequestId++, type: "ping" }));
      }
    }, 30_000);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.status.status === "auth_error") return;
    if (this.reconnectTimer) return;

    const configuredAttemptLimit = this.config.reconnectMaxAttempts;
    if (configuredAttemptLimit > 0 && this.reconnectAttempt >= configuredAttemptLimit) {
      this.setStatus({ status: "disconnected", detail: "Home Assistant reconnect limit reached" });
      return;
    }

    const exponential = Math.min(
      this.config.reconnectBaseMs * (2 ** this.reconnectAttempt),
      this.config.reconnectMaxMs,
    );
    const jitter = Math.floor(Math.random() * (this.config.reconnectJitterMs + 1));
    const delay = exponential + jitter;
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connect();
    }, delay);
  }

  private setStatus(status: HomeAssistantStatus): void {
    if (status.status !== "connected") this.failPendingServices();
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }
}
