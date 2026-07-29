import { randomUUID } from "node:crypto";

import type {
  CreateAttributeDefinitionInput,
  CreateAttributeRequirementInput,
  CreateBrandInput,
  CreateExternalIdentifierInput,
  CreateFacilityInput,
  CreatePartyInput,
  CreateProductDesignInput,
  CreateProductDesignRevisionInput,
  CreateProductFamilyInput,
  CreateProductModelInput,
  CreateProductVariantInput,
  CreateSchemaPackInput,
  CreateSchemaPackVersionInput,
  CreateTradeItemInput,
  ProductCoreCommandResponse,
  RequirementCondition,
  TenantContext
} from "@omnicommerce/contracts";
import { Prisma, type PrismaClient } from "@prisma/client";

import {
  assertExpectedAggregateVersion,
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import { executeIdempotentKernelCommand } from "./platform-command.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const CODE_PATTERN = /^[A-Z][A-Z0-9._-]{0,63}$/u;
const KEY_PATTERN =
  /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/u;
const DATA_CLASS_PATTERN = /^[A-Z][A-Z0-9_]{1,31}$/u;
const EXTERNAL_IDENTIFIER_NAMESPACE_PATTERN =
  /^[a-z][a-z0-9._-]{1,63}$/u;

export class ProductCoreValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductCoreValidationError";
  }
}

export class ProductCoreNotFoundError extends Error {
  constructor(resourceType: string) {
    super(`${resourceType} was not found in the active organization`);
    this.name = "ProductCoreNotFoundError";
  }
}

export class ProductCoreInvalidReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductCoreInvalidReferenceError";
  }
}

export class ProductCoreStateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductCoreStateConflictError";
  }
}

function normalizedCode(code: string): string {
  const normalized = code.normalize("NFKC").trim().toUpperCase();
  if (!CODE_PATTERN.test(normalized)) {
    throw new ProductCoreValidationError(
      "Code must match ^[A-Z][A-Z0-9._-]{0,63}$ after normalization."
    );
  }
  return normalized;
}

function normalizedKey(key: string): string {
  const normalized = key.normalize("NFKC").trim().toLowerCase();
  if (
    normalized.length < 3 ||
    normalized.length > 160 ||
    !KEY_PATTERN.test(normalized)
  ) {
    throw new ProductCoreValidationError(
      "Namespaced key must contain at least two lowercase dot-separated segments."
    );
  }
  return normalized;
}

function normalizedName(name: string): string {
  const normalized = name.normalize("NFKC").trim();
  if (normalized.length < 1 || normalized.length > 200) {
    throw new ProductCoreValidationError(
      "Name must contain 1-200 characters."
    );
  }
  return normalized;
}

function normalizedExternalIdentifierNamespace(
  namespace: string
): string {
  const normalized = namespace.normalize("NFKC").trim().toLowerCase();
  if (!EXTERNAL_IDENTIFIER_NAMESPACE_PATTERN.test(normalized)) {
    throw new ProductCoreValidationError(
      "External Identifier namespace must match ^[a-z][a-z0-9._-]{1,63}$ after normalization."
    );
  }
  return normalized;
}

