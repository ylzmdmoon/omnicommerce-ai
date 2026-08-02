import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type Channel,
  type Country,
  type Market,
  type MarketChannelType,
  type MarketObservation,
  type MarketObservationSourceType,
  type MarketSegment,
  type MarketSegmentType,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import {
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const KEY_PATTERN = /^[a-z][a-z0-9._-]{1,63}$/u;
const OBSERVATION_KEY_PATTERN = /^[a-z][a-z0-9._-]{1,127}$/u;
const METRIC_KEY_PATTERN = /^[a-z][a-z0-9._-]{1,127}$/u;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HASH_PATTERN = /^[0-9a-f]{64}$/u;
const CURRENCY_PATTERN = /^[A-Z]{3}$/u;
const LOCALE_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u;
const UNIT_PATTERN = /^[A-Za-z][A-Za-z0-9._/%-]{0,31}$/u;
const GEOGRAPHY_SCOPE_PATTERN = /^[A-Z][A-Z0-9_]{1,31}$/u;
const MARKET_DOMAIN = "MARKET_INTELLIGENCE";
const MARKET_EVENT_SOURCE = "/omnicommerce/market-intelligence";

export class MarketValidationError extends Error {
  readonly code = "VALIDATION_FAILED";

  constructor(message: string) {
    super(message);
    this.name = "MarketValidationError";
  }
}

export class MarketInvalidReferenceError extends Error {
  readonly code = "INVALID_REFERENCE";

  constructor(message: string) {
    super(message);
    this.name = "MarketInvalidReferenceError";
  }
}

export class MarketNotFoundError extends Error {
  readonly code = "RESOURCE_NOT_FOUND";

  constructor(resource: string) {
    super(`${resource} was not found in the active organization.`);
    this.name = "MarketNotFoundError";
  }
}

export class MarketStateConflictError extends Error {
  readonly code: string;

  constructor(
    message: string,
    code = "RESOURCE_STATE_CONFLICT"
  ) {
    super(message);
    this.name = "MarketStateConflictError";
    this.code = code;
  }
}

export class MarketNaturalKeyConflictError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MarketNaturalKeyConflictError";
    this.code = code;
  }
}

export interface MarketCommandOptions {
  causationId?: string | null;
}

export interface CreateMarketInput {
  key: string;
  name: string;
  countryId?: string;
  currencyCode: string;
  locale: string;
  timezone: string;
}

export interface CreateMarketSegmentInput {
  marketId: string;
  key: string;
  name: string;
  segmentType: MarketSegmentType;
  definition: string;
  criteria: Prisma.InputJsonValue;
}

export interface CreateMarketChannelInput {
  marketId: string;
  key: string;
  name: string;
  channelType: MarketChannelType;
}

export interface MarketObservationContentInput {
  marketId: string;
  segmentId?: string;
  channelId?: string;
  sourceType: MarketObservationSourceType;
  sourceReference: string;
  sourceSnapshotHash: string;
  metricKey: string;
  metricValue: string;
  unitCode: string;
  geographyScope: string;
  geographyCode: string;
  method: string;
  licenseType: string;
  allowedUsage: Prisma.InputJsonValue;
  observedAt: string;
  collectedAt: string;
}

export interface CreateMarketObservationInput
  extends MarketObservationContentInput {
  observationKey: string;
}

export interface SupersedeMarketObservationInput
  extends Omit<MarketObservationContentInput, "marketId"> {
  observationId: string;
  expectedVersion: number;
}

export interface VersionedMarketCommandInput {
  id: string;
  expectedVersion: number;
}

export type MarketCommandResult = {
  id: string;
  resourceType:
    | "MARKET"
    | "MARKET_SEGMENT"
    | "MARKET_CHANNEL"
    | "MARKET_OBSERVATION";
  status: "DRAFT" | "ACTIVE" | "PUBLISHED" | "SUPERSEDED";
  aggregateVersion: number;
  revisionNo?: number;
  correlationId: string;
};

type PublishObservationResult = MarketCommandResult & {
  supersededObservationId: string | null;
  supersededAggregateVersion: number | null;
};

export interface CursorPageInput {
  limit?: number;
  cursor?: string;
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

function assertIdempotencyKey(value: string): void {
  if (value.trim().length === 0 || value.length > 200) {
    throw new MarketValidationError(
      "Idempotency key must contain between 1 and 200 characters."
    );
  }
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new MarketValidationError(`${field} must be a UUID.`);
  }
}

function assertExpectedVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new MarketValidationError(
      "expectedVersion must be a positive safe integer."
    );
  }
}

function normalizedKey(
  value: string,
  field: string,
  pattern: RegExp = KEY_PATTERN
): string {
  const normalized = value.normalize("NFKC").trim().toLowerCase();
  if (!pattern.test(normalized)) {
    throw new MarketValidationError(`${field} has an invalid format.`);
  }
  return normalized;
}

function normalizedText(
  value: string,
  field: string,
  maximum: number
): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length === 0 || normalized.length > maximum) {
    throw new MarketValidationError(
      `${field} must contain between 1 and ${maximum} characters.`
    );
  }
  return normalized;
}

function normalizedTimeZone(value: string): string {
  const normalized = normalizedText(value, "timezone", 100);
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: normalized }).format();
  } catch {
    throw new MarketValidationError(
      "timezone must be UTC or a valid IANA time zone."
    );
  }
  return normalized;
}

