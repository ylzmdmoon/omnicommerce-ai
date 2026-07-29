import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Res,
  UseInterceptors
} from "@nestjs/common";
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
  ProductCoreCommandResponse
} from "@omnicommerce/contracts";
import { formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import {
  CurrentAuthentication,
  RequirePermissions
} from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import {
  requireExpectedVersion,
  requireIdempotencyKey
} from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import {
  createAttributeDefinitionSchema,
  createAttributeRequirementSchema,
  createBrandSchema,
  createExternalIdentifierSchema,
  createFacilitySchema,
  createPartySchema,
  createProductDesignRevisionSchema,
  createProductDesignSchema,
  createProductFamilySchema,
  createProductModelSchema,
  createProductVariantSchema,
  createSchemaPackSchema,
  createSchemaPackVersionSchema,
  createTradeItemSchema
} from "./product-core.schemas.js";
import { ProductCoreService } from "./product-core.service.js";
import { ProductCoreVersionInterceptor } from "./product-core-version.interceptor.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw validationFailed(
      result.error.issues.map(({ path, message }) =>
        `${path.join(".") || "body"}: ${message}`
      ).join("; ")
    );
  }
  return result.data;
}

function requireUuid(id: string): string {
  if (!UUID_PATTERN.test(id)) {
    throw validationFailed("Resource id must be a UUID.");
  }
  return id;
}

function setVersion(
  response: Response,
  command: ProductCoreCommandResponse
): ProductCoreCommandResponse {
  response.setHeader("ETag", formatAggregateEtag(command.data.version));
  response.setHeader("Cache-Control", "no-store");
  return command;
}

@Controller("api/v1")
@UseInterceptors(ProductCoreVersionInterceptor)
export class ProductCoreController {
  constructor(
    @Inject(ProductCoreService)
    private readonly productCore: ProductCoreService
  ) {}

  @Post("parties")
  @RequirePermissions("party:edit")
  async createParty(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<ProductCoreCommandResponse> {
    return setVersion(
      response,
      await this.productCore.createParty(
        authentication.tenant,
        requireIdempotencyKey(key),
        parse(createPartySchema, body) as CreatePartyInput
      )
    );
  }

  @Get("parties/:id")
  @RequirePermissions("party:view")
  async party(
    @Param("id") id: string,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): ReturnType<ProductCoreService["party"]> {
    const result = await this.productCore.party(
      authentication.tenant,
      requireUuid(id)
    );
    response.setHeader("ETag", formatAggregateEtag(result.data.version));
    response.setHeader("Cache-Control", "no-store");
    return result;
  }

  @Post("facilities")
  @RequirePermissions("party:edit")
  createFacility(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createFacility(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createFacilitySchema, body) as CreateFacilityInput
    );
  }

  @Post("brands")
  @RequirePermissions("party:edit")
  createBrand(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createBrand(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createBrandSchema, body) as CreateBrandInput
    );
  }

  @Post("product-families")
  @RequirePermissions("product:edit")
  createProductFamily(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createProductFamily(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createProductFamilySchema, body) as CreateProductFamilyInput
    );
  }

  @Post("product-designs")
  @RequirePermissions("product:edit")
  createProductDesign(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createProductDesign(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createProductDesignSchema, body) as CreateProductDesignInput
    );
  }

  @Post("product-design-revisions")
  @RequirePermissions("product:edit")
  createProductDesignRevision(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createProductDesignRevision(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(
        createProductDesignRevisionSchema,
        body
      ) as CreateProductDesignRevisionInput
    );
  }

  @Post("product-design-revisions/:id/release")
  @HttpCode(200)
  @RequirePermissions("product:edit")
  async releaseProductDesignRevision(
    @Param("id") id: string,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<ProductCoreCommandResponse> {
    return setVersion(
      response,
      await this.productCore.releaseProductDesignRevision(
        authentication.tenant,
        requireIdempotencyKey(key),
        requireUuid(id),
        requireExpectedVersion(ifMatch)
      )
    );
  }

  @Post("product-models")
  @RequirePermissions("product:edit")
  createProductModel(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createProductModel(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createProductModelSchema, body) as CreateProductModelInput
    );
  }

  @Post("attribute-definitions")
  @RequirePermissions("schema:edit")
  createAttributeDefinition(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createAttributeDefinition(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(
        createAttributeDefinitionSchema,
        body
      ) as CreateAttributeDefinitionInput
    );
  }

  @Get("attribute-definitions")
  @RequirePermissions("schema:view")
  attributeDefinitions(
    @CurrentAuthentication() authentication: AuthenticationContext
  ): ReturnType<ProductCoreService["attributeDefinitions"]> {
    return this.productCore.attributeDefinitions(authentication.tenant);
  }

  @Post("product-variants")
  @RequirePermissions("product:edit")
  createProductVariant(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createProductVariant(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(
        createProductVariantSchema,
        body
      ) as CreateProductVariantInput
    );
  }

  @Post("trade-items")
  @RequirePermissions("product:edit")
  createTradeItem(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createTradeItem(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createTradeItemSchema, body) as CreateTradeItemInput
    );
  }

  @Post("external-identifiers")
  @RequirePermissions("product:edit")
  createExternalIdentifier(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createExternalIdentifier(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(
        createExternalIdentifierSchema,
        body
      ) as CreateExternalIdentifierInput
    );
  }

  @Post("schema-packs")
  @RequirePermissions("schema:edit")
  createSchemaPack(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createSchemaPack(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createSchemaPackSchema, body) as CreateSchemaPackInput
    );
  }

  @Post("schema-pack-versions")
  @RequirePermissions("schema:edit")
  createSchemaPackVersion(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createSchemaPackVersion(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(
        createSchemaPackVersionSchema,
        body
      ) as CreateSchemaPackVersionInput
    );
  }

  @Post("attribute-requirements")
  @RequirePermissions("schema:edit")
  createAttributeRequirement(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext
  ): Promise<ProductCoreCommandResponse> {
    return this.productCore.createAttributeRequirement(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(
        createAttributeRequirementSchema,
        body
      ) as CreateAttributeRequirementInput
    );
  }
}
