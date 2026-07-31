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
  CreateEvidenceDocumentLinkInput,
  CreateEvidenceInput,
  CreateEvidenceRevisionInput,
  CreateFactEvidenceLinkInput,
  CreateFactInput,
  CreateFactRevisionInput,
  CreateReviewDecisionInput,
  CreateStewardshipAssignmentInput,
  ResolveDataQualityIssueInput,
  ResolveFactConflictInput,
  VerifyRevisionInput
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
  createEvidenceDocumentLinkSchema,
  createEvidenceRevisionSchema,
  createEvidenceSchema,
  createFactEvidenceLinkSchema,
  createFactRevisionSchema,
  createFactSchema,
  createReviewDecisionSchema,
  createStewardshipAssignmentSchema,
  emptyCommandSchema,
  resolveDataQualityIssueSchema,
  resolveFactConflictSchema,
  verifyRevisionSchema
} from "./knowledge.schemas.js";
import { KnowledgeService } from "./knowledge.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw validationFailed(
      result.error.issues
        .map(({ path, message }) => `${path.join(".") || "body"}: ${message}`)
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

function noBody(body: unknown): void {
  parse(emptyCommandSchema, body ?? {});
}

@Controller("api/v1")
export class KnowledgeController {
  constructor(
    @Inject(KnowledgeService)
    private readonly knowledge: KnowledgeService
  ) {}