function normalizedUpper(
  value: string,
  field: string,
  pattern: RegExp
): string {
  const normalized = value.normalize("NFKC").trim().toUpperCase();
  if (!pattern.test(normalized)) {
    throw new MarketValidationError(`${field} has an invalid format.`);
  }
  return normalized;
}

function assertJsonObject(
  value: Prisma.InputJsonValue,
  field: string,
  allowEmpty = true
): void {
  if (value === null || Array.isArray(value) || typeof value !== "object") {
    throw new MarketValidationError(`${field} must be a JSON object.`);
  }
  if (!allowEmpty && Object.keys(value).length === 0) {
    throw new MarketValidationError(`${field} must not be empty.`);
  }
  assertSafeJson(value, field, 0);
}

function assertSafeJson(
  value: Prisma.InputJsonValue,
  field: string,
  depth: number
): void {
  if (depth > 10) {
    throw new MarketValidationError(`${field} exceeds the maximum depth.`);
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 100) {
      throw new MarketValidationError(`${field} contains too many values.`);
    }
    for (const item of value) {
      assertSafeJson(item as Prisma.InputJsonValue, field, depth + 1);
    }
    return;
  }
  const entries = Object.entries(value);
  if (entries.length > 100) {
    throw new MarketValidationError(`${field} contains too many fields.`);
  }
  for (const [key, item] of entries) {
    if (/secret|credential|password|token|api.?key|sql|script/iu.test(key)) {
      throw new MarketValidationError(
        `${field} contains a prohibited or sensitive field.`
      );
    }
    assertSafeJson(item as Prisma.InputJsonValue, field, depth + 1);
  }
}

function normalizedDate(value: string, field: string): Date {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new MarketValidationError(
      `${field} must be an ISO 8601 UTC timestamp.`
    );
  }
  return date;
}

function normalizedDecimal(value: string): Prisma.Decimal {
  if (!/^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/u.test(value)) {
    throw new MarketValidationError(
      "metricValue must be a decimal string with at most 8 fractional digits."
    );
  }
  try {
    return new Prisma.Decimal(value);
  } catch {
    throw new MarketValidationError("metricValue must be a valid decimal.");
  }
}

function isUniqueConstraint(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function pageLimit(value: number | undefined): number {
  const limit = value ?? 50;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new MarketValidationError("limit must be an integer from 1 to 100.");
  }
  return limit;
}

interface CursorValue {
  createdAt: string;
  id: string;
}

function decodeCursor(value: string | undefined): CursorValue | null {
  if (value === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8")
    ) as Partial<CursorValue>;
    if (
      typeof parsed.createdAt !== "string" ||
      typeof parsed.id !== "string" ||
      !UUID_PATTERN.test(parsed.id) ||
      !Number.isFinite(new Date(parsed.createdAt).getTime())
    ) {
      throw new Error("invalid cursor");
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    throw new MarketValidationError("cursor is invalid.");
  }
}

function encodeCursor(value: { createdAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id })
  ).toString("base64url");
}

function cursorWhere(cursor: CursorValue | null): Prisma.MarketWhereInput {
  if (cursor === null) {
    return {};
  }
  const createdAt = new Date(cursor.createdAt);
  return {
    OR: [
      { createdAt: { gt: createdAt } },
      { createdAt, id: { gt: cursor.id } }
    ]
  };
}

type NormalizedObservationContent = {
  marketId: string;
  segmentId?: string;
  channelId?: string;
  sourceType: MarketObservationSourceType;
  sourceReference: string;
  sourceSnapshotHash: string;
  metricKey: string;
  metricValue: string;
  unitCode: string;
  geographyScope: string;
  geographyCode: string;
  method: string;
  licenseType: string;
  allowedUsage: Prisma.InputJsonValue;
  observedAt: string;
  collectedAt: string;
};

function normalizedObservationContent(
  input: MarketObservationContentInput
): NormalizedObservationContent {
  assertUuid(input.marketId, "marketId");
  if (input.segmentId !== undefined) {
    assertUuid(input.segmentId, "segmentId");
  }
  if (input.channelId !== undefined) {
    assertUuid(input.channelId, "channelId");
  }
  const sourceSnapshotHash = input.sourceSnapshotHash.trim();
  if (!HASH_PATTERN.test(sourceSnapshotHash)) {
    throw new MarketValidationError(
      "sourceSnapshotHash must be a lowercase SHA-256 hash."
    );
  }
  assertJsonObject(input.allowedUsage, "allowedUsage", false);
  const observedAt = normalizedDate(input.observedAt, "observedAt");
  const collectedAt = normalizedDate(input.collectedAt, "collectedAt");
  if (observedAt > collectedAt) {
    throw new MarketValidationError(
      "observedAt must not be later than collectedAt."
    );
  }
  const unitCode = input.unitCode.normalize("NFKC").trim();
  if (!UNIT_PATTERN.test(unitCode)) {
    throw new MarketValidationError("unitCode has an invalid format.");
  }
  const geographyScope = normalizedUpper(
    input.geographyScope,
    "geographyScope",
    GEOGRAPHY_SCOPE_PATTERN
  );
  return {
    marketId: input.marketId,
    ...(input.segmentId === undefined ? {} : { segmentId: input.segmentId }),
    ...(input.channelId === undefined ? {} : { channelId: input.channelId }),
    sourceType: input.sourceType,
    sourceReference: normalizedText(
      input.sourceReference,
      "sourceReference",
      1000
    ),
    sourceSnapshotHash,
    metricKey: normalizedKey(input.metricKey, "metricKey", METRIC_KEY_PATTERN),
    metricValue: normalizedDecimal(input.metricValue).toString(),
    unitCode,
    geographyScope,
    geographyCode: normalizedText(
      input.geographyCode,
      "geographyCode",
      64
    ),
    method: normalizedText(input.method, "method", 2000),
    licenseType: normalizedText(input.licenseType, "licenseType", 128),
    allowedUsage: input.allowedUsage,
    observedAt: observedAt.toISOString(),
    collectedAt: collectedAt.toISOString()
  };
}

