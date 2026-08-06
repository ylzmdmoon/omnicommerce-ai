import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import type { PrismaClient } from "@prisma/client";

import {
  acceptCommerceAdapterRequest,
  acceptExperimentLearning,
  acceptOpportunityCandidate,
  activateMarket,
  activateOpportunityHypothesis,
  activateCapacityPlan,
  approvePriceDefinition,
  approveCommerceIntent,
  completeCommerceAdapterRequest,
  completeExperiment,
  createCommerceAdapterRequest,
  createCommerceIntent,
  createCommercialCatalogItem,
  createCommercialOffer,
  createExperiment,
  createExperimentRun,
  createHumanOpportunityCandidate,
  createMarket,
  createMarketObservation,
  createOpportunityAssessment,
  createCapacityPlan,
  createPriceDefinition,
  markCommerceAdapterRequestReady,
  markCommercialOfferReady,
  markExperimentReady,
  markOpportunityHypothesisReady,
  markPriceDefinitionReady,
  proposeExperimentLearning,
  publishMarketObservation,
  recordExperimentMeasurement,
  startExperiment,
  startExperimentRun,
  submitCommercialCatalogItem,
  submitCommercialOffer,
  submitCommerceAdapterRequest,
  submitCommerceIntent,
  submitExperimentLearning,
  submitOpportunityCandidate,
  submitCapacityPlan,
  submitPriceDefinition,
  succeedExperimentRun
} from "../../src/index.js";
import { activateCommercialCatalogItem, approveCommercialOffer } from "../../src/index.js";

export interface CommercialTestFixture {
  organizationId: string;
  userId: string;
  memberId: string;
  context: TenantContext;
  learningId: string;
  experimentId: string;
}

export async function createCommercialTestFixture(prisma: PrismaClient, countryId: string, prefix = "cw004fa"): Promise<CommercialTestFixture> {
  const organizationId = randomUUID(); const userId = randomUUID();
  await prisma.userAccount.create({ data: { id: userId, emailNormalized: `${prefix}-${userId}@example.invalid`, displayName: "CW-004F-A actor" } });
  await prisma.organization.create({ data: { id: organizationId, name: `CW-004F-A ${organizationId}` } });
  const member = await prisma.organizationMember.create({ data: { organizationId, userId } });
  const context = { organizationId, actorId: userId, correlationId: randomUUID() };
  const market = await createMarket(prisma, context, randomUUID(), { key: `${prefix}.${randomUUID().replaceAll("-", "")}`, name: "Synthetic commercial market", countryId, currencyCode: "USD", locale: "en-US", timezone: "UTC" });
  await activateMarket(prisma, context, randomUUID(), { id: market.id, expectedVersion: 1 });
  const observation = await createMarketObservation(prisma, context, randomUUID(), { marketId: market.id, observationKey: `${prefix}.${randomUUID().replaceAll("-", "")}`, sourceType: "SYNTHETIC_DATASET", sourceReference: `synthetic://${prefix}/${randomUUID()}`, sourceSnapshotHash: "e".repeat(64), metricKey: "market.synthetic.signal", metricValue: "42", unitCode: "INDEX", geographyScope: "COUNTRY", geographyCode: "XZ", method: "Deterministic synthetic Commercial Catalog fixture.", licenseType: "SYNTHETIC_TEST_ONLY", allowedUsage: { analysis: true }, observedAt: "2026-08-03T00:00:00.000Z", collectedAt: "2026-08-03T01:00:00.000Z" });
  await publishMarketObservation(prisma, context, randomUUID(), { id: observation.id, expectedVersion: 1 });
  const candidate = await createHumanOpportunityCandidate(prisma, context, randomUUID(), { marketId: market.id, proposedOwnerMemberId: member.id, title: "Synthetic commercial opportunity", hypothesisStatement: "Synthetic customers will exhibit a measurable and reproducible response.", falsificationCriteria: "The hypothesis is refuted when the controlled metric remains below threshold.", proposedSupportLinks: [{ sourceType: "MARKET_OBSERVATION", sourceId: observation.id, sourceVersion: 1, relation: "SUPPORTS" }] });
  await submitOpportunityCandidate(prisma, context, randomUUID(), { id: candidate.id, expectedVersion: 1 });
  const accepted = await acceptOpportunityCandidate(prisma, context, randomUUID(), { id: candidate.id, expectedVersion: 2, reason: "Synthetic acceptance." });
  const hypothesisId = accepted.hypothesisId!;
  await markOpportunityHypothesisReady(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 1 });
  const assessment = await createOpportunityAssessment(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 70, evidenceConfidenceScore: 70, executionRiskScore: 20, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic assessment." });
  await activateOpportunityHypothesis(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 2, assessmentId: assessment.id, reason: "Synthetic activation." });
  const experiment = await createExperiment(prisma, context, randomUUID(), { hypothesisId, expectedVersion: 3, ownerMemberId: member.id, title: "Synthetic governed experiment", objective: "Measure a deterministic synthetic commercial opportunity response.", method: "Execute a controlled synthetic procedure without external network access.", successCriteria: "The canonical synthetic metric reaches the declared threshold.", failureCriteria: "The canonical synthetic metric remains below the declared threshold.", measurementPlan: { metric: "conversion.rate", threshold: 0.2 } });
  await markExperimentReady(prisma, context, randomUUID(), { id: experiment.id, expectedVersion: 1 }); await startExperiment(prisma, context, randomUUID(), { id: experiment.id, expectedVersion: 2 });
  const run = await createExperimentRun(prisma, context, randomUUID(), { experimentId: experiment.id, expectedVersion: 3, operatorMemberId: member.id, executionContext: { mode: "synthetic" } });
  await startExperimentRun(prisma, context, randomUUID(), { id: run.id, expectedVersion: 1 });
  await recordExperimentMeasurement(prisma, context, randomUUID(), { runId: run.id, expectedVersion: 2, metricKey: "conversion.rate", metricLabel: "Conversion rate", value: { decimal: "0.25" }, unit: "ratio", observedAt: "2026-08-03T02:00:00.000Z" });
  await succeedExperimentRun(prisma, context, randomUUID(), { id: run.id, expectedVersion: 2 }); await completeExperiment(prisma, context, randomUUID(), { id: experiment.id, expectedVersion: 3 });
  const learning = await proposeExperimentLearning(prisma, context, randomUUID(), { experimentId: experiment.id, expectedVersion: 4, outcome: "SUPPORTS_HYPOTHESIS", statement: "The synthetic result supports the bounded opportunity hypothesis.", implication: "Proceed only through human-governed internal commercial definitions." });
  await submitExperimentLearning(prisma, context, randomUUID(), { id: learning.id, expectedVersion: 1 }); await acceptExperimentLearning(prisma, context, randomUUID(), { id: learning.id, expectedVersion: 2, reason: "Human-governed acceptance." });
  return { organizationId, userId, memberId: member.id, context, learningId: learning.id, experimentId: experiment.id };
}