function normalizedExternalIdentifierValue(value: string): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length < 1 || normalized.length > 128) {
    throw new ProductCoreValidationError(
      "External Identifier value must contain 1-128 characters after normalization."
    );
  }
  return normalized;
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function assertCondition(
  condition: unknown,
  depth = 0
): asserts condition is RequirementCondition {
  if (depth > 8) {
    throw new ProductCoreValidationError(
      "Requirement condition exceeds maximum depth 8."
    );
  }
  if (
    condition === null ||
    typeof condition !== "object" ||
    typeof Reflect.get(condition, "op") !== "string"
  ) {
    throw new ProductCoreValidationError("Requirement condition is invalid.");
  }
  const node = condition as Record<string, unknown>;
  const op = node.op;
  const allowedKeys: Record<string, readonly string[]> = {
    and: ["op", "args"],
    or: ["op", "args"],
    not: ["op", "arg"],
    exists: ["op", "attribute"],
    eq: ["op", "attribute", "value"],
    ne: ["op", "attribute", "value"],
    gt: ["op", "attribute", "value"],
    gte: ["op", "attribute", "value"],
    lt: ["op", "attribute", "value"],
    lte: ["op", "attribute", "value"],
    in: ["op", "attribute", "values"],
    not_in: ["op", "attribute", "values"]
  };
  const allowed = allowedKeys[String(op)];
  if (
    allowed === undefined ||
    Object.keys(node).some((key) => !allowed.includes(key))
  ) {
    throw new ProductCoreValidationError(
      "Requirement condition contains an unsupported operator or field."
    );
  }
  if (op === "and" || op === "or") {
    if (
      !Array.isArray(node.args) ||
      node.args.length < 1 ||
      node.args.length > 20
    ) {
      throw new ProductCoreValidationError(
        "Boolean condition groups require 1-20 arguments."
      );
    }
    for (const item of node.args) {
      assertCondition(item, depth + 1);
    }
    return;
  }
  if (op === "not") {
    if (!Object.hasOwn(node, "arg")) {
      throw new ProductCoreValidationError(
        "Not conditions require an arg."
      );
    }
    assertCondition(node.arg, depth + 1);
    return;
  }
  if (typeof node.attribute !== "string") {
    throw new ProductCoreValidationError("Requirement condition is invalid.");
  }
  normalizedKey(node.attribute);
  if (
    (op === "in" || op === "not_in") &&
    (!Array.isArray(node.values) ||
      node.values.length < 1 ||
      node.values.length > 100)
  ) {
    throw new ProductCoreValidationError(
      "Set conditions require 1-100 values."
    );
  }
  if (
    ["eq", "ne", "gt", "gte", "lt", "lte"].includes(String(op)) &&
    !Object.hasOwn(node, "value")
  ) {
    throw new ProductCoreValidationError(
      "Comparison conditions require a value."
    );
  }
}

interface CreateCommand {
  prisma: PrismaClient;
  tenant: TenantContext;
  idempotencyKey: string;
  scope: string;
  resourceType: string;
  eventType: string;
  request: unknown;
  status?: string;
  execute: (
    transaction: Prisma.TransactionClient,
    id: string
  ) => Promise<void>;
}

async function executeCreate(
  command: CreateCommand
): Promise<ProductCoreCommandResponse> {
  const id = randomUUID();
  const response: ProductCoreCommandResponse = {
    data: {
      id,
      resourceType: command.resourceType,
      version: 1,
      ...(command.status === undefined ? {} : { status: command.status })
    },
    meta: { correlationId: command.tenant.correlationId }
  };
  return executeIdempotentKernelCommand(command.prisma, {
    tenant: command.tenant,
    scope: command.scope,
    idempotencyKey: command.idempotencyKey,
    request: command.request,
    responseStatus: 201,
    audit: {
      action: `${command.resourceType}.created`,
      resourceType: command.resourceType,
      resourceId: id,
      summary: { fields: ["id", "status"] }
    },
    revision: {
      entityType: command.resourceType,
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash(command.request),
      changeSummary: { operation: "CREATE" }
    },
    event: {
      source: "/omnicommerce/product-core",
      type: command.eventType,
      subject: `${command.resourceType}/${id}`,
      aggregateType: command.resourceType,
      aggregateId: id,
      aggregateVersion: 1,
      classification: "INTERNAL",
      payload: {
        id,
        aggregateVersion: 1,
        changed: ["CREATED"],
        impactDomains: ["PRODUCT_INTELLIGENCE"]
      }
    },
    execute: async (transaction) => {
      await command.execute(transaction, id);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<ProductCoreCommandResponse>;
}

export function createParty(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreatePartyInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    ...input,
    code: normalizedCode(input.code),
    name: normalizedName(input.name)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "party.create",
    resourceType: "party",
    eventType: "com.omnicommerce.party.created.v1",
    request,
    status: "ACTIVE",
    execute: async (transaction, id) => {
      await transaction.party.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createFacility(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateFacilityInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    ...input,
    code: normalizedCode(input.code),
    name: normalizedName(input.name)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "facility.create",
    resourceType: "facility",
    eventType: "com.omnicommerce.facility.created.v1",
    request,
    status: "PLANNED",
    execute: async (transaction, id) => {
      await transaction.facility.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createBrand(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateBrandInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    ...input,
    code: normalizedCode(input.code),
    name: normalizedName(input.name)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "brand.create",
    resourceType: "brand",
    eventType: "com.omnicommerce.brand.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.brand.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createProductFamily(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateProductFamilyInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    code: normalizedCode(input.code),
    name: normalizedName(input.name)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "product-family.create",
    resourceType: "product_family",
    eventType: "com.omnicommerce.product-family.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.productFamily.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createProductDesign(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateProductDesignInput
): Promise<ProductCoreCommandResponse> {
  const request = { ...input, code: normalizedCode(input.code) };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "product-design.create",
    resourceType: "product_design",
    eventType: "com.omnicommerce.product-design.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.productDesign.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createProductDesignRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateProductDesignRevisionInput
): Promise<ProductCoreCommandResponse> {
  if (!Number.isSafeInteger(input.revisionNo) || input.revisionNo < 1) {
    throw new ProductCoreValidationError(
      "revisionNo must be a positive integer."
    );
  }
  const request = input;
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "product-design-revision.create",
    resourceType: "product_design_revision",
    eventType: "com.omnicommerce.product-design-revision.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.productDesignRevision.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          designId: input.designId,
          revisionNo: input.revisionNo,
          content: asJson(input.content),
          contentHash: canonicalJsonHash(input.content)
        }
      });
    }
  });
}

export function createProductModel(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateProductModelInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    ...input,
    code: normalizedCode(input.code),
    name: normalizedName(input.name)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "product-model.create",
    resourceType: "product_model",
    eventType: "com.omnicommerce.product-model.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.productModel.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createAttributeDefinition(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateAttributeDefinitionInput
): Promise<ProductCoreCommandResponse> {
  const dataClass = input.dataClass ?? "INTERNAL";
  if (!DATA_CLASS_PATTERN.test(dataClass)) {
    throw new ProductCoreValidationError("dataClass is invalid.");
  }
  const request = {
    ...input,
    key: normalizedKey(input.key),
    name: normalizedName(input.name),
    dataClass
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "attribute-definition.create",
    resourceType: "attribute_definition",
    eventType: "com.omnicommerce.attribute-definition.created.v1",
    request,
    execute: async (transaction, id) => {
      await transaction.attributeDefinition.create({
        data: {
          id,
          scope: "TENANT",
          organizationId: tenant.organizationId,
          key: request.key,
          name: request.name,
          valueType: request.valueType,
          jsonSchema: asJson(request.jsonSchema),
          dataClass
        }
      });
    }
  });
}