function supersedeContent(
  input: SupersedeMarketObservationInput
): Omit<MarketObservationContentInput, "marketId"> {
  return {
    ...(input.segmentId === undefined ? {} : { segmentId: input.segmentId }),
    ...(input.channelId === undefined ? {} : { channelId: input.channelId }),
    sourceType: input.sourceType,
    sourceReference: input.sourceReference,
    sourceSnapshotHash: input.sourceSnapshotHash,
    metricKey: input.metricKey,
    metricValue: input.metricValue,
    unitCode: input.unitCode,
    geographyScope: input.geographyScope,
    geographyCode: input.geographyCode,
    method: input.method,
    licenseType: input.licenseType,
    allowedUsage: input.allowedUsage,
    observedAt: input.observedAt,
    collectedAt: input.collectedAt
  };
}

async function assertMarketReferences(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  content: ReturnType<typeof normalizedObservationContent>
): Promise<void> {
  const market = await transaction.market.findFirst({
    where: {
      id: content.marketId,
      organizationId
    },
    select: { id: true, status: true }
  });
  if (market === null) {
    throw new MarketInvalidReferenceError(
      "Market was not found in the active organization."
    );
  }
  if (market.status !== "ACTIVE") {
    throw new MarketStateConflictError(
      "Market must be ACTIVE before Observations can be created.",
      "MARKET_NOT_ACTIVE"
    );
  }
  if (content.segmentId !== undefined) {
    const segment = await transaction.marketSegment.findFirst({
      where: {
        id: content.segmentId,
        marketId: content.marketId,
        organizationId
      },
      select: { id: true }
    });
    if (segment === null) {
      throw new MarketInvalidReferenceError(
        "Market Segment does not belong to the active Market and organization."
      );
    }
  }
  if (content.channelId !== undefined) {
    const channel = await transaction.channel.findFirst({
      where: {
        id: content.channelId,
        marketId: content.marketId,
        organizationId
      },
      select: { id: true }
    });
    if (channel === null) {
      throw new MarketInvalidReferenceError(
        "Channel does not belong to the active Market and organization."
      );
    }
  }
}

function observationRevisionHash(value: {
  id: string;
  organizationId: string;
  observationKey: string;
  revisionNo: number;
  supersedesObservationId: string | null;
  status: string;
  aggregateVersion: number;
  content: ReturnType<typeof normalizedObservationContent>;
}): string {
  return canonicalJsonHash(value);
}

export async function createMarket(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateMarketInput,
  options: MarketCommandOptions = {}
): Promise<MarketCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  if (input.countryId !== undefined) {
    assertUuid(input.countryId, "countryId");
  }
  const currencyCode = normalizedUpper(
    input.currencyCode,
    "currencyCode",
    CURRENCY_PATTERN
  );
  const locale = input.locale.normalize("NFKC").trim();
  if (locale.length > 35 || !LOCALE_PATTERN.test(locale)) {
    throw new MarketValidationError("locale has an invalid BCP 47 format.");
  }
  const request = {
    key: normalizedKey(input.key, "key"),
    name: normalizedText(input.name, "name", 200),
    ...(input.countryId === undefined ? {} : { countryId: input.countryId }),
    currencyCode,
    locale,
    timezone: normalizedTimeZone(input.timezone)
  };
  const id = randomUUID();
  const response: MarketCommandResult = {
    id,
    resourceType: "MARKET",
    status: "DRAFT",
    aggregateVersion: 1,
    correlationId: tenant.correlationId
  };
  try {
    return await executeIdempotentKernelCommand<MarketCommandResult>(prisma, {
      tenant,
      scope: "market.create",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined
        ? {}
        : { causationId: options.causationId }),
      audit: {
        action: "MARKET_CREATED",
        resourceType: "MARKET",
        resourceId: id,
        summary: { status: "DRAFT", aggregateVersion: 1 }
      },
      revision: {
        entityType: "MARKET",
        entityId: id,
        entityVersion: 1,
        payloadHash: canonicalJsonHash(request),
        changeSummary: { operation: "CREATE", status: "DRAFT" }
      },
      event: {
        source: MARKET_EVENT_SOURCE,
        type: "market.created.v1",
        subject: `market/${id}`,
        aggregateType: "MARKET",
        aggregateId: id,
        aggregateVersion: 1,
        classification: "INTERNAL",
        payload: { id, aggregateVersion: 1, status: "DRAFT", domain: MARKET_DOMAIN }
      },
      execute: async (transaction) => {
        if (request.countryId !== undefined) {
          const country = await transaction.country.findFirst({
            where: { id: request.countryId, status: "ACTIVE" },
            select: { id: true }
          });
          if (country === null) {
            throw new MarketInvalidReferenceError(
              "An ACTIVE Country with this id was not found."
            );
          }
        }
        await transaction.market.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            ...request
          }
        });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new MarketNaturalKeyConflictError(
        "MARKET_KEY_CONFLICT",
        "A Market with this key already exists."
      );
    }
    throw error;
  }
}