export async function createApprovedCommerceIntent(prisma: PrismaClient, value: CommercialTestFixture): Promise<string> {
  const intent = await createCommerceIntent(prisma, value.context, randomUUID(), { sourceLearningId: value.learningId, expectedVersion: 3, ownerMemberId: value.memberId, title: "Synthetic approved commerce intent", description: "A governed intent used only for internal Commercial Catalog tests.", intentType: "PRODUCT_DISCOVERY" });
  await submitCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 1 });
  await approveCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 2, reason: "Approved for internal catalog governance only." });
  return intent.id;
}

export async function createCompletedCommerceAdapter(prisma: PrismaClient, value: CommercialTestFixture, commerceIntentId: string): Promise<string> {
  const adapter = await createCommerceAdapterRequest(prisma, value.context, randomUUID(), { commerceIntentId, expectedVersion: 3, adapterType: "OTHER", operationType: "catalog.definition", requestSchema: { type: "object" } });
  await markCommerceAdapterRequestReady(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 1 });
  await submitCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 2 });
  await acceptCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 3, reason: "Approved boundary definition only." });
  await completeCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 4 });
  return adapter.id;
}

export async function createApprovedCommercialOffer(prisma: PrismaClient, value: CommercialTestFixture): Promise<string> {
  const intentId = await createApprovedCommerceIntent(prisma, value);
  const catalog = await createCommercialCatalogItem(prisma, value.context, randomUUID(), {
    sourceIntentId: intentId,
    expectedVersion: 3,
    itemType: "SERVICE",
    classificationKey: `synthetic.pricing.${randomUUID().replaceAll("-", "")}`,
    title: "Synthetic governed pricing catalog",
    description: "A synthetic active catalog used only for governed price and capacity definitions.",
    specificationSchema: { type: "object" },
    ownerMemberId: value.memberId
  });
  await submitCommercialCatalogItem(prisma, value.context, randomUUID(), { id: catalog.id, expectedVersion: 1 });
  await activateCommercialCatalogItem(prisma, value.context, randomUUID(), { id: catalog.id, expectedVersion: 2, reason: "Synthetic activation for pricing and capacity governance." });
  const offer = await createCommercialOffer(prisma, value.context, randomUUID(), {
    catalogItemId: catalog.id,
    expectedVersion: 3,
    offerType: "ONE_TIME",
    fulfillmentModel: "REMOTE_SERVICE",
    title: "Synthetic approved pricing offer",
    summary: "A governed internal offer used only for deterministic pricing and capacity tests.",
    scopeOfSupply: "Provide a bounded synthetic service scope without creating a customer commitment.",
    eligibilityCriteria: "Only synthetic test actors operating within the governed tenant are eligible.",
    serviceLevelTerms: "The internal definition provides no external service-level commitment or execution.",
    customerResponsibilities: "The synthetic customer supplies only non-sensitive deterministic test inputs.",
    providerResponsibilities: "The synthetic provider maintains the internal governance boundary in tests.",
    exclusions: "Orders, reservations, inventory, payments, invoices and external dispatch are excluded.",
    ownerMemberId: value.memberId
  });
  await markCommercialOfferReady(prisma, value.context, randomUUID(), { id: offer.id, expectedVersion: 1 });
  await submitCommercialOffer(prisma, value.context, randomUUID(), { id: offer.id, expectedVersion: 2 });
  await approveCommercialOffer(prisma, value.context, randomUUID(), { id: offer.id, expectedVersion: 3, reason: "Synthetic approval for governed pricing and capacity definitions." });
  return offer.id;
}

