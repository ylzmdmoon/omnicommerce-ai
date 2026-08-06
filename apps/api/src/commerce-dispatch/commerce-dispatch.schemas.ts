import { z } from "zod";

const uuid = z.string().uuid();
const machineKey = z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase()).pipe(z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/u));
const reason = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(1).max(2000));
const forbiddenParameterKeys = new Set(["url", "uri", "host", "hostname", "ip", "port", "username", "password", "token", "apiKey", "secret", "authorization", "cookie", "privateKey", "certificate", "credential", "externalPayload", "rawRequest", "rawResponse"]);

function canonicalJsonObject(value: unknown): Record<string, unknown> {
  function walk(item: unknown, depth: number): unknown {
    if (depth > 20) throw new Error("Maximum nesting depth is 20.");
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, depth + 1));
    if (typeof item === "object") return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => { if (entry === undefined) throw new Error("undefined is not valid JSON."); return [key, walk(entry, depth + 1)]; }));
    throw new Error("Only JSON values are allowed.");
  }
  const normalized = walk(value, 0);
  if (normalized === null || Array.isArray(normalized) || typeof normalized !== "object") throw new Error("An object is required.");
  for (const key of Object.keys(normalized)) if (forbiddenParameterKeys.has(key)) throw new Error(`${key} is forbidden in D1.`);
  return normalized as Record<string, unknown>;
}
const parameters = z.unknown().transform((value, context) => { try { return canonicalJsonObject(value); } catch (error) { context.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid dispatchParameters." }); return z.NEVER; } });

export const createCommerceAdapterDispatchSchema = z.object({ orderId: uuid, adapterRequestId: uuid, dispatchKey: machineKey, operationKey: machineKey, targetKey: machineKey, dispatchParameters: parameters, ownerMemberId: uuid }).strict();
export const updateCommerceAdapterDispatchSchema = z.object({ dispatchKey: machineKey.optional(), operationKey: machineKey.optional(), targetKey: machineKey.optional(), dispatchParameters: parameters.optional(), ownerMemberId: uuid.optional() }).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one mutable field is required." });
export const addCommerceAdapterDispatchLineSchema = z.object({ orderLineId: uuid }).strict();
export const removeCommerceAdapterDispatchLineSchema = z.object({ lineExpectedVersion: z.number().int().positive() }).strict();
export const commerceAdapterDispatchReasonSchema = z.object({ reason }).strict();
export const emptyCommerceAdapterDispatchCommandSchema = z.object({}).strict();
export const commerceAdapterDispatchPageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(2000).optional() }).strict();
