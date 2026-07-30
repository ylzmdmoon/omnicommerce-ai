import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Res
} from "@nestjs/common";
import type {
  CreateAssetSubjectLinkInput,
  CreateAssetVersionInput,
  CreateDigitalAssetInput,
  CreateDocumentInput,
  CreateDocumentVersionInput,
  CreateImportBatchInput,
  PrepareStorageObjectInput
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
  createAssetSubjectLinkSchema,
  createAssetVersionSchema,
  createDigitalAssetSchema,
  createDocumentSchema,
  createDocumentVersionSchema,
  createImportBatchSchema,
  prepareStorageObjectSchema
} from "./assets.schemas.js";
import { AssetsService } from "./assets.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw validationFailed(
      result.error.issues
        .map(
          ({ path, message }) =>
            `${path.join(".") || "body"}: ${message}`
        )
        .join("; ")
    );
  }
  return result.data;
}

function uuid(id: string): string {
  if (!UUID_PATTERN.test(id)) {
    throw validationFailed("Resource id must be a UUID.");
  }
  return id;
}

function versioned<T extends { data: { version: number } }>(
  response: Response,
  value: T
): T {
  response.setHeader("ETag", formatAggregateEtag(value.data.version));
  response.setHeader("Cache-Control", "no-store");
  return value;
}

@Controller("api/v1")
export class AssetsController {
  constructor(
    @Inject(AssetsService) private readonly assets: AssetsService
  ) {}

  @Post("storage-objects/prepare")
  @RequirePermissions("asset:edit")
  async prepare(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.prepare(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(
          prepareStorageObjectSchema,
          body
        ) as PrepareStorageObjectInput
      )
    );
  }

  @Post("storage-objects/:id/finalize")
  @HttpCode(202)
  @RequirePermissions("asset:edit")
  async finalize(
    @Param("id") id: string,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.finalize(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id)
      )
    );
  }

  @Get("storage-objects/:id/download-url")
  @RequirePermissions("asset:download")
  download(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    response.setHeader("Cache-Control", "no-store");
    return this.assets.downloadUrl(auth.tenant, uuid(id));
  }

  @Post("digital-assets")
  @RequirePermissions("asset:edit")
  async createAsset(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.createDigitalAsset(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(createDigitalAssetSchema, body) as CreateDigitalAssetInput
      )
    );
  }

  @Post("digital-assets/:id/versions")
  @RequirePermissions("asset:edit")
  async createAssetVersion(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.createAssetVersion(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(ifMatch),
        parse(createAssetVersionSchema, body) as CreateAssetVersionInput
      )
    );
  }

  @Post("asset-versions/:id/subject-links")
  @RequirePermissions("asset:edit")
  async createSubjectLink(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.createSubjectLink(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        parse(
          createAssetSubjectLinkSchema,
          body
        ) as CreateAssetSubjectLinkInput
      )
    );
  }

  @Post("documents")
  @RequirePermissions("document:edit")
  async createDocument(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.createDocument(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(createDocumentSchema, body) as CreateDocumentInput
      )
    );
  }

  @Post("documents/:id/versions")
  @RequirePermissions("document:edit")
  async createDocumentVersion(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.createDocumentVersion(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(ifMatch),
        parse(
          createDocumentVersionSchema,
          body
        ) as CreateDocumentVersionInput
      )
    );
  }

  @Post("import-batches")
  @HttpCode(202)
  @RequirePermissions("import:execute")
  async createImportBatch(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.createImportBatch(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(createImportBatchSchema, body) as CreateImportBatchInput
      )
    );
  }

  @Get("import-batches/:id")
  @RequirePermissions("import:view")
  async importBatch(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.importBatch(auth.tenant, uuid(id))
    );
  }

  @Get("import-batches/:id/rows")
  @RequirePermissions("import:view")
  rows(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext
  ): Promise<unknown> {
    return this.assets.importRows(auth.tenant, uuid(id));
  }

  @Get("import-batches/:id/candidates")
  @RequirePermissions("import:view")
  candidates(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext
  ): Promise<unknown> {
    return this.assets.importCandidates(auth.tenant, uuid(id));
  }

  @Get("import-batches/:id/issues")
  @RequirePermissions("import:view")
  issues(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext
  ): Promise<unknown> {
    return this.assets.importIssues(auth.tenant, uuid(id));
  }

  @Post("import-candidates/:id/promote")
  @HttpCode(200)
  @RequirePermissions("import:promote")
  async promote(
    @Param("id") id: string,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.assets.promote(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(ifMatch)
      )
    );
  }
}