export async function createApprovedAdapterCommercialOffer(prisma: PrismaClient, value: CommercialTestFixture): Promise<{ offerId: string; adapterRequestId: string }> {
  const intentId = await createApprovedCommerceIntent(prisma, value);
  const adapterRequestId = await createCompletedCommerceAdapter(prisma, value, intentId);
  const catalog = await createCommercialCatalogItem(prisma, value.context, randomUUID(), {
    sourceIntentId: intentId,
    sourceAdapterRequestId: adapterRequestId,
    expectedVersion: 3,
    itemType: "SERVICE",
    classificationKey: `synthetic.dispatch.${randomUUID().replaceAll("-", "")}`,
    title: "Synthetic governed dispatch catalog",
    description: "A synthetic active catalog connected to one completed Adapter Request for dispatch tests.",
    specificationSchema: { type: "object" },
    ownerMemberId: value.memberId
  });
  await submitCommercialCatalogItem(prisma, value.context, randomUUID(), { id: catalog.id, expectedVersion: 1 });
  await activateCommercialCatalogItem(prisma, value.context, randomUUID(), { id: catalog.id, expectedVersion: 2, reason: "Synthetic activation for dispatch governance." });
  const offer = await createCommercialOffer(prisma, value.context, randomUUID(), {
    catalogItemId: catalog.id,
    expectedVersion: 3,
    offerType: "ONE_TIME",
    fulfillmentModel: "REMOTE_SERVICE",
    title: "Synthetic approved dispatch offer",
    summary: "A governed internal offer used only for deterministic dispatch authorization tests.",
    scopeOfSupply: "Provide a bounded synthetic service definition without external execution.",
    eligibilityCriteria: "Only synthetic tenant-scoped test actors are eligible.",
    serviceLevelTerms: "No external service-level commitment or execution is created.",
    customerResponsibilities: "The synthetic customer provides deterministic non-secret test inputs.",
    providerResponsibilities: "The synthetic provider preserves the internal queue boundary.",
    exclusions: "Network calls, credentials, external payloads and execution attempts are excluded.",
    ownerMemberId: value.memberId
  });
  await markCommercialOfferReady(prisma, value.context, randomUUID(), { id: offer.id, expectedVersion: 1 });
  await submitCommercialOffer(prisma, value.context, randomUUID(), { id: offer.id, expectedVersion: 2 });
  await approveCommercialOffer(prisma, value.context, randomUUID(), { id: offer.id, expectedVersion: 3, reason: "Synthetic approval for dispatch authorization." });
  return { offerId: offer.id, adapterRequestId };
}

