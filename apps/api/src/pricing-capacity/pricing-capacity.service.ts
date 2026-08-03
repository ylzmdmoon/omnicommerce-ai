import { Inject, Injectable } from "@nestjs/common";
import type {
  CapacityPlanDetailResource, CapacityPlanListResponse, CapacityPlanResource, CapacityPlanResponse,
  CreateCapacityPlanRequest, CreatePriceDefinitionRequest, PriceDefinitionDetailResource,
  PriceDefinitionListResponse, PriceDefinitionResource, PriceDefinitionResponse,
  PricingCapacityCommandResponse, PricingCapacityReviewRequest, TenantContext,
  UpdateCapacityPlanRequest, UpdatePriceDefinitionRequest
} from "@omnicommerce/contracts";
import {
  activateCapacityPlan, approvePriceDefinition, archivePriceDefinition, createCapacityPlan, createPriceDefinition,
  getCapacityPlan, getPriceDefinition, IdempotencyConflictError, IdempotencyInProgressError,
  listCapacityPlans, listPriceDefinitions, mapPricingCapacityDatabaseError, markPriceDefinitionReady,
  OptimisticConcurrencyError, PricingCapacityInvalidReferenceError, PricingCapacityNotFoundError,
  PricingCapacityStateConflictError, PricingCapacityValidationError, rejectCapacityPlan, rejectPriceDefinition,
  retireCapacityPlan, submitCapacityPlan, submitPriceDefinition, type PricingCapacityCommandResult,
  updateCapacityPlan, updatePriceDefinition
} from "@omnicommerce/database";
import type { CommerceCapacityPlan, CommercePriceDefinition } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, codedUnprocessable, concurrencyConflict, idempotencyConflict, idempotencyInProgress, invalidReference, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }
@Injectable()
export class PricingCapacityService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}
  async createPrice(t:TenantContext,k:string,v:number,i:CreatePriceDefinitionRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>createPriceDefinition(this.prisma,t,k,{...i,expectedVersion:v})));}
  async updatePrice(t:TenantContext,k:string,id:string,v:number,i:UpdatePriceDefinitionRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>updatePriceDefinition(this.prisma,t,k,{id,expectedVersion:v,...i})));}
  async readyPrice(t:TenantContext,k:string,id:string,v:number):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>markPriceDefinitionReady(this.prisma,t,k,{id,expectedVersion:v})));}
  async submitPrice(t:TenantContext,k:string,id:string,v:number):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>submitPriceDefinition(this.prisma,t,k,{id,expectedVersion:v})));}
  async approvePrice(t:TenantContext,k:string,id:string,v:number,i:PricingCapacityReviewRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>approvePriceDefinition(this.prisma,t,k,{id,expectedVersion:v,reason:i.reason})));}
  async rejectPrice(t:TenantContext,k:string,id:string,v:number,i:PricingCapacityReviewRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>rejectPriceDefinition(this.prisma,t,k,{id,expectedVersion:v,reason:i.reason})));}
  async archivePrice(t:TenantContext,k:string,id:string,v:number):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>archivePriceDefinition(this.prisma,t,k,{id,expectedVersion:v})));}
  async prices(t:TenantContext,p:PageQuery):Promise<PriceDefinitionListResponse>{const result=await this.run(()=>listPriceDefinitions(this.prisma,t,p));return{data:result.items.map(priceSummary),meta:{correlationId:t.correlationId,nextCursor:result.nextCursor}};}
  async price(t:TenantContext,id:string):Promise<PriceDefinitionResponse>{return{data:priceDetail(await this.run(()=>getPriceDefinition(this.prisma,t,id))),meta:{correlationId:t.correlationId}};}
  async createCapacity(t:TenantContext,k:string,v:number,i:CreateCapacityPlanRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>createCapacityPlan(this.prisma,t,k,{...i,expectedVersion:v})));}
  async updateCapacity(t:TenantContext,k:string,id:string,v:number,i:UpdateCapacityPlanRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>updateCapacityPlan(this.prisma,t,k,{id,expectedVersion:v,...i})));}
  async submitCapacity(t:TenantContext,k:string,id:string,v:number):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>submitCapacityPlan(this.prisma,t,k,{id,expectedVersion:v})));}
  async activateCapacity(t:TenantContext,k:string,id:string,v:number,i:PricingCapacityReviewRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>activateCapacityPlan(this.prisma,t,k,{id,expectedVersion:v,reason:i.reason})));}
  async rejectCapacity(t:TenantContext,k:string,id:string,v:number,i:PricingCapacityReviewRequest):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>rejectCapacityPlan(this.prisma,t,k,{id,expectedVersion:v,reason:i.reason})));}
  async retireCapacity(t:TenantContext,k:string,id:string,v:number):Promise<PricingCapacityCommandResponse>{return response(await this.run(()=>retireCapacityPlan(this.prisma,t,k,{id,expectedVersion:v})));}
  async capacities(t:TenantContext,p:PageQuery):Promise<CapacityPlanListResponse>{const result=await this.run(()=>listCapacityPlans(this.prisma,t,p));return{data:result.items.map(capacitySummary),meta:{correlationId:t.correlationId,nextCursor:result.nextCursor}};}
  async capacity(t:TenantContext,id:string):Promise<CapacityPlanResponse>{return{data:capacityDetail(await this.run(()=>getCapacityPlan(this.prisma,t,id))),meta:{correlationId:t.correlationId}};}
  private async run<T>(operation:()=>Promise<T>):Promise<T>{try{return await operation();}catch(raw){const error=mapPricingCapacityDatabaseError(raw);if(error instanceof PricingCapacityValidationError){if(error.code==="VALIDATION_FAILED")throw validationFailed(error.message);throw codedUnprocessable(error.code,"Pricing or capacity validation failed",error.message);}if(error instanceof PricingCapacityInvalidReferenceError)throw invalidReference(error.message);if(error instanceof PricingCapacityNotFoundError)throw resourceNotFound(error.message);if(error instanceof PricingCapacityStateConflictError)throw codedConflict(error.code,"Pricing or capacity governance conflict",error.message);if(error instanceof OptimisticConcurrencyError)throw concurrencyConflict();if(error instanceof IdempotencyConflictError)throw idempotencyConflict();if(error instanceof IdempotencyInProgressError)throw idempotencyInProgress();throw error;}}
}
function response(value:PricingCapacityCommandResult):PricingCapacityCommandResponse{return{data:{id:value.id,resourceType:value.resourceType,status:value.status,version:value.aggregateVersion,offerId:value.offerId,offerSnapshotHash:value.offerSnapshotHash,contentHash:value.contentHash},meta:{correlationId:value.correlationId}};}
function priceSummary(v:CommercePriceDefinition):PriceDefinitionResource{return{id:v.id,offerId:v.offerId,priceKey:v.priceKey,pricingModel:v.pricingModel,currencyCode:v.currencyCode?.trim()??null,amountMinor:v.amountMinor?.toString()??null,billingUnitKey:v.billingUnitKey,validFrom:v.validFrom?.toISOString()??null,validUntil:v.validUntil?.toISOString()??null,status:v.status,ownerMemberId:v.ownerMemberId,version:v.rowVersion,approvedAt:v.approvedAt?.toISOString()??null,archivedAt:v.archivedAt?.toISOString()??null,createdAt:v.createdAt.toISOString(),updatedAt:v.updatedAt.toISOString()};}
function priceDetail(v:CommercePriceDefinition):PriceDefinitionDetailResource{return{...priceSummary(v),pricingTerms:v.pricingTerms as Record<string,unknown>,reviewedByMemberId:v.reviewedByMemberId,reviewReason:v.reviewReason,offerVersion:v.offerVersion,offerStatus:v.offerStatus,offerContentHash:v.offerContentHash,offerCatalogSnapshotHash:v.offerCatalogSnapshotHash,offerSnapshotHash:v.offerSnapshotHash,priceContentHash:v.priceContentHash};}
function capacitySummary(v:CommerceCapacityPlan):CapacityPlanResource{return{id:v.id,offerId:v.offerId,capacityKey:v.capacityKey,capacityModel:v.capacityModel,capacityUnitKey:v.capacityUnitKey,capacityLimit:v.capacityLimit?.toString()??null,windowStart:v.windowStart?.toISOString()??null,windowEnd:v.windowEnd?.toISOString()??null,status:v.status,ownerMemberId:v.ownerMemberId,version:v.rowVersion,activatedAt:v.activatedAt?.toISOString()??null,retiredAt:v.retiredAt?.toISOString()??null,createdAt:v.createdAt.toISOString(),updatedAt:v.updatedAt.toISOString()};}
function capacityDetail(v:CommerceCapacityPlan):CapacityPlanDetailResource{return{...capacitySummary(v),capacityTerms:v.capacityTerms as Record<string,unknown>,reviewedByMemberId:v.reviewedByMemberId,reviewReason:v.reviewReason,offerVersion:v.offerVersion,offerStatus:v.offerStatus,offerContentHash:v.offerContentHash,offerCatalogSnapshotHash:v.offerCatalogSnapshotHash,offerSnapshotHash:v.offerSnapshotHash,capacityContentHash:v.capacityContentHash};}
