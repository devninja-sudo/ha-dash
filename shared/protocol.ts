import { z } from "zod";
import { dashboardConfigSchema } from "./dashboard.js";

export const PROTOCOL_VERSION = 1 as const;
export const MAX_MESSAGE_BYTES = 64 * 1024;

export const protocolVersionSchema = z.literal(PROTOCOL_VERSION);
export const requestIdSchema = z.string().min(1).max(128);
export const sequenceSchema = z.number().int().nonnegative();

export const errorCodeSchema = z.enum([
  "INVALID_MESSAGE",
  "UNKNOWN_MESSAGE_TYPE",
  "UNKNOWN_PROTOCOL_VERSION",
  "PAYLOAD_TOO_LARGE",
  "INTERNAL_ERROR",
  "DASHBOARD_CONFLICT",
  "HA_NOT_CONFIGURED",
  "HA_UNAVAILABLE",
  "HA_SERVICE_FAILED",
  "VM_DISABLED",
  "VM_UNAVAILABLE",
  "VM_TIMEOUT",
  "VM_BUSY",
  "VM_INVALID_QUERY",
  "VM_RESPONSE_TOO_LARGE",
  "VM_CANCELLED",
]);

export const haEntityStateSchema = z.object({
  entityId: z.string().min(1),
  state: z.string(),
  attributes: z.record(z.string(), z.unknown()),
  lastChanged: z.string(),
  lastUpdated: z.string(),
  contextId: z.string().nullable(),
}).strict();

export const haConnectionStatusSchema = z.enum([
  "disabled",
  "connecting",
  "authenticating",
  "snapshotting",
  "connected",
  "connection_error",
  "auth_error",
  "timeout",
  "disconnected",
]);

