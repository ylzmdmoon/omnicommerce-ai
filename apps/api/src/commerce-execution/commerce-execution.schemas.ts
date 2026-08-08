import { z } from "zod";

const machineKey = z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase()).pipe(z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/u));
const jwtPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const credentialRef = machineKey.refine((value) => !jwtPattern.test(value), "credentialRef must be an opaque alias, not a credential value.");
const hostPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u;
const ipv4NumericForm = /^(?:0x[0-9a-f]+|[0-9]+)(?:\.(?:0x[0-9a-f]+|[0-9]+)){0,3}$/iu;
const forbiddenHostSuffix = /(^|\.)(?:localhost|local|lan|home|internal)$/u;
const isCanonicalDnsHostname = (value: string): boolean => { try { return new URL(`https://${value}/`).hostname === value; } catch { return false; } };
const host = z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase().replace(/\.+$/u, "")).pipe(z.string().min(1).max(253).regex(hostPattern).refine((value) => !ipv4NumericForm.test(value) && isCanonicalDnsHostname(value), "IP literals and non-canonical host forms are forbidden.").refine((value) => !forbiddenHostSuffix.test(value), "Local and private host suffixes are forbidden."));
const encodedUnsafePathOctet = /%(?:25)*(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/iu;
const path = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(1).max(500).refine((value) => value.startsWith("/") && !value.includes("//"), "A single-leading-slash absolute path is required.").refine((value) => !/[?#\\]/u.test(value) && ![...value].some((character) => character.codePointAt(0)! <= 31 || character.codePointAt(0) === 127), "Query, fragment, backslash and control characters are forbidden.").refine((value) => !/(?:^|\/)(?:\.|%2e)(?:\.|%2e)?(?:\/|$)/iu.test(value) && !encodedUnsafePathOctet.test(value), "Dot segments, encoded separators and encoded control characters are forbidden."));
const reason = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(1).max(2000));
const authMode = z.enum(["NONE", "BEARER_TOKEN"]);
const requestTimeoutMs = z.number().int().min(1000).max(30000);
const maxRequestBytes = z.number().int().min(1024).max(1048576);
const maxResponseBytes = z.number().int().min(1024).max(8388608);

function validateAuth(value: { authMode?: "NONE" | "BEARER_TOKEN" | undefined; credentialRef?: string | null | undefined }, context: z.RefinementCtx, requireMode: boolean): void {
  if (requireMode && value.authMode === undefined) context.addIssue({ code: "custom", path: ["authMode"], message: "authMode is required." });
  if (value.authMode === "NONE" && value.credentialRef !== undefined && value.credentialRef !== null) context.addIssue({ code: "custom", path: ["credentialRef"], message: "credentialRef must be null for NONE auth." });
  if (value.authMode === "BEARER_TOKEN" && (value.credentialRef === undefined || value.credentialRef === null)) context.addIssue({ code: "custom", path: ["credentialRef"], message: "credentialRef is required for BEARER_TOKEN auth." });
}

export const createCommerceExecutionProfileSchema = z.object({ targetKey: machineKey, operationKey: machineKey, host, path, authMode, credentialRef: credentialRef.nullable().optional(), requestBuilderKey: machineKey, responseParserKey: machineKey, requestTimeoutMs: requestTimeoutMs.default(10000), maxRequestBytes: maxRequestBytes.default(262144), maxResponseBytes: maxResponseBytes.default(1048576), ownerMemberId: z.string().uuid() }).strict().superRefine((value, context) => validateAuth(value, context, true));
export const updateCommerceExecutionProfileSchema = z.object({ targetKey: machineKey.optional(), operationKey: machineKey.optional(), host: host.optional(), path: path.optional(), authMode: authMode.optional(), credentialRef: credentialRef.nullable().optional(), requestBuilderKey: machineKey.optional(), responseParserKey: machineKey.optional(), requestTimeoutMs: requestTimeoutMs.optional(), maxRequestBytes: maxRequestBytes.optional(), maxResponseBytes: maxResponseBytes.optional(), ownerMemberId: z.string().uuid().optional() }).strict().superRefine((value, context) => { if (Object.keys(value).length < 1) context.addIssue({ code: "custom", message: "At least one mutable field is required." }); validateAuth(value, context, false); });
export const commerceExecutionProfileReasonSchema = z.object({ reason }).strict();
export const emptyCommerceExecutionProfileCommandSchema = z.object({}).strict();
export const commerceExecutionProfilePageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(2000).optional() }).strict();