export async function createApprovedPriceAndActiveCapacityForAdapter(prisma: PrismaClient, value: CommercialTestFixture): Promise<{ offerId: string; adapterRequestId: string; priceDefinitionId: string; capacityPlanId: string }> {
  const parent = await createApprovedAdapterCommercialOffer(prisma, value);
  const price = await createPriceDefinition(prisma, value.context, randomUUID(), { offerId: parent.offerId, expectedVersion: 4, priceKey: `dispatch.price.${randomUUID().replaceAll("-", "")}`, pricingModel: "FIXED", currencyCode: "USD", amountMinor: "1250", billingUnitKey: "unit", pricingTerms: { mode: "synthetic" }, validFrom: "2026-08-03T00:00:00.000Z", validUntil: "2030-08-03T00:00:00.000Z", ownerMemberId: value.memberId });
  await markPriceDefinitionReady(prisma, value.context, randomUUID(), { id: price.id, expectedVersion: 1 });
  await submitPriceDefinition(prisma, value.context, randomUUID(), { id: price.id, expectedVersion: 2 });
  await approvePriceDefinition(prisma, value.context, randomUUID(), { id: price.id, expectedVersion: 3, reason: "Synthetic dispatch price approval." });
  const capacity = await createCapacityPlan(prisma, value.context, randomUUID(), { offerId: parent.offerId, expectedVersion: 4, capacityKey: `dispatch.capacity.${randomUUID().replaceAll("-", "")}`, capacityModel: "FINITE", capacityUnitKey: "unit", capacityLimit: "100", windowStart: "2026-08-03T00:00:00.000Z", windowEnd: "2030-08-03T00:00:00.000Z", capacityTerms: { mode: "synthetic" }, ownerMemberId: value.memberId });
  await submitCapacityPlan(prisma, value.context, randomUUID(), { id: capacity.id, expectedVersion: 1 });
  await activateCapacityPlan(prisma, value.context, randomUUID(), { id: capacity.id, expectedVersion: 2, reason: "Synthetic dispatch capacity activation." });
  return { ...parent, priceDefinitionId: price.id, capacityPlanId: capacity.id };
}

export async function createApprovedPriceAndActiveCapacity(
  prisma: PrismaClient,
  value: CommercialTestFixture,
  options: { amountMinor?: string; capacityLimit?: string; capacityModel?: "FINITE" | "UNLIMITED" | "MANUAL_APPROVAL" | "OTHER"; capacityWindowDurationMs?: number } = {}
): Promise<{ offerId: string; priceDefinitionId: string; capacityPlanId: string }> {
  const offerId = await createApprovedCommercialOffer(prisma, value);
  const price = await createPriceDefinition(prisma, value.context, randomUUID(), {
    offerId,
    expectedVersion: 4,
    priceKey: `price.${randomUUID().replaceAll("-", "")}`,
    pricingModel: "FIXED",
    currencyCode: "USD",
    amountMinor: options.amountMinor ?? "1250",
    billingUnitKey: "unit",
    pricingTerms: { mode: "synthetic" },
    validFrom: "2026-08-03T00:00:00.000Z",
    validUntil: "2030-08-03T00:00:00.000Z",
    ownerMemberId: value.memberId
  });
  await markPriceDefinitionReady(prisma, value.context, randomUUID(), { id: price.id, expectedVersion: 1 });
  await submitPriceDefinition(prisma, value.context, randomUUID(), { id: price.id, expectedVersion: 2 });
  await approvePriceDefinition(prisma, value.context, randomUUID(), { id: price.id, expectedVersion: 3, reason: "Synthetic price approval for Order tests." });
  const capacityModel = options.capacityModel ?? "FINITE";
  const capacity = await createCapacityPlan(prisma, value.context, randomUUID(), {
    offerId,
    expectedVersion: 4,
    capacityKey: `capacity.${randomUUID().replaceAll("-", "")}`,
    capacityModel,
    capacityUnitKey: "unit",
    capacityLimit: capacityModel === "FINITE" ? options.capacityLimit ?? "100" : capacityModel === "OTHER" ? options.capacityLimit ?? null : null,
    windowStart: "2026-08-03T00:00:00.000Z",
    windowEnd: options.capacityWindowDurationMs === undefined ? "2030-08-03T00:00:00.000Z" : new Date(Date.now() + options.capacityWindowDurationMs).toISOString(),
    capacityTerms: { mode: "synthetic" },
    ownerMemberId: value.memberId
  });
  await submitCapacityPlan(prisma, value.context, randomUUID(), { id: capacity.id, expectedVersion: 1 });
  await activateCapacityPlan(prisma, value.context, randomUUID(), { id: capacity.id, expectedVersion: 2, reason: "Synthetic capacity activation for Order tests." });
  return { offerId, priceDefinitionId: price.id, capacityPlanId: capacity.id };
}