export const clientPingSchema = z.object({
  type: z.literal("system.ping"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
}).strict();

export const snapshotRequestSchema = z.object({
  type: z.literal("system.snapshot.request"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  sinceSequence: sequenceSchema.optional(),
}).strict();

const dashboardIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const dashboardNameSchema = z.string().trim().min(1).max(80);
const dashboardSummarySchema = z.object({ id: dashboardIdSchema, name: dashboardNameSchema }).strict();
export const dashboardListRequestSchema = z.object({
  type: z.literal("dashboard.list.request"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
}).strict();

export const dashboardConfigRequestSchema = z.object({
  type: z.literal("dashboard.config.request"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  dashboardId: dashboardIdSchema.optional(),
}).strict();

export const dashboardConfigSaveSchema = z.object({
  type: z.literal("dashboard.config.save"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  config: dashboardConfigSchema,
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  dashboardId: dashboardIdSchema.optional(),
  name: dashboardNameSchema.optional(),
}).strict();

export const dashboardDeleteSchema = z.object({
  type: z.literal("dashboard.delete"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  dashboardId: dashboardIdSchema.refine((value) => value !== "default"),
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

const metricExpressionSchema = z.string().min(1).max(8192).refine(
  (value) => value.trim().length > 0 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value),
);
const metricTime = z.number().int().nonnegative().max(8_640_000_000_000_000);
const metricsOperationSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("instant"), expression: metricExpressionSchema, timeMs: metricTime }).strict(),
  z.object({ operation: z.literal("range"), expression: metricExpressionSchema, startMs: metricTime, endMs: metricTime, stepSeconds: z.number().int().positive() }).strict(),
  z.object({ operation: z.literal("metric_names"), startMs: metricTime, endMs: metricTime }).strict(),
  z.object({ operation: z.literal("labels"), startMs: metricTime, endMs: metricTime }).strict(),
  z.object({ operation: z.literal("label_values"), label: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/).max(256), startMs: metricTime, endMs: metricTime }).strict(),
  z.object({ operation: z.literal("series"), match: metricExpressionSchema, startMs: metricTime, endMs: metricTime }).strict(),
]);
export const metricsRequestSchema = z.object({
  type: z.literal("metrics.request"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  query: metricsOperationSchema,
}).strict();
export const metricsCancelSchema = z.object({
  type: z.literal("metrics.cancel"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  targetRequestId: requestIdSchema,
}).strict();

/** Services the dashboard may call, per Home Assistant domain. Nothing else is ever forwarded. */
export const ALLOWED_SERVICES: Record<string, readonly string[]> = {
  light: ["turn_on", "turn_off", "toggle"],
  switch: ["turn_on", "turn_off", "toggle"],
  input_boolean: ["turn_on", "turn_off", "toggle"],
  fan: ["turn_on", "turn_off", "toggle"],
  scene: ["turn_on"],
  script: ["turn_on"],
  button: ["press"],
  input_button: ["press"],
  cover: ["open_cover", "close_cover", "stop_cover", "toggle"],
  select: ["select_option"],
  input_select: ["select_option"],
  number: ["set_value"],
  climate: ["set_temperature", "set_hvac_mode"],
  media_player: ["media_play_pause", "media_previous_track", "media_next_track", "volume_up", "volume_down"],
  input_number: ["set_value"],
};
export const haCallServiceSchema = z.object({
  type: z.literal("ha.call_service"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  entityId: z.string().regex(/^[a-z_]+\.[a-z0-9_]{1,128}$/),
  service: z.string().regex(/^[a-z_]{1,32}$/),
  option: z.string().min(1).max(255).optional(),
  value: z.number().finite().optional(),
}).strict().refine((message) => {
  const domain = message.entityId.split(".")[0] as string;
  if (!ALLOWED_SERVICES[domain]?.includes(message.service)) return false;
  if (message.service === "select_option" || message.service === "set_hvac_mode") return message.option !== undefined && message.value === undefined;
  if (message.service === "set_value" || message.service === "set_temperature") return message.value !== undefined && message.option === undefined;
  return message.option === undefined && message.value === undefined;
});

export const haAreasRequestSchema = z.object({
  type: z.literal("ha.areas.request"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
}).strict();

export const clientMessageSchema = z.discriminatedUnion("type", [
  clientPingSchema,
  haAreasRequestSchema,
  snapshotRequestSchema,
  dashboardListRequestSchema,
  dashboardConfigRequestSchema,
  dashboardConfigSaveSchema,
  dashboardDeleteSchema,
  metricsRequestSchema,
  metricsCancelSchema,
  haCallServiceSchema,
]);

export const serverHelloSchema = z.object({
  type: z.literal("system.hello"),
  protocolVersion: protocolVersionSchema,
  sequence: sequenceSchema,
}).strict();

export const serverPongSchema = z.object({
  type: z.literal("system.pong"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  sequence: sequenceSchema,
}).strict();

export const serverErrorSchema = z.object({
  type: z.literal("system.error"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema.optional(),
  code: errorCodeSchema,
  message: z.string().min(1).max(512),
  retryable: z.boolean(),
  sequence: sequenceSchema.optional(),
}).strict();

export const serverSnapshotSchema = z.object({
  type: z.literal("system.snapshot"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  snapshotId: z.string().min(1).max(128),
  cursor: z.string().min(1).max(128),
  sequence: sequenceSchema,
  data: z.record(z.string(), z.unknown()),
}).strict();

export const serverEventSchema = z.object({
  type: z.literal("system.event"),
  protocolVersion: protocolVersionSchema,
  sequence: sequenceSchema,
  topic: z.string().min(1).max(128),
  payload: z.unknown(),
}).strict();

export const serverDashboardConfigSchema = z.object({
  type: z.literal("dashboard.config"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  dashboardId: dashboardIdSchema,
  name: dashboardNameSchema,
  config: dashboardConfigSchema.nullable(),
  revision: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  updatedAt: z.string().nullable(),
  sequence: sequenceSchema,
}).strict();

export const serverDashboardSavedSchema = z.object({
  type: z.literal("dashboard.saved"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  dashboardId: dashboardIdSchema,
  name: dashboardNameSchema,
  config: dashboardConfigSchema,
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  updatedAt: z.string(),
  sequence: sequenceSchema,
}).strict();

export const serverDashboardListSchema = z.object({
  type: z.literal("dashboard.list"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  dashboards: z.array(dashboardSummarySchema).max(20),
  sequence: sequenceSchema,
}).strict();

export const serverDashboardDeletedSchema = z.object({
  type: z.literal("dashboard.deleted"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  dashboardId: dashboardIdSchema,
  sequence: sequenceSchema,
}).strict();

export const serverHaStatusSchema = z.object({
  type: z.literal("ha.status"),
  protocolVersion: protocolVersionSchema,
  status: haConnectionStatusSchema,
  sequence: sequenceSchema,
  detail: z.string().max(512).optional(),
}).strict();

export const serverHaSnapshotSchema = z.object({
  type: z.literal("ha.snapshot"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema.optional(),
  snapshotId: z.string().min(1).max(128),
  cursor: z.string().min(1).max(128),
  sequence: sequenceSchema,
  states: z.record(z.string(), haEntityStateSchema),
}).strict();

export const serverHaStateChangedSchema = z.object({
  type: z.literal("ha.state_changed"),
  protocolVersion: protocolVersionSchema,
  sequence: sequenceSchema,
  entityId: z.string().min(1),
  oldState: haEntityStateSchema.nullable(),
  newState: haEntityStateSchema.nullable(),
}).strict();

export const metricSeriesSchema = z.object({
  labels: z.record(z.string(), z.string()),
  points: z.array(z.object({ timestampMs: metricTime, value: z.string() }).strict()),
}).strict();
export const serverMetricsResultSchema = z.object({
  type: z.literal("metrics.result"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  sequence: sequenceSchema,
  result: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("series"), series: z.array(metricSeriesSchema), cached: z.boolean(), stale: z.boolean() }).strict(),
    z.object({ kind: z.literal("strings"), values: z.array(z.string()) }).strict(),
    z.object({ kind: z.literal("labels"), values: z.array(z.record(z.string(), z.string())) }).strict(),
    z.object({ kind: z.literal("cancelled") }).strict(),
  ]),
}).strict();
export const serverMetricsStatusSchema = z.object({
  type: z.literal("metrics.status"),
  protocolVersion: protocolVersionSchema,
  sequence: sequenceSchema,
  status: z.enum(["disabled", "connecting", "connected", "error"]),
}).strict();

export const serverHaServiceResultSchema = z.object({
  type: z.literal("ha.service_result"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  sequence: sequenceSchema,
}).strict();

/** Entitäts-ID → Raumname. Leer, wenn HA die Registry nicht liefert (z. B. fehlende Admin-Rechte). */
export const serverHaAreasSchema = z.object({
  type: z.literal("ha.areas"),
  protocolVersion: protocolVersionSchema,
  requestId: requestIdSchema,
  sequence: sequenceSchema,
  areas: z.record(z.string(), z.string()),
}).strict();

export const serverMessageSchema = z.discriminatedUnion("type", [
  serverHelloSchema,
  serverPongSchema,
  serverErrorSchema,
  serverSnapshotSchema,
  serverEventSchema,
  serverDashboardConfigSchema,
  serverDashboardSavedSchema,
  serverDashboardListSchema,
  serverDashboardDeletedSchema,
  serverHaStatusSchema,
  serverHaSnapshotSchema,
  serverHaStateChangedSchema,
  serverMetricsResultSchema,
  serverMetricsStatusSchema,
  serverHaServiceResultSchema,
  serverHaAreasSchema,
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type MetricsQuery = z.infer<typeof metricsOperationSchema>;
export type MetricsResult = z.infer<typeof serverMetricsResultSchema>["result"];
