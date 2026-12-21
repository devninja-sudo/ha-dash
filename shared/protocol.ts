import { z } from "zod";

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
  "HA_NOT_CONFIGURED",
  "HA_UNAVAILABLE",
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

export const clientMessageSchema = z.discriminatedUnion("type", [
  clientPingSchema,
  snapshotRequestSchema,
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

export const serverMessageSchema = z.discriminatedUnion("type", [
  serverHelloSchema,
  serverPongSchema,
  serverErrorSchema,
  serverSnapshotSchema,
  serverEventSchema,
  serverHaStatusSchema,
  serverHaSnapshotSchema,
  serverHaStateChangedSchema,
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