export async function activateMarket(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: VersionedMarketCommandInput,
  options: MarketCommandOptions = {}
): Promise<MarketCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.id, "marketId");
  assertExpectedVersion(input.expectedVersion);
  const request = { id: input.id, expectedVersion: input.expectedVersion };
  const response: MarketCommandResult = {
    id: input.id,
    resourceType: "MARKET",
    status: "ACTIVE",
    aggregateVersion: input.expectedVersion + 1,
    correlationId: tenant.correlationId
  };
  return executeIdempotentKernelCommand<MarketCommandResult>(prisma, {
    tenant,
    scope: "market.activate",
    idempotencyKey,
    request,
    responseStatus: 200,
    ...(options.causationId === undefined
      ? {}
      : { causationId: options.causationId }),
    audit: {
      action: "MARKET_ACTIVATED",
      resourceType: "MARKET",
      resourceId: input.id,
      summary: { previousStatus: "DRAFT", status: "ACTIVE", aggregateVersion: response.aggregateVersion }
    },
    revision: {
      entityType: "MARKET",
      entityId: input.id,
      entityVersion: response.aggregateVersion,
      payloadHash: canonicalJsonHash({
        id: input.id,
        status: "ACTIVE",
        aggregateVersion: response.aggregateVersion
      }),
      changeSummary: { previousStatus: "DRAFT", status: "ACTIVE" }
    },
    event: {
      source: MARKET_EVENT_SOURCE,
      type: "market.status.changed.v1",
      subject: `market/${input.id}`,
      aggregateType: "MARKET",
      aggregateId: input.id,
      aggregateVersion: response.aggregateVersion,
      classification: "INTERNAL",
      payload: {
        id: input.id,
        aggregateVersion: response.aggregateVersion,
        status: "ACTIVE",
        domain: MARKET_DOMAIN
      }
    },
    execute: async (transaction) => {
      const updated = await transaction.market.updateMany({
        where: {
          id: input.id,
          organizationId: tenant.organizationId,
          status: "DRAFT",
          rowVersion: input.expectedVersion
        },
        data: { status: "ACTIVE", rowVersion: { increment: 1 } }
      });
      if (updated.count !== 1) {
        const existing = await transaction.market.findFirst({
          where: { id: input.id, organizationId: tenant.organizationId },
          select: { id: true, status: true, rowVersion: true }
        });
        if (existing === null) {
          throw new MarketNotFoundError("Market");
        }
        if (existing.rowVersion === input.expectedVersion) {
          throw new MarketStateConflictError(
            "Market must be DRAFT before activation.",
            "MARKET_NOT_DRAFT"
          );
        }
        throw new OptimisticConcurrencyError();
      }
      return response;
    }
  });
}

