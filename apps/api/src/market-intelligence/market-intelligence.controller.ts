import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Res
} from "@nestjs/common";
import type {
  CountryListResponse,
  CountryResponse,
  CreateMarketChannelRequest,
  CreateMarketObservationRequest,
  CreateMarketRequest,
  CreateMarketSegmentRequest,
  MarketChannelListResponse,
  MarketCommandResponse,
  MarketListResponse,
  MarketObservationListResponse,
  MarketObservationResponse,
  MarketResponse,
  MarketSegmentListResponse,
  SupersedeMarketObservationRequest
} from "@omnicommerce/contracts";
import {
  canonicalJsonHash,
  formatAggregateEtag
} from "@omnicommerce/database";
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
  createMarketChannelSchema,
  createMarketObservationSchema,
  createMarketSchema,
  createMarketSegmentSchema,
  emptyMarketCommandSchema,
  marketPageSchema,
  supersedeMarketObservationSchema
} from "./market-intelligence.schemas.js";
import { MarketIntelligenceService } from "./market-intelligence.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationFailed(
      result.error.issues
        .map(({ path, message }) => `${path.join(".") || "request"}: ${message}`)
        .join("; ")
    );
  }
  return result.data;
}

function uuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw validationFailed("Resource id must be a UUID.");
  }
  return value;
}

function versioned<T>(response: Response, version: number, value: T): T {
  response.setHeader("ETag", formatAggregateEtag(version));
  response.setHeader("Cache-Control", "no-store");
  return value;
}

function representation<T extends {
  data: unknown;
  meta: object;
}>(response: Response, value: T): T {
  const nextCursor = "nextCursor" in value.meta
    ? (value.meta as { nextCursor?: string | null }).nextCursor ?? null
    : null;
  const hash = canonicalJsonHash({
    data: value.data,
    nextCursor
  });
  response.setHeader("ETag", `"sha256-${hash}"`);
  response.setHeader("Cache-Control", "no-store");
  return value;
}

function pageQuery(value: Record<string, unknown>): {
  limit: number;
  cursor?: string;
} {
  const parsed = parse(marketPageSchema, value);
  return parsed.cursor === undefined
    ? { limit: parsed.limit }
    : { limit: parsed.limit, cursor: parsed.cursor };
}

@Controller("api/v1")
export class MarketIntelligenceController {
  constructor(
    @Inject(MarketIntelligenceService)
    private readonly marketIntelligence: MarketIntelligenceService
  ) {}

  @Get("countries")
  @RequirePermissions("market-intelligence:view")
  async listCountries(
    @Query() query: Record<string, unknown>,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<CountryListResponse> {
    return representation(
      response,
      await this.marketIntelligence.countries(authentication.tenant, pageQuery(query))
    );
  }

  @Get("countries/:id")
  @RequirePermissions("market-intelligence:view")
  async getCountry(
    @Param("id") id: string,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<CountryResponse> {
    return representation(
      response,
      await this.marketIntelligence.country(authentication.tenant, uuid(id))
    );
  }

  @Post("markets")
  @HttpCode(201)
  @RequirePermissions("market-intelligence:manage")
  async createMarket(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    const result = await this.marketIntelligence.createMarket(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createMarketSchema, body) as CreateMarketRequest
    );
    return versioned(response, result.data.version, result);
  }

  @Get("markets")
  @RequirePermissions("market-intelligence:view")
  async listMarkets(
    @Query() query: Record<string, unknown>,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketListResponse> {
    return representation(
      response,
      await this.marketIntelligence.markets(authentication.tenant, pageQuery(query))
    );
  }

  @Get("markets/:id")
  @RequirePermissions("market-intelligence:view")
  async getMarket(
    @Param("id") id: string,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketResponse> {
    const result = await this.marketIntelligence.market(authentication.tenant, uuid(id));
    return versioned(response, result.data.version, result);
  }

  @Post("markets/:id/activate")
  @HttpCode(200)
  @RequirePermissions("market-intelligence:manage")
  async activateMarket(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    parse(emptyMarketCommandSchema, body);
    const result = await this.marketIntelligence.activateMarket(
      authentication.tenant,
      requireIdempotencyKey(key),
      uuid(id),
      requireExpectedVersion(ifMatch)
    );
    return versioned(response, result.data.version, result);
  }

  @Post("markets/:id/segments")
  @HttpCode(201)
  @RequirePermissions("market-intelligence:manage")
  async createSegment(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    const result = await this.marketIntelligence.createSegment(
      authentication.tenant,
      requireIdempotencyKey(key),
      uuid(id),
      parse(createMarketSegmentSchema, body) as CreateMarketSegmentRequest
    );
    return versioned(response, result.data.version, result);
  }

  @Get("markets/:id/segments")
  @RequirePermissions("market-intelligence:view")
  async listSegments(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketSegmentListResponse> {
    return representation(
      response,
      await this.marketIntelligence.segments(
        authentication.tenant,
        uuid(id),
        pageQuery(query)
      )
    );
  }

  @Post("markets/:id/channels")
  @HttpCode(201)
  @RequirePermissions("market-intelligence:manage")
  async createChannel(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    const result = await this.marketIntelligence.createChannel(
      authentication.tenant,
      requireIdempotencyKey(key),
      uuid(id),
      parse(createMarketChannelSchema, body) as CreateMarketChannelRequest
    );
    return versioned(response, result.data.version, result);
  }

  @Get("markets/:id/channels")
  @RequirePermissions("market-intelligence:view")
  async listChannels(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketChannelListResponse> {
    return representation(
      response,
      await this.marketIntelligence.channels(
        authentication.tenant,
        uuid(id),
        pageQuery(query)
      )
    );
  }

  @Post("market-observations")
  @HttpCode(201)
  @RequirePermissions("market-intelligence:observe")
  async createObservation(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    const result = await this.marketIntelligence.createObservation(
      authentication.tenant,
      requireIdempotencyKey(key),
      parse(createMarketObservationSchema, body) as CreateMarketObservationRequest
    );
    return versioned(response, result.data.version, result);
  }

  @Get("market-observations")
  @RequirePermissions("market-intelligence:view")
  async listObservations(
    @Query() query: Record<string, unknown>,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketObservationListResponse> {
    return representation(
      response,
      await this.marketIntelligence.observations(
        authentication.tenant,
        pageQuery(query)
      )
    );
  }

  @Get("market-observations/:id")
  @RequirePermissions("market-intelligence:view")
  async getObservation(
    @Param("id") id: string,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketObservationResponse> {
    const result = await this.marketIntelligence.observation(
      authentication.tenant,
      uuid(id)
    );
    return versioned(response, result.data.version, result);
  }

  @Post("market-observations/:id/supersede")
  @HttpCode(201)
  @RequirePermissions("market-intelligence:observe")
  async supersedeObservation(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    const result = await this.marketIntelligence.supersedeObservation(
      authentication.tenant,
      requireIdempotencyKey(key),
      uuid(id),
      requireExpectedVersion(ifMatch),
      parse(
        supersedeMarketObservationSchema,
        body
      ) as SupersedeMarketObservationRequest
    );
    return versioned(response, result.data.version, result);
  }

  @Post("market-observations/:id/publish")
  @HttpCode(200)
  @RequirePermissions("market-intelligence:observe")
  async publishObservation(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<MarketCommandResponse> {
    parse(emptyMarketCommandSchema, body);
    const result = await this.marketIntelligence.publishObservation(
      authentication.tenant,
      requireIdempotencyKey(key),
      uuid(id),
      requireExpectedVersion(ifMatch)
    );
    return versioned(response, result.data.version, result);
  }
}
