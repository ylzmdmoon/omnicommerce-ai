import { Inject, Injectable } from "@nestjs/common";
import type {
  AttributeDefinitionListResponse,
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
  PartyResponse,
  TenantContext
} from "@omnicommerce/contracts";
import {
  createAttributeDefinition,
  createAttributeRequirement,
  createBrand,
  createExternalIdentifier,
  createFacility,
  createParty,
  createProductDesign,
  createProductDesignRevision,
  createProductFamily,
  createProductModel,
  createProductVariant,
  createSchemaPack,
  createSchemaPackVersion,
  createTradeItem,
  getParty,
  IdempotencyConflictError,
  listAttributeDefinitions,
  OptimisticConcurrencyError,
  Prisma,
  ProductCoreInvalidReferenceError,
  ProductCoreNotFoundError,
  ProductCoreStateConflictError,
  ProductCoreValidationError,
  releaseProductDesignRevision
} from "@omnicommerce/database";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import {
  concurrencyConflict,
  idempotencyConflict,
  invalidReference,
  resourceConflict,
  resourceNotFound,
  resourceStateConflict,
  validationFailed
} from "../platform/platform.problem.js";

function isRequirementVersionImmutableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const metadata =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? JSON.stringify(error.meta ?? {})
      : "";
  return `${message} ${metadata}`.includes(
    "CW004B_REQUIREMENT_VERSION_IMMUTABLE"
  );
}

@Injectable()
export class ProductCoreService {
  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService
  ) {}

  createParty(
    tenant: TenantContext,
    key: string,
    input: CreatePartyInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() => createParty(this.prisma, tenant, key, input));
  }

  createFacility(
    tenant: TenantContext,
    key: string,
    input: CreateFacilityInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() => createFacility(this.prisma, tenant, key, input));
  }

  createBrand(
    tenant: TenantContext,
    key: string,
    input: CreateBrandInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() => createBrand(this.prisma, tenant, key, input));
  }

  createProductFamily(
    tenant: TenantContext,
    key: string,
    input: CreateProductFamilyInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createProductFamily(this.prisma, tenant, key, input)
    );
  }

  createProductDesign(
    tenant: TenantContext,
    key: string,
    input: CreateProductDesignInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createProductDesign(this.prisma, tenant, key, input)
    );
  }

  createProductDesignRevision(
    tenant: TenantContext,
    key: string,
    input: CreateProductDesignRevisionInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createProductDesignRevision(this.prisma, tenant, key, input)
    );
  }

  releaseProductDesignRevision(
    tenant: TenantContext,
    key: string,
    id: string,
    expectedVersion: number
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      releaseProductDesignRevision(
        this.prisma,
        tenant,
        key,
        id,
        expectedVersion
      )
    );
  }

  createProductModel(
    tenant: TenantContext,
    key: string,
    input: CreateProductModelInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createProductModel(this.prisma, tenant, key, input)
    );
  }

  createAttributeDefinition(
    tenant: TenantContext,
    key: string,
    input: CreateAttributeDefinitionInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createAttributeDefinition(this.prisma, tenant, key, input)
    );
  }

  createProductVariant(
    tenant: TenantContext,
    key: string,
    input: CreateProductVariantInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createProductVariant(this.prisma, tenant, key, input)
    );
  }

  createTradeItem(
    tenant: TenantContext,
    key: string,
    input: CreateTradeItemInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() => createTradeItem(this.prisma, tenant, key, input));
  }

  createExternalIdentifier(
    tenant: TenantContext,
    key: string,
    input: CreateExternalIdentifierInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createExternalIdentifier(this.prisma, tenant, key, input)
    );
  }

  createSchemaPack(
    tenant: TenantContext,
    key: string,
    input: CreateSchemaPackInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() => createSchemaPack(this.prisma, tenant, key, input));
  }

  createSchemaPackVersion(
    tenant: TenantContext,
    key: string,
    input: CreateSchemaPackVersionInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createSchemaPackVersion(this.prisma, tenant, key, input)
    );
  }

  createAttributeRequirement(
    tenant: TenantContext,
    key: string,
    input: CreateAttributeRequirementInput
  ): Promise<ProductCoreCommandResponse> {
    return this.run(() =>
      createAttributeRequirement(this.prisma, tenant, key, input)
    );
  }

  async party(tenant: TenantContext, id: string): Promise<PartyResponse> {
    const data = await this.run(() => getParty(this.prisma, tenant, id));
    return {
      data: data as unknown as PartyResponse["data"],
      meta: { correlationId: tenant.correlationId }
    };
  }

  attributeDefinitions(
    tenant: TenantContext
  ): Promise<AttributeDefinitionListResponse> {
    return this.run(async () => ({
      data: await listAttributeDefinitions(
        this.prisma,
        tenant
      ) as unknown as AttributeDefinitionListResponse["data"],
      meta: { correlationId: tenant.correlationId }
    }));
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ProductCoreValidationError) {
        throw validationFailed(error.message);
      }
      if (error instanceof ProductCoreInvalidReferenceError) {
        throw invalidReference(error.message);
      }
      if (error instanceof ProductCoreNotFoundError) {
        throw resourceNotFound(error.message);
      }
      if (
        error instanceof ProductCoreStateConflictError ||
        isRequirementVersionImmutableError(error)
      ) {
        throw resourceStateConflict(
          error instanceof ProductCoreStateConflictError
            ? error.message
            : "Attribute Requirements are immutable after their Schema Pack Version is released."
        );
      }
      if (error instanceof OptimisticConcurrencyError) {
        throw concurrencyConflict();
      }
      if (error instanceof IdempotencyConflictError) {
        throw idempotencyConflict();
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw resourceConflict(
          "A tenant-scoped code, key, revision, or signature already exists."
        );
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      ) {
        throw invalidReference(
          "A referenced resource is absent or belongs to another organization."
        );
      }
      throw error;
    }
  }
}
