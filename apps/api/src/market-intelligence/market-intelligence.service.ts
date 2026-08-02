import { Inject, Injectable } from "@nestjs/common";
import type {
  CountryListResponse,
  CountryResource,
  CountryResponse,
  CreateMarketChannelRequest,
  CreateMarketObservationRequest,
  CreateMarketRequest,
  CreateMarketSegmentRequest,
  MarketChannelListResponse,
  MarketChannelResource,
  MarketCommandResponse,
  MarketListResponse,
  MarketObservationListResponse,
  MarketObservationResource,
  MarketObservationResponse,
  MarketResource,
  MarketResponse,
  MarketSegmentListResponse,
  MarketSegmentResource,
  SupersedeMarketObservationRequest,
  TenantContext
} from "@omnicommerce/contracts";
import {
  activateMarket,
  createChannel,
  createMarket,
  createMarketObservation,
  createMarketSegment,
  createSupersedingMarketObservation,
  getCountry,
  getMarket,
  getMarketObservation,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCountries,
  listMarketChannels,
  listMarketObservations,
  listMarkets,
  listMarketSegments,
  MarketInvalidReferenceError,
  MarketNaturalKeyConflictError,
  MarketNotFoundError,
  MarketStateConflictError,
  MarketValidationError,
  OptimisticConcurrencyError,
  publishMarketObservation,
  type CreateMarketObservationInput,
  type CreateMarketSegmentInput,
  type MarketCommandResult
} from "@omnicommerce/database";
import type {
  Channel,
  Country,
  Market,
  MarketObservation,
  MarketSegment
} from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import {
  codedConflict,
  concurrencyConflict,
  idempotencyConflict,
  idempotencyInProgress,
  invalidReference,
  resourceNotFound,
  resourceStateConflict,
  validationFailed
} from "../platform/platform.problem.js";

interface PageQuery {
  limit: number;
  cursor?: string;
}

@Injectable()
export class MarketIntelligenceService {
  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService
  ) {}

  async countries(
    tenant: TenantContext,
    query: PageQuery
  ): Promise<CountryListResponse> {
    const page = await this.run(() => listCountries(this.prisma, query));
    return {
      data: page.items.map(countryResource),
      meta: { correlationId: tenant.correlationId, nextCursor: page.nextCursor }
    };
  }

  async country(
    tenant: TenantContext,
    id: string
  ): Promise<CountryResponse> {
    const value = await this.run(() => getCountry(this.prisma, id));
    return { data: countryResource(value), meta: { correlationId: tenant.correlationId } };
  }

  async createMarket(
    tenant: TenantContext,
    idempotencyKey: string,
    input: CreateMarketRequest
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      createMarket(this.prisma, tenant, idempotencyKey, input)
    );
    return commandResponse(result);
  }

  async activateMarket(
    tenant: TenantContext,
    idempotencyKey: string,
    id: string,
    expectedVersion: number
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      activateMarket(this.prisma, tenant, idempotencyKey, { id, expectedVersion })
    );
    return commandResponse(result);
  }

  async markets(
    tenant: TenantContext,
    query: PageQuery
  ): Promise<MarketListResponse> {
    const page = await this.run(() => listMarkets(this.prisma, tenant, query));
    return {
      data: page.items.map(marketResource),
      meta: { correlationId: tenant.correlationId, nextCursor: page.nextCursor }
    };
  }

  async market(tenant: TenantContext, id: string): Promise<MarketResponse> {
    const value = await this.run(() => getMarket(this.prisma, tenant, id));
    return { data: marketResource(value), meta: { correlationId: tenant.correlationId } };
  }

  async createSegment(
    tenant: TenantContext,
    idempotencyKey: string,
    marketId: string,
    input: CreateMarketSegmentRequest
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      createMarketSegment(this.prisma, tenant, idempotencyKey, {
        marketId,
        ...input
      } as CreateMarketSegmentInput)
    );
    return commandResponse(result);
  }

  async segments(
    tenant: TenantContext,
    marketId: string,
    query: PageQuery
  ): Promise<MarketSegmentListResponse> {
    const page = await this.run(() =>
      listMarketSegments(this.prisma, tenant, marketId, query)
    );
    return {
      data: page.items.map(segmentResource),
      meta: { correlationId: tenant.correlationId, nextCursor: page.nextCursor }
    };
  }

  async createChannel(
    tenant: TenantContext,
    idempotencyKey: string,
    marketId: string,
    input: CreateMarketChannelRequest
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      createChannel(this.prisma, tenant, idempotencyKey, {
        marketId,
        ...input
      })
    );
    return commandResponse(result);
  }

  async channels(
    tenant: TenantContext,
    marketId: string,
    query: PageQuery
  ): Promise<MarketChannelListResponse> {
    const page = await this.run(() =>
      listMarketChannels(this.prisma, tenant, marketId, query)
    );
    return {
      data: page.items.map(channelResource),
      meta: { correlationId: tenant.correlationId, nextCursor: page.nextCursor }
    };
  }

  async createObservation(
    tenant: TenantContext,
    idempotencyKey: string,
    input: CreateMarketObservationRequest
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      createMarketObservation(
        this.prisma,
        tenant,
        idempotencyKey,
        input as CreateMarketObservationInput
      )
    );
    return commandResponse(result);
  }

  async supersedeObservation(
    tenant: TenantContext,
    idempotencyKey: string,
    id: string,
    expectedVersion: number,
    input: SupersedeMarketObservationRequest
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      createSupersedingMarketObservation(
        this.prisma,
        tenant,
        idempotencyKey,
        {
          observationId: id,
          expectedVersion,
          ...input
        } as Parameters<typeof createSupersedingMarketObservation>[3]
      )
    );
    return commandResponse(result);
  }

  async publishObservation(
    tenant: TenantContext,
    idempotencyKey: string,
    id: string,
    expectedVersion: number
  ): Promise<MarketCommandResponse> {
    const result = await this.run(() =>
      publishMarketObservation(this.prisma, tenant, idempotencyKey, {
        id,
        expectedVersion
      })
    );
    return commandResponse(result);
  }

  async observations(
    tenant: TenantContext,
    query: PageQuery
  ): Promise<MarketObservationListResponse> {
    const page = await this.run(() =>
      listMarketObservations(this.prisma, tenant, query)
    );
    return {
      data: page.items.map(observationResource),
      meta: { correlationId: tenant.correlationId, nextCursor: page.nextCursor }
    };
  }

  async observation(
    tenant: TenantContext,
    id: string
  ): Promise<MarketObservationResponse> {
    const value = await this.run(() =>
      getMarketObservation(this.prisma, tenant, id)
    );
    return {
      data: observationResource(value),
      meta: { correlationId: tenant.correlationId }
    };
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof MarketValidationError) {
        throw validationFailed(error.message);
      }
      if (error instanceof MarketInvalidReferenceError) {
        throw invalidReference(error.message);
      }
      if (error instanceof MarketNotFoundError) {
        throw resourceNotFound(error.message);
      }
      if (error instanceof MarketNaturalKeyConflictError) {
        throw codedConflict(error.code, "Market identity conflict", error.message);
      }
      if (error instanceof MarketStateConflictError) {
        if (error.code === "RESOURCE_STATE_CONFLICT") {
          throw resourceStateConflict(error.message);
        }
        throw codedConflict(error.code, "Market state conflict", error.message);
      }
      if (error instanceof OptimisticConcurrencyError) {
        throw concurrencyConflict();
      }
      if (error instanceof IdempotencyConflictError) {
        throw idempotencyConflict();
      }
      if (error instanceof IdempotencyInProgressError) {
        throw idempotencyInProgress();
      }
      throw error;
    }
  }
}