export async function createMarketSegment(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateMarketSegmentInput,
  options: MarketCommandOptions = {}
): Promise<MarketCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.marketId, "marketId");
  assertJsonObject(input.criteria, "criteria");
  const request = {
    marketId: input.marketId,
    key: normalizedKey(input.key, "key"),
    name: normalizedText(input.name, "name", 200),
    segmentType: input.segmentType,
    definition: normalizedText(input.definition, "definition", 4000),
    criteria: input.criteria
  };
  const id = randomUUID();
  const response: MarketCommandResult = {
    id,
    resourceType: "MARKET_SEGMENT",
    status: "DRAFT",
    aggregateVersion: 1,
    correlationId: tenant.correlationId
  };
  try {
    return await executeIdempotentKernelCommand<MarketCommandResult>(prisma, {
      tenant,
      scope: "market.segment.create",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: {
        action: "MARKET_SEGMENT_CREATED",
        resourceType: "MARKET_SEGMENT",
        resourceId: id,
        summary: { marketId: input.marketId, status: "DRAFT", aggregateVersion: 1 }
      },
      revision: {
        entityType: "MARKET_SEGMENT",
        entityId: id,
        entityVersion: 1,
        payloadHash: canonicalJsonHash(request),
        changeSummary: { operation: "CREATE", status: "DRAFT" }
      },
      event: {
        source: MARKET_EVENT_SOURCE,
        type: "market.segment.created.v1",
        subject: `market-segment/${id}`,
        aggregateType: "MARKET_SEGMENT",
        aggregateId: id,
        aggregateVersion: 1,
        classification: "INTERNAL",
        payload: { id, marketId: input.marketId, aggregateVersion: 1, status: "DRAFT", domain: MARKET_DOMAIN }
      },
      execute: async (transaction) => {
        const market = await transaction.market.findFirst({
          where: { id: input.marketId, organizationId: tenant.organizationId },
          select: { id: true }
        });
        if (market === null) {
          throw new MarketInvalidReferenceError(
            "Market was not found in the active organization."
          );
        }
        await transaction.marketSegment.create({
          data: { id, organizationId: tenant.organizationId, ...request }
        });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new MarketNaturalKeyConflictError(
        "MARKET_SEGMENT_KEY_CONFLICT",
        "A Segment with this key already exists in the Market."
      );
    }
    throw error;
  }
}

export async function createChannel(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateMarketChannelInput,
  options: MarketCommandOptions = {}
): Promise<MarketCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.marketId, "marketId");
  const request = {
    marketId: input.marketId,
    key: normalizedKey(input.key, "key"),
    name: normalizedText(input.name, "name", 200),
    channelType: input.channelType
  };
  const id = randomUUID();
  const response: MarketCommandResult = {
    id,
    resourceType: "MARKET_CHANNEL",
    status: "DRAFT",
    aggregateVersion: 1,
    correlationId: tenant.correlationId
  };
  try {
    return await executeIdempotentKernelCommand<MarketCommandResult>(prisma, {
      tenant,
      scope: "market.channel.create",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: {
        action: "MARKET_CHANNEL_CREATED",
        resourceType: "MARKET_CHANNEL",
        resourceId: id,
        summary: { marketId: input.marketId, status: "DRAFT", aggregateVersion: 1 }
      },
      revision: {
        entityType: "MARKET_CHANNEL",
        entityId: id,
        entityVersion: 1,
        payloadHash: canonicalJsonHash(request),
        changeSummary: { operation: "CREATE", status: "DRAFT" }
      },
      event: {
        source: MARKET_EVENT_SOURCE,
        type: "market.channel.created.v1",
        subject: `market-channel/${id}`,
        aggregateType: "MARKET_CHANNEL",
        aggregateId: id,
        aggregateVersion: 1,
        classification: "INTERNAL",
        payload: { id, marketId: input.marketId, aggregateVersion: 1, status: "DRAFT", domain: MARKET_DOMAIN }
      },
      execute: async (transaction) => {
        const market = await transaction.market.findFirst({
          where: { id: input.marketId, organizationId: tenant.organizationId },
          select: { id: true }
        });
        if (market === null) {
          throw new MarketInvalidReferenceError(
            "Market was not found in the active organization."
          );
        }
        await transaction.channel.create({
          data: { id, organizationId: tenant.organizationId, ...request }
        });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new MarketNaturalKeyConflictError(
        "MARKET_CHANNEL_KEY_CONFLICT",
        "A Channel with this key already exists in the Market."
      );
    }
    throw error;
  }
}

export async function createMarketObservation(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateMarketObservationInput,
  options: MarketCommandOptions = {}
): Promise<MarketCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  const content = normalizedObservationContent(input);
  const observationKey = normalizedKey(
    input.observationKey,
    "observationKey",
    OBSERVATION_KEY_PATTERN
  );
  const request = { observationKey, ...content };
  const id = randomUUID();
  const response: MarketCommandResult = {
    id,
    resourceType: "MARKET_OBSERVATION",
    status: "DRAFT",
    aggregateVersion: 1,
    revisionNo: 1,
    correlationId: tenant.correlationId
  };
  try {
    return await executeIdempotentKernelCommand<MarketCommandResult>(prisma, {
      tenant,
      scope: "market.observation.create",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: {
        action: "MARKET_OBSERVATION_CREATED",
        resourceType: "MARKET_OBSERVATION",
        resourceId: id,
        summary: { status: "DRAFT", revisionNo: 1, aggregateVersion: 1 }
      },
      revision: {
        entityType: "MARKET_OBSERVATION",
        entityId: id,
        entityVersion: 1,
        payloadHash: observationRevisionHash({
          id,
          organizationId: tenant.organizationId,
          observationKey,
          revisionNo: 1,
          supersedesObservationId: null,
          status: "DRAFT",
          aggregateVersion: 1,
          content
        }),
        changeSummary: { operation: "CREATE", status: "DRAFT", revisionNo: 1 }
      },
      event: {
        source: MARKET_EVENT_SOURCE,
        type: "market.observation.created.v1",
        subject: `market-observation/${id}`,
        aggregateType: "MARKET_OBSERVATION",
        aggregateId: id,
        aggregateVersion: 1,
        classification: "CONFIDENTIAL",
        payload: {
          id,
          marketId: content.marketId,
          revisionNo: 1,
          aggregateVersion: 1,
          status: "DRAFT",
          sourceType: content.sourceType,
          observedAt: content.observedAt,
          collectedAt: content.collectedAt,
          domain: MARKET_DOMAIN
        }
      },
      execute: async (transaction) => {
        await assertMarketReferences(transaction, tenant.organizationId, content);
        await transaction.marketObservation.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            observationKey,
            revisionNo: 1,
            marketId: content.marketId,
            ...(content.segmentId === undefined ? {} : { segmentId: content.segmentId }),
            ...(content.channelId === undefined ? {} : { channelId: content.channelId }),
            sourceType: content.sourceType,
            sourceReference: content.sourceReference,
            sourceSnapshotHash: content.sourceSnapshotHash,
            metricKey: content.metricKey,
            metricValue: new Prisma.Decimal(content.metricValue),
            unitCode: content.unitCode,
            geographyScope: content.geographyScope,
            geographyCode: content.geographyCode,
            method: content.method,
            licenseType: content.licenseType,
            allowedUsage: content.allowedUsage,
            observedAt: new Date(content.observedAt),
            collectedAt: new Date(content.collectedAt)
          }
        });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new MarketNaturalKeyConflictError(
        "MARKET_OBSERVATION_KEY_CONFLICT",
        "An Observation with this key and revision already exists."
      );
    }
    throw error;
  }
}