export async function createProductVariant(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateProductVariantInput
): Promise<ProductCoreCommandResponse> {
  if (input.axes.length < 1) {
    throw new ProductCoreValidationError(
      "Product Variant requires at least one explicit axis."
    );
  }
  const duplicateIds = input.axes
    .map(({ attributeDefinitionId }) => attributeDefinitionId)
    .filter((id, index, all) => all.indexOf(id) !== index);
  if (duplicateIds.length > 0) {
    throw new ProductCoreValidationError(
      "Product Variant cannot repeat an attribute axis."
    );
  }
  const axes = [...input.axes]
    .map((axis) => ({
      ...axis,
      valueSignature: canonicalJsonHash(axis.value)
    }))
    .sort((left, right) =>
      left.attributeDefinitionId.localeCompare(right.attributeDefinitionId)
    );
  const variantSignature = canonicalJsonHash(
    axes.map(({ attributeDefinitionId, valueSignature }) => ({
      attributeDefinitionId,
      valueSignature
    }))
  );
  const request = {
    ...input,
    code: normalizedCode(input.code),
    name: normalizedName(input.name),
    axes,
    variantSignature
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "product-variant.create",
    resourceType: "product_variant",
    eventType: "com.omnicommerce.product-variant.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      const definitions = await transaction.attributeDefinition.findMany({
        where: {
          id: { in: axes.map(({ attributeDefinitionId }) => attributeDefinitionId) }
        },
        select: { id: true, scope: true, organizationId: true }
      });
      if (definitions.length !== axes.length) {
        throw new ProductCoreValidationError(
          "One or more variant axes are not visible in the active organization."
        );
      }
      const definitionsById = new Map(
        definitions.map((definition) => [definition.id, definition])
      );
      await transaction.productVariant.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          modelId: input.modelId,
          code: request.code,
          name: request.name,
          variantSignature
        }
      });
      for (const axis of axes) {
        const definition = definitionsById.get(axis.attributeDefinitionId);
        if (
          definition === undefined ||
          definition.scope !== axis.attributeScope ||
          (definition.organizationId !== null &&
            definition.organizationId !== tenant.organizationId)
        ) {
          throw new ProductCoreValidationError(
            "Variant axis scope does not match its attribute definition."
          );
        }
        await transaction.variantAxisValue.create({
          data: {
            organizationId: tenant.organizationId,
            variantId: id,
            attributeDefinitionId: axis.attributeDefinitionId,
            attributeScope: axis.attributeScope,
            attributeOrganizationId: definition.organizationId,
            value: asJson(axis.value),
            valueSignature: axis.valueSignature
          }
        });
      }
    }
  });
}

