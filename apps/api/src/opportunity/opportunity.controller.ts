import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Query, Res } from "@nestjs/common";
import type {
  ActivateOpportunityHypothesisRequest,
  AddOpportunitySupportLinkRequest,
  ConcludeOpportunityHypothesisRequest,
  CreateAIOpportunityCandidateRequest,
  CreateHumanOpportunityCandidateRequest,
  CreateOpportunityAssessmentRequest,
  OpportunityAssessmentListResponse,
  OpportunityCandidateListResponse,
  OpportunityCandidateResponse,
  OpportunityCommandResponse,
  OpportunityHypothesisListResponse,
  OpportunityHypothesisResponse,
  OpportunityReasonRequest,
  OpportunitySupportLinkListResponse
} from "@omnicommerce/contracts";
import { canonicalJsonHash, formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import {
  activateOpportunityHypothesisSchema,
  concludeOpportunityHypothesisSchema,
  createAIOpportunityCandidateSchema,
  createHumanOpportunityCandidateSchema,
  createOpportunityAssessmentSchema,
  emptyOpportunityCommandSchema,
  opportunityPageSchema,
  opportunityReasonSchema,
  opportunitySupportReferenceSchema
} from "./opportunity.schemas.js";
import { OpportunityService } from "./opportunity.service.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; "));
  return result.data;
}
function uuid(value: string): string {
  if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID.");
  return value;
}
function versioned<T>(response: Response, version: number, value: T): T {
  response.setHeader("ETag", formatAggregateEtag(version));
  response.setHeader("Cache-Control", "no-store");
  return value;
}
function representation<T extends { data: unknown; meta: object }>(response: Response, value: T): T {
  const nextCursor = "nextCursor" in value.meta ? (value.meta as { nextCursor?: string | null }).nextCursor ?? null : null;
  response.setHeader("ETag", `"sha256-${canonicalJsonHash({ data: value.data, nextCursor })}"`);
  response.setHeader("Cache-Control", "no-store");
  return value;
}
function page(value: Record<string, unknown>): { limit: number; cursor?: string } {
  const result = parse(opportunityPageSchema, value);
  return result.cursor === undefined ? { limit: result.limit } : { limit: result.limit, cursor: result.cursor };
}

@Controller("api/v1")
export class OpportunityController {
  constructor(@Inject(OpportunityService) private readonly opportunity: OpportunityService) {}

  @Post("opportunity-candidates") @HttpCode(201) @RequirePermissions("opportunity:manage")
  async createHuman(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.createHuman(auth.tenant, requireIdempotencyKey(key), parse(createHumanOpportunityCandidateSchema, body) as CreateHumanOpportunityCandidateRequest);
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-candidates/from-ai") @HttpCode(201) @RequirePermissions("opportunity:manage")
  async createAI(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.createAI(auth.tenant, requireIdempotencyKey(key), parse(createAIOpportunityCandidateSchema, body) as CreateAIOpportunityCandidateRequest);
    return versioned(response, result.data.version, result);
  }

  @Get("opportunity-candidates") @RequirePermissions("opportunity:view")
  async candidates(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCandidateListResponse> {
    return representation(response, await this.opportunity.candidates(auth.tenant, page(query)));
  }

  @Get("opportunity-candidates/:id") @RequirePermissions("opportunity:view")
  async candidate(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCandidateResponse> {
    const result = await this.opportunity.candidate(auth.tenant, uuid(id));
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-candidates/:id/submit") @HttpCode(200) @RequirePermissions("opportunity:manage")
  async submit(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    parse(emptyOpportunityCommandSchema, body);
    const result = await this.opportunity.submit(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch));
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-candidates/:id/accept") @HttpCode(200) @RequirePermissions("opportunity:review")
  async accept(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.accept(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(opportunityReasonSchema, body) as OpportunityReasonRequest);
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-candidates/:id/reject") @HttpCode(200) @RequirePermissions("opportunity:review")
  async reject(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.reject(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(opportunityReasonSchema, body) as OpportunityReasonRequest);
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-candidates/:id/expire") @HttpCode(200) @RequirePermissions("opportunity:manage")
  async expire(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.expire(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(opportunityReasonSchema, body) as OpportunityReasonRequest);
    return versioned(response, result.data.version, result);
  }

  @Get("opportunity-hypotheses") @RequirePermissions("opportunity:view")
  async hypotheses(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityHypothesisListResponse> {
    return representation(response, await this.opportunity.hypotheses(auth.tenant, page(query)));
  }

  @Get("opportunity-hypotheses/:id") @RequirePermissions("opportunity:view")
  async hypothesis(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityHypothesisResponse> {
    const result = await this.opportunity.hypothesis(auth.tenant, uuid(id));
    return versioned(response, result.data.version, result);
  }

  @Get("opportunity-hypotheses/:id/support-links") @RequirePermissions("opportunity:view")
  async supportLinks(@Param("id") id: string, @Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunitySupportLinkListResponse> {
    return representation(response, await this.opportunity.supportLinks(auth.tenant, uuid(id), page(query)));
  }

  @Post("opportunity-hypotheses/:id/support-links") @HttpCode(201) @RequirePermissions("opportunity:manage")
  async addSupport(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.addSupport(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(opportunitySupportReferenceSchema, body) as AddOpportunitySupportLinkRequest);
    return versioned(response, result.data.version, result);
  }

  @Get("opportunity-hypotheses/:id/assessments") @RequirePermissions("opportunity:view")
  async assessments(@Param("id") id: string, @Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityAssessmentListResponse> {
    return representation(response, await this.opportunity.assessments(auth.tenant, uuid(id), page(query)));
  }

  @Post("opportunity-hypotheses/:id/assessments") @HttpCode(201) @RequirePermissions("opportunity:assess")
  async assess(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.assess(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(createOpportunityAssessmentSchema, body) as CreateOpportunityAssessmentRequest);
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-hypotheses/:id/ready") @HttpCode(200) @RequirePermissions("opportunity:manage")
  async ready(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    parse(emptyOpportunityCommandSchema, body);
    const result = await this.opportunity.ready(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch));
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-hypotheses/:id/activate") @HttpCode(200) @RequirePermissions("opportunity:review")
  async activate(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.activate(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(activateOpportunityHypothesisSchema, body) as ActivateOpportunityHypothesisRequest);
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-hypotheses/:id/conclude") @HttpCode(200) @RequirePermissions("opportunity:review")
  async conclude(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.conclude(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(concludeOpportunityHypothesisSchema, body) as ConcludeOpportunityHypothesisRequest);
    return versioned(response, result.data.version, result);
  }

  @Post("opportunity-hypotheses/:id/retire") @HttpCode(200) @RequirePermissions("opportunity:review")
  async retire(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") ifMatch: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<OpportunityCommandResponse> {
    const result = await this.opportunity.retire(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(ifMatch), parse(opportunityReasonSchema, body) as OpportunityReasonRequest);
    return versioned(response, result.data.version, result);
  }
}