export async function createSupersedingMarketObservation(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: SupersedeMarketObservationInput,
  options: MarketCommandOptions = {}
): Promise<MarketCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.observationId, "observationId");
  assertExpectedVersion(input.expectedVersion);
  const id = randomUUID();
  let revisionHash: string | undefined;
  let eventContent: NormalizedObservationContent | undefined;
  const contentWithoutMarket = supersedeContent(input);
  const request = { observationId: input.observationId, expectedVersion: input.expectedVersion, ...contentWithoutMarket };
  try {
    return await executeIdempotentKernelCommand<MarketCommandResult>(prisma, {
      tenant,
      scope: "market.observation.supersede",
      idempotencyKey,
      request,
      responseStatus: 201,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: (response) => ({
        action: "MARKET_OBSERVATION_REVISION_CREATED",
        resourceType: "MARKET_OBSERVATION",
        resourceId: response.id,
        summary: { status: "DRAFT", revisionNo: response.revisionNo, aggregateVersion: 1 }
      }),
      revision: (response) => {
        if (revisionHash === undefined) {
          throw new Error("Observation revision hash was not built in the command transaction.");
        }
        return {
          entityType: "MARKET_OBSERVATION",
          entityId: response.id,
          entityVersion: 1,
          payloadHash: revisionHash,
          changeSummary: { operation: "CREATE_REVISION", status: "DRAFT", revisionNo: response.revisionNo }
        };
      },
      event: (response) => {
        if (eventContent === undefined) {
          throw new Error(
            "Observation event content was not built in the command transaction."
          );
        }
        return {
          source: MARKET_EVENT_SOURCE,
          type: "market.observation.revision.created.v1",
          subject: `market-observation/${response.id}`,
          aggregateType: "MARKET_OBSERVATION",
          aggregateId: response.id,
          aggregateVersion: 1,
          classification: "CONFIDENTIAL",
          payload: {
            id: response.id,
            marketId: eventContent.marketId,
            revisionNo: response.revisionNo ?? 0,
            aggregateVersion: 1,
            status: "DRAFT",
            sourceType: eventContent.sourceType,
            observedAt: eventContent.observedAt,
            collectedAt: eventContent.collectedAt,
            domain: MARKET_DOMAIN
          }
        };
      },
      execute: async (transaction) => {
        const rows = await transaction.$queryRaw<Array<{
          id: string;
          market_id: string;
          observation_key: string;
          revision_no: number;
          status: string;
          row_version: number;
        }>>`
          SELECT "id", "market_id", "observation_key", "revision_no", "status", "row_version"
          FROM "market_observation"
          WHERE "organization_id" = ${tenant.organizationId}::uuid
            AND "id" = ${input.observationId}::uuid
          FOR UPDATE
        `;
        const previous = rows[0];
        if (previous === undefined) {
          throw new MarketNotFoundError("Market Observation");
        }
        if (previous.row_version !== input.expectedVersion) {
          throw new OptimisticConcurrencyError();
        }
        if (previous.status !== "PUBLISHED") {
          throw new MarketStateConflictError(
            "Only a PUBLISHED Observation can be superseded.",
            "MARKET_OBSERVATION_NOT_PUBLISHED"
          );
        }
        const content = normalizedObservationContent({
          marketId: previous.market_id,
          ...contentWithoutMarket
        } as MarketObservationContentInput);
        eventContent = content;
        await assertMarketReferences(transaction, tenant.organizationId, content);
        const revisionNo = previous.revision_no + 1;
        revisionHash = observationRevisionHash({
          id,
          organizationId: tenant.organizationId,
          observationKey: previous.observation_key,
          revisionNo,
          supersedesObservationId: previous.id,
          status: "DRAFT",
          aggregateVersion: 1,
          content
        });
        await transaction.marketObservation.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            marketId: content.marketId,
            ...(content.segmentId === undefined ? {} : { segmentId: content.segmentId }),
            ...(content.channelId === undefined ? {} : { channelId: content.channelId }),
            observationKey: previous.observation_key,
            revisionNo,
            supersedesObservationId: previous.id,
            sourceType: content.sourceType,
            sourceReference: content.sourceReference,
            sourceSnapshotHash: content.sourceSnapshotHash,
            metricKey: content.metricKey,
            metricValue: new Prisma.Decimal(content.metricValue),
            unitCode: content.unitCode,
            geographyScope: content.geographyScope,
            geographyCode: content.geographyCode,
            method: content.method,
            licenseType: content.licenseType,
            allowedUsage: content.allowedUsage,
            observedAt: new Date(content.observedAt),
            collectedAt: new Date(content.collectedAt)
          }
        });
        return {
          id,
          resourceType: "MARKET_OBSERVATION",
          status: "DRAFT",
          aggregateVersion: 1,
          revisionNo,
          correlationId: tenant.correlationId
        };
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) {
      throw new MarketStateConflictError(
        "A competing Observation revision already supersedes this version.",
        "MARKET_OBSERVATION_REVISION_CONFLICT"
      );
    }
    throw error;
  }
}