export function createTradeItem(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateTradeItemInput
): Promise<ProductCoreCommandResponse> {
  const request = { ...input, code: normalizedCode(input.code) };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "trade-item.create",
    resourceType: "trade_item",
    eventType: "com.omnicommerce.trade-item.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.tradeItem.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createExternalIdentifier(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateExternalIdentifierInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    ...input,
    namespace: normalizedExternalIdentifierNamespace(input.namespace),
    value: normalizedExternalIdentifierValue(input.value)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "external-identifier.create",
    resourceType: "external_identifier",
    eventType: "com.omnicommerce.external-identifier.created.v1",
    request,
    status: "ACTIVE",
    execute: async (transaction, id) => {
      await transaction.externalIdentifier.create({
        data: { id, organizationId: tenant.organizationId, ...request }
      });
    }
  });
}

export function createSchemaPack(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateSchemaPackInput
): Promise<ProductCoreCommandResponse> {
  const request = {
    key: normalizedKey(input.key),
    name: normalizedName(input.name)
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "schema-pack.create",
    resourceType: "schema_pack",
    eventType: "com.omnicommerce.schema-pack.created.v1",
    request,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.schemaPack.create({
        data: {
          id,
          scope: "TENANT",
          organizationId: tenant.organizationId,
          ...request
        }
      });
    }
  });
}

export async function createSchemaPackVersion(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateSchemaPackVersionInput
): Promise<ProductCoreCommandResponse> {
  if (!Number.isSafeInteger(input.versionNo) || input.versionNo < 1) {
    throw new ProductCoreValidationError(
      "versionNo must be a positive integer."
    );
  }
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "schema-pack-version.create",
    resourceType: "schema_pack_version",
    eventType: "com.omnicommerce.schema-pack-version.created.v1",
    request: input,
    status: "DRAFT",
    execute: async (transaction, id) => {
      await transaction.schemaPackVersion.create({
        data: {
          id,
          scope: "TENANT",
          organizationId: tenant.organizationId,
          schemaPackId: input.schemaPackId,
          versionNo: input.versionNo,
          schemaDocument: asJson(input.schemaDocument),
          contentHash: canonicalJsonHash(input.schemaDocument)
        }
      });
    }
  });
}

export function createAttributeRequirement(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateAttributeRequirementInput
): Promise<ProductCoreCommandResponse> {
  if (input.level === "CONDITIONAL_REQUIRED" && input.condition === undefined) {
    throw new ProductCoreValidationError(
      "CONDITIONAL_REQUIRED requires a restricted condition AST."
    );
  }
  if (input.condition !== undefined) {
    assertCondition(input.condition);
  }
  const request = {
    ...input,
    contextSignature: input.contextSignature ?? "default"
  };
  return executeCreate({
    prisma,
    tenant,
    idempotencyKey,
    scope: "attribute-requirement.create",
    resourceType: "attribute_requirement",
    eventType: "com.omnicommerce.attribute-requirement.created.v1",
    request,
    execute: async (transaction, id) => {
      const version = await transaction.schemaPackVersion.findFirst({
        where: {
          id: input.schemaPackVersionId,
          scope: "TENANT",
          organizationId: tenant.organizationId
        },
        select: { status: true }
      });
      if (version === null) {
        throw new ProductCoreInvalidReferenceError(
          "Schema Pack Version is absent or belongs to another organization."
        );
      }
      if (version.status !== "DRAFT") {
        throw new ProductCoreStateConflictError(
          "Attribute Requirements can be created only while their Schema Pack Version is DRAFT."
        );
      }
      const definition =
        await transaction.attributeDefinition.findFirst({
          where: { id: input.attributeDefinitionId },
          select: { scope: true, organizationId: true }
        });
      if (
        definition === null ||
        definition.scope !== input.attributeScope
      ) {
        throw new ProductCoreValidationError(
          "Attribute requirement references an invalid definition scope."
        );
      }
      await transaction.attributeRequirement.create({
        data: {
          id,
          scope: "TENANT",
          organizationId: tenant.organizationId,
          schemaPackVersionId: input.schemaPackVersionId,
          attributeDefinitionId: input.attributeDefinitionId,
          attributeScope: input.attributeScope,
          attributeOrganizationId: definition.organizationId,
          level: input.level,
          ...(input.condition === undefined
            ? {}
            : { conditionAst: asJson(input.condition) }),
          contextSignature: request.contextSignature
        }
      });
    }
  });
}