function commandResponse(result: MarketCommandResult): MarketCommandResponse {
  return {
    data: {
      id: result.id,
      resourceType: result.resourceType,
      status: result.status,
      version: result.aggregateVersion,
      ...(result.revisionNo === undefined ? {} : { revisionNo: result.revisionNo })
    },
    meta: { correlationId: result.correlationId }
  };
}

function countryResource(value: Country): CountryResource {
  return {
    id: value.id,
    alpha2: value.alpha2.trim(),
    alpha3: value.alpha3.trim(),
    numericCode: value.numericCode.trim(),
    name: value.name,
    officialName: value.officialName,
    regionCode: value.regionCode,
    subregionCode: value.subregionCode,
    status: value.status,
    version: 1
  };
}

function marketResource(value: Market): MarketResource {
  return {
    id: value.id,
    key: value.key,
    name: value.name,
    countryId: value.countryId,
    currencyCode: value.currencyCode.trim(),
    locale: value.locale,
    timezone: value.timezone,
    status: value.status,
    version: value.rowVersion,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString()
  };
}

function segmentResource(value: MarketSegment): MarketSegmentResource {
  return {
    id: value.id,
    marketId: value.marketId,
    key: value.key,
    name: value.name,
    segmentType: value.segmentType,
    definition: value.definition,
    criteria: value.criteria as Record<string, unknown>,
    status: value.status,
    version: value.rowVersion,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString()
  };
}

function channelResource(value: Channel): MarketChannelResource {
  return {
    id: value.id,
    marketId: value.marketId,
    key: value.key,
    name: value.name,
    channelType: value.channelType,
    status: value.status,
    version: value.rowVersion,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString()
  };
}

function observationResource(value: MarketObservation): MarketObservationResource {
  return {
    id: value.id,
    marketId: value.marketId,
    segmentId: value.segmentId,
    channelId: value.channelId,
    observationKey: value.observationKey,
    revisionNo: value.revisionNo,
    supersedesObservationId: value.supersedesObservationId,
    sourceType: value.sourceType,
    sourceReference: value.sourceReference,
    sourceSnapshotHash: value.sourceSnapshotHash,
    metricKey: value.metricKey,
    metricValue: value.metricValue.toString(),
    unitCode: value.unitCode,
    geographyScope: value.geographyScope,
    geographyCode: value.geographyCode,
    method: value.method,
    licenseType: value.licenseType,
    allowedUsage: value.allowedUsage as Record<string, unknown>,
    observedAt: value.observedAt.toISOString(),
    collectedAt: value.collectedAt.toISOString(),
    status: value.status,
    version: value.rowVersion,
    publishedAt: value.publishedAt?.toISOString() ?? null,
    supersededAt: value.supersededAt?.toISOString() ?? null,
    createdAt: value.createdAt.toISOString(),
    updatedAt: value.updatedAt.toISOString()
  };
}