export async function publishMarketObservation(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: VersionedMarketCommandInput,
  options: MarketCommandOptions = {}
): Promise<PublishObservationResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.id, "observationId");
  assertExpectedVersion(input.expectedVersion);
  const request = { id: input.id, expectedVersion: input.expectedVersion };
  let publishedHash: string | undefined;
  let supersededHash: string | undefined;
  let publishedEventContent: NormalizedObservationContent | undefined;
  let supersededEventContent: NormalizedObservationContent | undefined;
  let supersededEventRevisionNo: number | undefined;
  return executeIdempotentKernelCommand<PublishObservationResult>(prisma, {
    tenant,
    scope: "market.observation.publish",
    idempotencyKey,
    request,
    responseStatus: 200,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: (response) => [
      {
        action: "MARKET_OBSERVATION_PUBLISHED",
        resourceType: "MARKET_OBSERVATION",
        resourceId: response.id,
        summary: { previousStatus: "DRAFT", status: "PUBLISHED", aggregateVersion: response.aggregateVersion, revisionNo: response.revisionNo }
      },
      ...(response.supersededObservationId === null ? [] : [{
        action: "MARKET_OBSERVATION_SUPERSEDED",
        resourceType: "MARKET_OBSERVATION",
        resourceId: response.supersededObservationId,
        summary: { previousStatus: "PUBLISHED", status: "SUPERSEDED", aggregateVersion: response.supersededAggregateVersion }
      }])
    ],
    revision: (response) => {
      if (publishedHash === undefined) {
        throw new Error("Published Observation hash was not built in the command transaction.");
      }
      return [
        {
          entityType: "MARKET_OBSERVATION",
          entityId: response.id,
          entityVersion: response.aggregateVersion,
          payloadHash: publishedHash,
          changeSummary: { previousStatus: "DRAFT", status: "PUBLISHED", revisionNo: response.revisionNo }
        },
        ...(response.supersededObservationId === null || response.supersededAggregateVersion === null || supersededHash === undefined ? [] : [{
          entityType: "MARKET_OBSERVATION",
          entityId: response.supersededObservationId,
          entityVersion: response.supersededAggregateVersion,
          payloadHash: supersededHash,
          changeSummary: { previousStatus: "PUBLISHED", status: "SUPERSEDED" }
        }])
      ];
    },
    event: (response) => {
      if (publishedEventContent === undefined) {
        throw new Error(
          "Published Observation event content was not built in the command transaction."
        );
      }
      const published = {
        source: MARKET_EVENT_SOURCE,
        type: "market.observation.published.v1",
        subject: `market-observation/${response.id}`,
        aggregateType: "MARKET_OBSERVATION",
        aggregateId: response.id,
        aggregateVersion: response.aggregateVersion,
        classification: "CONFIDENTIAL" as const,
        payload: {
          id: response.id,
          marketId: publishedEventContent.marketId,
          revisionNo: response.revisionNo ?? 0,
          aggregateVersion: response.aggregateVersion,
          status: "PUBLISHED",
          sourceType: publishedEventContent.sourceType,
          observedAt: publishedEventContent.observedAt,
          collectedAt: publishedEventContent.collectedAt,
          domain: MARKET_DOMAIN
        }
      };
      if (
        response.supersededObservationId === null ||
        response.supersededAggregateVersion === null
      ) {
        return [published];
      }
      if (supersededEventContent === undefined) {
        throw new Error(
          "Superseded Observation event content was not built in the command transaction."
        );
      }
      return [
        published,
        {
          source: MARKET_EVENT_SOURCE,
          type: "market.observation.superseded.v1",
          subject: `market-observation/${response.supersededObservationId}`,
          aggregateType: "MARKET_OBSERVATION",
          aggregateId: response.supersededObservationId,
          aggregateVersion: response.supersededAggregateVersion,
          classification: "CONFIDENTIAL" as const,
          payload: {
            id: response.supersededObservationId,
            marketId: supersededEventContent.marketId,
            revisionNo: supersededEventRevisionNo ?? 0,
            aggregateVersion: response.supersededAggregateVersion,
            status: "SUPERSEDED",
            sourceType: supersededEventContent.sourceType,
            observedAt: supersededEventContent.observedAt,
            collectedAt: supersededEventContent.collectedAt,
            domain: MARKET_DOMAIN
          }
        }
      ];
    },
    execute: async (transaction) => {
      const currentLocks = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "market_observation"
        WHERE "organization_id" = ${tenant.organizationId}::uuid
          AND "id" = ${input.id}::uuid
        FOR UPDATE
      `;
      if (currentLocks.length !== 1) {
        throw new MarketNotFoundError("Market Observation");
      }
      const current = await transaction.marketObservation.findFirstOrThrow({
        where: { organizationId: tenant.organizationId, id: input.id }
      });
      if (current.rowVersion !== input.expectedVersion) {
        throw new OptimisticConcurrencyError();
      }
      if (current.status !== "DRAFT") {
        throw new MarketStateConflictError(
          "Only a DRAFT Observation can be published.",
          "MARKET_OBSERVATION_NOT_DRAFT"
        );
      }
      const now = new Date();
      const content = observationContentFromRow(current);
      publishedEventContent = content;
      const aggregateVersion = current.rowVersion + 1;
      publishedHash = observationRevisionHash({
        id: current.id,
        organizationId: current.organizationId,
        observationKey: current.observationKey,
        revisionNo: current.revisionNo,
        supersedesObservationId: current.supersedesObservationId,
        status: "PUBLISHED",
        aggregateVersion,
        content
      });
      let previous: MarketObservation | null = null;
      if (current.supersedesObservationId !== null) {
        const previousLocks = await transaction.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "market_observation"
          WHERE "organization_id" = ${tenant.organizationId}::uuid
            AND "id" = ${current.supersedesObservationId}::uuid
          FOR UPDATE
        `;
        previous = previousLocks.length === 1
          ? await transaction.marketObservation.findFirst({
              where: {
                organizationId: tenant.organizationId,
                id: current.supersedesObservationId
              }
            })
          : null;
        if (previous === null || previous.status !== "PUBLISHED") {
          throw new MarketStateConflictError(
            "The superseded Observation is no longer PUBLISHED.",
            "MARKET_OBSERVATION_NOT_PUBLISHED"
          );
        }
      }
      await transaction.marketObservation.update({
        where: { id: current.id },
        data: { status: "PUBLISHED", publishedAt: now, rowVersion: { increment: 1 } }
      });
      if (previous !== null) {
        const previousVersion = previous.rowVersion + 1;
        supersededEventContent = observationContentFromRow(previous);
        supersededEventRevisionNo = previous.revisionNo;
        supersededHash = observationRevisionHash({
          id: previous.id,
          organizationId: previous.organizationId,
          observationKey: previous.observationKey,
          revisionNo: previous.revisionNo,
          supersedesObservationId: previous.supersedesObservationId,
          status: "SUPERSEDED",
          aggregateVersion: previousVersion,
          content: supersededEventContent
        });
        await transaction.marketObservation.update({
          where: { id: previous.id },
          data: { status: "SUPERSEDED", supersededAt: now, rowVersion: { increment: 1 } }
        });
      }
      return {
        id: current.id,
        resourceType: "MARKET_OBSERVATION",
        status: "PUBLISHED",
        aggregateVersion,
        revisionNo: current.revisionNo,
        supersededObservationId: previous?.id ?? null,
        supersededAggregateVersion: previous === null ? null : previous.rowVersion + 1,
        correlationId: tenant.correlationId
      };
    }
  });
}