interface ReleaseCommand {
  prisma: PrismaClient;
  tenant: TenantContext;
  idempotencyKey: string;
  id: string;
  expectedVersion: number;
  kind: "product_design_revision" | "schema_pack_version";
}

async function executeRelease(
  command: ReleaseCommand
): Promise<ProductCoreCommandResponse> {
  const version = command.expectedVersion + 1;
  const response: ProductCoreCommandResponse = {
    data: {
      id: command.id,
      resourceType: command.kind,
      version,
      status: "RELEASED"
    },
    meta: { correlationId: command.tenant.correlationId }
  };
  return executeIdempotentKernelCommand(command.prisma, {
    tenant: command.tenant,
    scope: `${command.kind}.release`,
    idempotencyKey: command.idempotencyKey,
    request: { id: command.id, expectedVersion: command.expectedVersion },
    responseStatus: 200,
    audit: {
      action: `${command.kind}.released`,
      resourceType: command.kind,
      resourceId: command.id,
      summary: { status: "RELEASED" }
    },
    revision: {
      entityType: command.kind,
      entityId: command.id,
      entityVersion: version,
      payloadHash: canonicalJsonHash({
        id: command.id,
        status: "RELEASED"
      }),
      changeSummary: { operation: "RELEASE", status: "RELEASED" }
    },
    event: {
      source: "/omnicommerce/product-core",
      type: `com.omnicommerce.${command.kind.replaceAll("_", "-")}.released.v1`,
      subject: `${command.kind}/${command.id}`,
      aggregateType: command.kind,
      aggregateId: command.id,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: {
        id: command.id,
        aggregateVersion: version,
        changed: ["status"],
        status: "RELEASED",
        impactDomains: ["PRODUCT_INTELLIGENCE"]
      }
    },
    execute: async (transaction) => {
      const data = {
        status: "RELEASED" as const,
        releasedAt: new Date(),
        rowVersion: { increment: 1 }
      };
      const result =
        command.kind === "product_design_revision"
          ? await transaction.productDesignRevision.updateMany({
              where: {
                id: command.id,
                organizationId: command.tenant.organizationId,
                status: "DRAFT",
                rowVersion: command.expectedVersion
              },
              data
            })
          : await transaction.schemaPackVersion.updateMany({
              where: {
                id: command.id,
                organizationId: command.tenant.organizationId,
                status: "DRAFT",
                rowVersion: command.expectedVersion
              },
              data
            });
      assertExpectedAggregateVersion(result.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<ProductCoreCommandResponse>;
}

export function releaseProductDesignRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string,
  expectedVersion: number
): Promise<ProductCoreCommandResponse> {
  return executeRelease({
    prisma,
    tenant,
    idempotencyKey,
    id,
    expectedVersion,
    kind: "product_design_revision"
  });
}

export function releaseSchemaPackVersion(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  id: string,
  expectedVersion: number
): Promise<ProductCoreCommandResponse> {
  return executeRelease({
    prisma,
    tenant,
    idempotencyKey,
    id,
    expectedVersion,
    kind: "schema_pack_version"
  });
}

export async function getParty(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<Prisma.JsonObject> {
  const party = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.party.findFirst({
      where: { id, organizationId: tenant.organizationId }
    })
  );
  if (party === null) {
    throw new ProductCoreNotFoundError("Party");
  }
  return {
    id: party.id,
    code: party.code,
    type: party.type,
    name: party.name,
    status: party.status,
    version: party.rowVersion,
    createdAt: party.createdAt.toISOString(),
    updatedAt: party.updatedAt.toISOString()
  };
}

export async function listAttributeDefinitions(
  prisma: PrismaClient,
  tenant: TenantContext
): Promise<Prisma.JsonArray> {
  const definitions = await withTenantTransaction(
    prisma,
    tenant,
    (transaction) =>
      transaction.attributeDefinition.findMany({
        orderBy: [{ scope: "asc" }, { key: "asc" }]
      })
  );
  return definitions.map((definition) => ({
    id: definition.id,
    scope: definition.scope,
    key: definition.key,
    name: definition.name,
    valueType: definition.valueType,
    dataClass: definition.dataClass,
    version: definition.rowVersion
  }));
}

export { OptimisticConcurrencyError };
