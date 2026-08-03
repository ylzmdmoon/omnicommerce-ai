import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type { CommercialCatalogItemListResponse, CommercialCatalogItemResponse, CommercialCommandResponse, CommercialOfferListResponse, CommercialOfferResponse, CommercialReviewReasonRequest, CreateCommercialCatalogItemRequest, CreateCommercialOfferRequest, UpdateCommercialCatalogItemRequest, UpdateCommercialOfferRequest } from "@omnicommerce/contracts";
import { canonicalJsonHash, formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import { CommercialCatalogService } from "./commercial-catalog.service.js";
import { commercialPageSchema, commercialReasonSchema, createCommercialCatalogItemSchema, createCommercialOfferSchema, emptyCommercialCommandSchema, updateCommercialCatalogItemSchema, updateCommercialOfferSchema } from "./commercial-catalog.schemas.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function parse<T>(schema: ZodType<T>, value: unknown): T { const result = schema.safeParse(value); if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; ")); return result.data; }
function uuid(value: string): string { if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID."); return value; }
function versioned<T>(res: Response, version: number, value: T): T { res.setHeader("ETag", formatAggregateEtag(version)); res.setHeader("Cache-Control", "no-store"); return value; }
function representation<T extends { data: unknown; meta: object }>(res: Response, value: T): T { const nextCursor = "nextCursor" in value.meta ? (value.meta as { nextCursor?: string | null }).nextCursor ?? null : null; res.setHeader("ETag", `"sha256-${canonicalJsonHash({ data: value.data, nextCursor })}"`); res.setHeader("Cache-Control", "no-store"); return value; }
function page(value: Record<string, unknown>): { limit: number; cursor?: string } { const result = parse(commercialPageSchema, value); return result.cursor === undefined ? { limit: result.limit } : { limit: result.limit, cursor: result.cursor }; }

@Controller("api/v1")
export class CommercialCatalogController {
  constructor(@Inject(CommercialCatalogService) private readonly service: CommercialCatalogService) {}

  @Post("commerce-catalog-items") @HttpCode(201) @RequirePermissions("commerce-catalog:manage")
  async createCatalog(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.createCatalog(auth.tenant, requireIdempotencyKey(key), requireExpectedVersion(match), parse(createCommercialCatalogItemSchema, body) as CreateCommercialCatalogItemRequest); return versioned(res, value.data.version, value); }

  @Patch("commerce-catalog-items/:id") @HttpCode(200) @RequirePermissions("commerce-catalog:manage")
  async updateCatalog(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.updateCatalog(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(updateCommercialCatalogItemSchema, body) as UpdateCommercialCatalogItemRequest); return versioned(res, value.data.version, value); }

  @Get("commerce-catalog-items") @RequirePermissions("commerce-catalog:view")
  async listCatalogs(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCatalogItemListResponse> { return representation(res, await this.service.catalogs(auth.tenant, page(query))); }

  @Get("commerce-catalog-items/:id") @RequirePermissions("commerce-catalog:view")
  async getCatalog(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCatalogItemResponse> { const value = await this.service.catalog(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }

  @Post("commerce-catalog-items/:id/submit") @HttpCode(200) @RequirePermissions("commerce-catalog:manage")
  async submitCatalog(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { parse(emptyCommercialCommandSchema, body); const value = await this.service.submitCatalog(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("commerce-catalog-items/:id/activate") @HttpCode(200) @RequirePermissions("commerce-catalog:review")
  async activateCatalog(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.activateCatalog(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commercialReasonSchema, body) as CommercialReviewReasonRequest); return versioned(res, value.data.version, value); }

  @Post("commerce-catalog-items/:id/reject") @HttpCode(200) @RequirePermissions("commerce-catalog:review")
  async rejectCatalog(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.rejectCatalog(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commercialReasonSchema, body) as CommercialReviewReasonRequest); return versioned(res, value.data.version, value); }

  @Post("commerce-catalog-items/:id/retire") @HttpCode(200) @RequirePermissions("commerce-catalog:manage")
  async retireCatalog(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { parse(emptyCommercialCommandSchema, body); const value = await this.service.retireCatalog(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("commerce-offers") @HttpCode(201) @RequirePermissions("commerce-offer:manage")
  async createOffer(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.createOffer(auth.tenant, requireIdempotencyKey(key), requireExpectedVersion(match), parse(createCommercialOfferSchema, body) as CreateCommercialOfferRequest); return versioned(res, value.data.version, value); }

  @Patch("commerce-offers/:id") @HttpCode(200) @RequirePermissions("commerce-offer:manage")
  async updateOffer(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.updateOffer(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(updateCommercialOfferSchema, body) as UpdateCommercialOfferRequest); return versioned(res, value.data.version, value); }

  @Get("commerce-offers") @RequirePermissions("commerce-offer:view")
  async listOffers(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialOfferListResponse> { return representation(res, await this.service.offers(auth.tenant, page(query))); }

  @Get("commerce-offers/:id") @RequirePermissions("commerce-offer:view")
  async getOffer(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialOfferResponse> { const value = await this.service.offer(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }

  @Post("commerce-offers/:id/ready") @HttpCode(200) @RequirePermissions("commerce-offer:manage")
  async readyOffer(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { parse(emptyCommercialCommandSchema, body); const value = await this.service.readyOffer(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("commerce-offers/:id/submit") @HttpCode(200) @RequirePermissions("commerce-offer:manage")
  async submitOffer(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { parse(emptyCommercialCommandSchema, body); const value = await this.service.submitOffer(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("commerce-offers/:id/approve") @HttpCode(200) @RequirePermissions("commerce-offer:review")
  async approveOffer(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.approveOffer(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commercialReasonSchema, body) as CommercialReviewReasonRequest); return versioned(res, value.data.version, value); }

  @Post("commerce-offers/:id/reject") @HttpCode(200) @RequirePermissions("commerce-offer:review")
  async rejectOffer(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { const value = await this.service.rejectOffer(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commercialReasonSchema, body) as CommercialReviewReasonRequest); return versioned(res, value.data.version, value); }

  @Post("commerce-offers/:id/archive") @HttpCode(200) @RequirePermissions("commerce-offer:manage")
  async archiveOffer(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommercialCommandResponse> { parse(emptyCommercialCommandSchema, body); const value = await this.service.archiveOffer(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }
}