function observationContentFromRow(
  row: MarketObservation
): NormalizedObservationContent {
  return {
    marketId: row.marketId,
    ...(row.segmentId === null ? {} : { segmentId: row.segmentId }),
    ...(row.channelId === null ? {} : { channelId: row.channelId }),
    sourceType: row.sourceType,
    sourceReference: row.sourceReference,
    sourceSnapshotHash: row.sourceSnapshotHash,
    metricKey: row.metricKey,
    metricValue: row.metricValue.toString(),
    unitCode: row.unitCode,
    geographyScope: row.geographyScope,
    geographyCode: row.geographyCode,
    method: row.method,
    licenseType: row.licenseType,
    allowedUsage: row.allowedUsage as Prisma.InputJsonValue,
    observedAt: row.observedAt.toISOString(),
    collectedAt: row.collectedAt.toISOString()
  };
}

export async function listCountries(
  prisma: PrismaClient,
  page: CursorPageInput = {}
): Promise<CursorPage<Country>> {
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  const rows = await prisma.country.findMany({
    where: {
      ...(cursor === null ? {} : {
        OR: [
          { createdAt: { gt: new Date(cursor.createdAt) } },
          { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }
        ]
      })
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1
  });
  const hasNext = rows.length > limit;
  const items = hasNext ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
}

export async function getCountry(
  prisma: PrismaClient,
  id: string
): Promise<Country> {
  assertUuid(id, "countryId");
  const country = await prisma.country.findUnique({ where: { id } });
  if (country === null) {
    throw new MarketNotFoundError("Country");
  }
  return country;
}

export async function listMarkets(
  prisma: PrismaClient,
  tenant: TenantContext,
  page: CursorPageInput = {}
): Promise<CursorPage<Market>> {
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const rows = await transaction.market.findMany({
      where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit + 1
    });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function getMarket(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<Market> {
  assertUuid(id, "marketId");
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const value = await transaction.market.findFirst({
      where: { id, organizationId: tenant.organizationId }
    });
    if (value === null) {
      throw new MarketNotFoundError("Market");
    }
    return value;
  });
}

export async function listMarketSegments(
  prisma: PrismaClient,
  tenant: TenantContext,
  marketId: string,
  page: CursorPageInput = {}
): Promise<CursorPage<MarketSegment>> {
  assertUuid(marketId, "marketId");
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const rows = await transaction.marketSegment.findMany({
      where: {
        organizationId: tenant.organizationId,
        marketId,
        ...(cursor === null ? {} : {
          OR: [
            { createdAt: { gt: new Date(cursor.createdAt) } },
            { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }
          ]
        })
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit + 1
    });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function listMarketChannels(
  prisma: PrismaClient,
  tenant: TenantContext,
  marketId: string,
  page: CursorPageInput = {}
): Promise<CursorPage<Channel>> {
  assertUuid(marketId, "marketId");
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const rows = await transaction.channel.findMany({
      where: {
        organizationId: tenant.organizationId,
        marketId,
        ...(cursor === null ? {} : {
          OR: [
            { createdAt: { gt: new Date(cursor.createdAt) } },
            { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }
          ]
        })
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit + 1
    });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function listMarketObservations(
  prisma: PrismaClient,
  tenant: TenantContext,
  page: CursorPageInput = {}
): Promise<CursorPage<MarketObservation>> {
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const rows = await transaction.marketObservation.findMany({
      where: {
        organizationId: tenant.organizationId,
        ...(cursor === null ? {} : {
          OR: [
            { createdAt: { gt: new Date(cursor.createdAt) } },
            { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }
          ]
        })
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit + 1
    });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function getMarketObservation(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<MarketObservation> {
  assertUuid(id, "observationId");
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const value = await transaction.marketObservation.findFirst({
      where: { id, organizationId: tenant.organizationId }
    });
    if (value === null) {
      throw new MarketNotFoundError("Market Observation");
    }
    return value;
  });
}