  @Post("facts")
  @RequirePermissions("fact:edit")
  async createFact(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.createFact(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(createFactSchema, body) as CreateFactInput
      )
    );
  }

  @Get("facts/:id")
  @RequirePermissions("fact:view")
  async fact(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    const result = await this.knowledge.fact(auth.tenant, uuid(id));
    response.setHeader("ETag", formatAggregateEtag(result.data.version));
    response.setHeader("Cache-Control", "no-store");
    return result;
  }

  @Post("facts/:id/revisions")
  @RequirePermissions("fact:edit")
  async appendFactRevision(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.appendFactRevision(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        parse(createFactRevisionSchema, body) as CreateFactRevisionInput
      )
    );
  }

  @Post("fact-revisions/:id/submit")
  @HttpCode(200)
  @RequirePermissions("fact:edit")
  async submitFact(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    noBody(body);
    return versioned(
      response,
      await this.knowledge.submitFact(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag)
      )
    );
  }

  @Post("facts/:id/verify")
  @HttpCode(200)
  @RequirePermissions("fact:verify", "review:decide")
  async verifyFact(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.verifyFact(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        parse(verifyRevisionSchema, body) as VerifyRevisionInput
      )
    );
  }

  @Post("facts/:id/resolve-conflict")
  @HttpCode(200)
  @RequirePermissions("fact:verify")
  async resolveFactConflict(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.resolveFactConflict(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        parse(resolveFactConflictSchema, body) as ResolveFactConflictInput
      )
    );
  }

  @Post("evidence")
  @RequirePermissions("evidence:edit")
  async createEvidence(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.createEvidence(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(createEvidenceSchema, body) as CreateEvidenceInput
      )
    );
  }

  @Get("evidence/:id")
  @RequirePermissions("evidence:view")
  async evidence(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    const result = await this.knowledge.evidence(auth.tenant, uuid(id));
    response.setHeader("ETag", formatAggregateEtag(result.data.version));
    response.setHeader("Cache-Control", "no-store");
    return result;
  }

  @Post("evidence/:id/revisions")
  @RequirePermissions("evidence:edit")
  async appendEvidenceRevision(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.appendEvidenceRevision(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        parse(createEvidenceRevisionSchema, body) as CreateEvidenceRevisionInput
      )
    );
  }

  @Post("evidence-revisions/:id/document-links")
  @RequirePermissions("evidence:edit")
  async addDocumentLink(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.addDocumentLink(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        parse(
          createEvidenceDocumentLinkSchema,
          body
        ) as CreateEvidenceDocumentLinkInput
      )
    );
  }

  @Post("evidence-revisions/:id/submit")
  @HttpCode(200)
  @RequirePermissions("evidence:edit")
  async submitEvidence(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    noBody(body);
    return versioned(
      response,
      await this.knowledge.submitEvidence(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag)
      )
    );
  }

  @Post("evidence-revisions/:id/verify")
  @HttpCode(200)
  @RequirePermissions("evidence:verify", "review:decide")
  async verifyEvidence(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.verifyEvidence(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        parse(verifyRevisionSchema, body) as VerifyRevisionInput
      )
    );
  }

  @Post("evidence-revisions/:id/expire")
  @HttpCode(200)
  @RequirePermissions("evidence:verify")
  async expireEvidence(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    noBody(body);
    return versioned(
      response,
      await this.knowledge.expireEvidence(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag)
      )
    );
  }

  @Post("fact-revisions/:id/evidence-links")
  @RequirePermissions("fact:edit")
  async addFactEvidenceLink(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.addFactEvidenceLink(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        parse(
          createFactEvidenceLinkSchema,
          body
        ) as CreateFactEvidenceLinkInput
      )
    );
  }

  @Post("stewardship-assignments")
  @RequirePermissions("governance:manage")
  async createStewardship(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.createStewardship(
        auth.tenant,
        requireIdempotencyKey(key),
        parse(
          createStewardshipAssignmentSchema,
          body
        ) as CreateStewardshipAssignmentInput
      )
    );
  }

  @Post("stewardship-assignments/:id/revoke")
  @HttpCode(200)
  @RequirePermissions("governance:manage")
  async revokeStewardship(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    noBody(body);
    return versioned(
      response,
      await this.knowledge.revokeStewardship(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag)
      )
    );
  }

  @Get("review-tasks")
  @RequirePermissions("review:view")
  reviewTasks(
    @CurrentAuthentication() auth: AuthenticationContext
  ): Promise<unknown> {
    return this.knowledge.reviewTasks(auth.tenant);
  }

  @Get("review-tasks/:id")
  @RequirePermissions("review:view")
  async reviewTask(
    @Param("id") id: string,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    const result = await this.knowledge.reviewTask(auth.tenant, uuid(id));
    response.setHeader("ETag", formatAggregateEtag(result.data.rowVersion));
    response.setHeader("Cache-Control", "no-store");
    return result;
  }

  @Post("review-tasks/:id/decisions")
  @HttpCode(200)
  @RequirePermissions("review:decide")
  async reviewDecision(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.reviewDecision(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        parse(createReviewDecisionSchema, body) as CreateReviewDecisionInput
      )
    );
  }

  @Get("data-quality-issues")
  @RequirePermissions("data-quality:view")
  issues(
    @CurrentAuthentication() auth: AuthenticationContext
  ): Promise<unknown> {
    return this.knowledge.issues(auth.tenant);
  }

  @Post("data-quality-issues/:id/acknowledge")
  @HttpCode(200)
  @RequirePermissions("data-quality:manage")
  acknowledgeIssue(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    noBody(body);
    return this.issueStatus(
      response,
      auth,
      key,
      etag,
      id,
      "ACKNOWLEDGED",
      undefined
    );
  }

  @Post("data-quality-issues/:id/resolve")
  @HttpCode(200)
  @RequirePermissions("data-quality:manage")
  resolveIssue(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") etag: string | undefined,
    @CurrentAuthentication() auth: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<unknown> {
    return this.issueStatus(
      response,
      auth,
      key,
      etag,
      id,
      "RESOLVED",
      parse(resolveDataQualityIssueSchema, body) as ResolveDataQualityIssueInput
    );
  }

  private async issueStatus(
    response: Response,
    auth: AuthenticationContext,
    key: string | undefined,
    etag: string | undefined,
    id: string,
    status: "ACKNOWLEDGED" | "RESOLVED",
    input?: ResolveDataQualityIssueInput
  ): Promise<unknown> {
    return versioned(
      response,
      await this.knowledge.issueStatus(
        auth.tenant,
        requireIdempotencyKey(key),
        uuid(id),
        requireExpectedVersion(etag),
        status,
        input
      )
    );
  }
}
