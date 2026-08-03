import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res } from "@nestjs/common";
import type { CommerceAdapterRequestListResponse, CommerceAdapterRequestResponse, CommerceCommandResponse, CommerceIntentListResponse, CommerceIntentResponse, CommerceReasonRequest, CreateCommerceAdapterRequestRequest, CreateCommerceIntentRequest } from "@omnicommerce/contracts";
import { canonicalJsonHash, formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import { CommerceBoundaryService } from "./commerce-boundary.service.js";
import { commercePageSchema, commerceReasonSchema, createCommerceAdapterRequestSchema, createCommerceIntentSchema, emptyCommerceCommandSchema } from "./commerce-boundary.schemas.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function parse<T>(schema: ZodType<T>, value: unknown): T { const result = schema.safeParse(value); if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; ")); return result.data; }
function uuid(value: string): string { if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID."); return value; }
function versioned<T>(res: Response, version: number, value: T): T { res.setHeader("ETag", formatAggregateEtag(version)); res.setHeader("Cache-Control", "no-store"); return value; }
function representation<T extends { data: unknown; meta: object }>(res: Response, value: T): T { const nextCursor = "nextCursor" in value.meta ? (value.meta as { nextCursor?: string | null }).nextCursor ?? null : null; res.setHeader("ETag", `"sha256-${canonicalJsonHash({ data: value.data, nextCursor })}"`); res.setHeader("Cache-Control", "no-store"); return value; }
function page(value: Record<string, unknown>): { limit: number; cursor?: string } { const result = parse(commercePageSchema, value); return result.cursor === undefined ? { limit: result.limit } : { limit: result.limit, cursor: result.cursor }; }

@Controller("api/v1")
export class CommerceBoundaryController {
  constructor(@Inject(CommerceBoundaryService) private readonly service: CommerceBoundaryService) {}

  @Post("commerce-intents") @HttpCode(201) @RequirePermissions("commerce-intent:manage")
  async createIntent(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { const value = await this.service.createIntent(auth.tenant, requireIdempotencyKey(key), requireExpectedVersion(match), parse(createCommerceIntentSchema, body) as CreateCommerceIntentRequest); return versioned(res, value.data.version, value); }
  @Get("commerce-intents") @RequirePermissions("commerce-intent:view")
  async listIntents(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceIntentListResponse> { return representation(res, await this.service.intents(auth.tenant, page(query))); }
  @Get("commerce-intents/:id") @RequirePermissions("commerce-intent:view")
  async getIntent(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceIntentResponse> { const value = await this.service.intent(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }
  @Post("commerce-intents/:id/submit") @HttpCode(200) @RequirePermissions("commerce-intent:manage")
  async submitIntent(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { parse(emptyCommerceCommandSchema, body); const value = await this.service.submitIntent(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }
  @Post("commerce-intents/:id/approve") @HttpCode(200) @RequirePermissions("commerce-intent:review")
  async approveIntent(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { const value = await this.service.approveIntent(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commerceReasonSchema, body) as CommerceReasonRequest); return versioned(res, value.data.version, value); }
  @Post("commerce-intents/:id/reject") @HttpCode(200) @RequirePermissions("commerce-intent:review")
  async rejectIntent(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { const value = await this.service.rejectIntent(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commerceReasonSchema, body) as CommerceReasonRequest); return versioned(res, value.data.version, value); }
  @Post("commerce-intents/:id/archive") @HttpCode(200) @RequirePermissions("commerce-intent:manage")
  async archiveIntent(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { parse(emptyCommerceCommandSchema, body); const value = await this.service.archiveIntent(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("commerce-adapter-requests") @HttpCode(201) @RequirePermissions("commerce-adapter:manage")
  async createAdapter(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { const value = await this.service.createAdapter(auth.tenant, requireIdempotencyKey(key), requireExpectedVersion(match), parse(createCommerceAdapterRequestSchema, body) as CreateCommerceAdapterRequestRequest); return versioned(res, value.data.version, value); }
  @Get("commerce-adapter-requests") @RequirePermissions("commerce-adapter:view")
  async listAdapters(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceAdapterRequestListResponse> { return representation(res, await this.service.adapters(auth.tenant, page(query))); }
  @Get("commerce-adapter-requests/:id") @RequirePermissions("commerce-adapter:view")
  async getAdapter(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceAdapterRequestResponse> { const value = await this.service.adapter(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }
  @Post("commerce-adapter-requests/:id/ready") @HttpCode(200) @RequirePermissions("commerce-adapter:manage")
  async readyAdapter(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { parse(emptyCommerceCommandSchema, body); const value = await this.service.readyAdapter(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }
  @Post("commerce-adapter-requests/:id/submit") @HttpCode(200) @RequirePermissions("commerce-adapter:manage")
  async submitAdapter(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { parse(emptyCommerceCommandSchema, body); const value = await this.service.submitAdapter(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }
  @Post("commerce-adapter-requests/:id/accept") @HttpCode(200) @RequirePermissions("commerce-adapter:review")
  async acceptAdapter(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { const value = await this.service.acceptAdapter(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commerceReasonSchema, body) as CommerceReasonRequest); return versioned(res, value.data.version, value); }
  @Post("commerce-adapter-requests/:id/reject") @HttpCode(200) @RequirePermissions("commerce-adapter:review")
  async rejectAdapter(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { const value = await this.service.rejectAdapter(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(commerceReasonSchema, body) as CommerceReasonRequest); return versioned(res, value.data.version, value); }
  @Post("commerce-adapter-requests/:id/complete") @HttpCode(200) @RequirePermissions("commerce-adapter:manage")
  async completeAdapter(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<CommerceCommandResponse> { parse(emptyCommerceCommandSchema, body); const value = await this.service.completeAdapter(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }
}
