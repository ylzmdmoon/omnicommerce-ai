import {
  acceptExperimentLearning,
  acceptOpportunityCandidate,
  activateMarket,
  activateOpportunityHypothesis,
  completeExperiment,
  createExperiment,
  createExperimentRun,
  createHumanOpportunityCandidate,
  createMarket,
  createMarketObservation,
  createOpportunityAssessment,
  markExperimentReady,
  markOpportunityHypothesisReady,
  PrismaClient,
  proposeExperimentLearning,
  publishMarketObservation,
  recordExperimentMeasurement,
  startExperiment,
  startExperimentRun,
  submitExperimentLearning,
  submitOpportunityCandidate,
  succeedExperimentRun
} from "@omnicommerce/database";

import { deterministicUuid, requireRunId, runKey } from "./run-identity.js";
import { requireStagingDatabaseIdentity } from "./staging-environment.js";

export const CW005A_SEED_TRANSACTION_MAX_WAIT_MS = 5_000;
export const CW005A_SEED_TRANSACTION_TIMEOUT_MS = 20_000;

export interface SeedPrismaClientOptions {
  datasourceUrl: string;
  transactionOptions: {
    maxWait: number;
    timeout: number;
  };
}

export function seedPrismaClientOptions(databaseUrl: string): SeedPrismaClientOptions {
  return {
    datasourceUrl: databaseUrl,
    transactionOptions: {
      maxWait: CW005A_SEED_TRANSACTION_MAX_WAIT_MS,
      timeout: CW005A_SEED_TRANSACTION_TIMEOUT_MS
    }
  };
}

export interface SeedCommercePrerequisiteConfig {
  databaseUrl: string;
  expectedDatabaseName: string;
  organizationKey: string;
  runId: string;
  countryAlpha2: string;
  userEmail: string;
}

export interface SeedCommercePrerequisiteResult {
  runId: string;
  organizationId: string;
  memberId: string;
  experimentId: string;
  learningId: string;
  learningStatus: "ACCEPTED";
  source: "ACCEPTED_DATABASE_COMMAND_LAYER";
}

export function loadSeedCommercePrerequisiteConfig(
  environment: NodeJS.ProcessEnv = process.env
): SeedCommercePrerequisiteConfig {
  const identity = requireStagingDatabaseIdentity(environment);
  const userEmail = environment.CW005A_STAGING_USER_EMAIL?.normalize("NFKC").trim().toLowerCase();
  if (userEmail === undefined) throw new Error("CW005A_STAGING_USER_EMAIL is required.");
  const countryAlpha2 = (environment.CW005A_COUNTRY_ALPHA2 ?? "CN").normalize("NFKC").trim().toUpperCase();
  if (!/^[A-Z]{2}$/u.test(countryAlpha2)) throw new Error("CW005A_COUNTRY_ALPHA2 must contain exactly two ASCII letters.");
  return { ...identity, runId: requireRunId(environment.CW005A_RUN_ID), countryAlpha2, userEmail };
}

export async function seedCommercePrerequisite(
  prisma: PrismaClient,
  config: SeedCommercePrerequisiteConfig
): Promise<SeedCommercePrerequisiteResult> {
  const organization = await prisma.organization.findFirst({ where: { legalName: `cw005a:${config.organizationKey}` } });
  if (organization === null) throw new Error("CW005A identity bootstrap must run before prerequisite seeding.");
  const user = await prisma.userAccount.findUnique({ where: { emailNormalized: config.userEmail } });
  if (user === null) throw new Error("CW005A staging user is missing.");
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: organization.id, userId: user.id } }
  });
  if (member === null || member.status !== "ACTIVE") throw new Error("CW005A staging membership is not ACTIVE.");
  const country = await prisma.country.findUnique({ where: { alpha2: config.countryAlpha2 } });
  if (country === null) throw new Error("Configured staging Country reference data is missing; seed is fail-closed.");
  const context = {
    organizationId: organization.id,
    actorId: user.id,
    correlationId: deterministicUuid(config.runId, "prerequisite.correlation")
  };
  const commandId = (purpose: string): string => deterministicUuid(config.runId, `prerequisite.${purpose}`);
  const market = await createMarket(prisma, context, commandId("market.create"), {
    key: runKey(config.runId, "market"),
    name: `CW005A ${config.runId} synthetic market`,
    countryId: country.id,
    currencyCode: "USD",
    locale: "en-US",
    timezone: "UTC"
  });
  await activateMarket(prisma, context, commandId("market.activate"), { id: market.id, expectedVersion: 1 });
  const observation = await createMarketObservation(prisma, context, commandId("observation.create"), {
    marketId: market.id,
    observationKey: runKey(config.runId, "observation"),
    sourceType: "SYNTHETIC_DATASET",
    sourceReference: `synthetic://cw005a/${config.runId}/market-signal`,
    sourceSnapshotHash: "5".repeat(64),
    metricKey: "cw005a.synthetic.signal",
    metricValue: "42",
    unitCode: "INDEX",
    geographyScope: "COUNTRY",
    geographyCode: config.countryAlpha2,
    method: "Deterministic synthetic staging prerequisite generated through accepted commands.",
    licenseType: "SYNTHETIC_STAGING_ONLY",
    allowedUsage: { stagingE2e: true },
    observedAt: "2026-08-12T00:00:00.000Z",
    collectedAt: "2026-08-12T00:01:00.000Z"
  });
  await publishMarketObservation(prisma, context, commandId("observation.publish"), { id: observation.id, expectedVersion: 1 });
  const candidate = await createHumanOpportunityCandidate(prisma, context, commandId("candidate.create"), {
    marketId: market.id,
    proposedOwnerMemberId: member.id,
    title: `CW005A ${config.runId} synthetic opportunity`,
    hypothesisStatement: "A deterministic synthetic customer workflow can complete the governed staging execution path.",
    falsificationCriteria: "The hypothesis is refuted when the accepted API flow cannot reach its declared terminal state.",
    proposedSupportLinks: [{ sourceType: "MARKET_OBSERVATION", sourceId: observation.id, sourceVersion: 1, relation: "SUPPORTS" }]
  });
  await submitOpportunityCandidate(prisma, context, commandId("candidate.submit"), { id: candidate.id, expectedVersion: 1 });
  const acceptedCandidate = await acceptOpportunityCandidate(prisma, context, commandId("candidate.accept"), {
    id: candidate.id,
    expectedVersion: 2,
    reason: "Human-authorized synthetic staging prerequisite."
  });
  const hypothesisId = acceptedCandidate.hypothesisId;
  if (hypothesisId === undefined) throw new Error("Accepted Opportunity did not create its governed Hypothesis.");
  await markOpportunityHypothesisReady(prisma, context, commandId("hypothesis.ready"), { id: hypothesisId, expectedVersion: 1 });
  const assessment = await createOpportunityAssessment(prisma, context, commandId("hypothesis.assess"), {
    id: hypothesisId,
    expectedVersion: 2,
    potentialScore: 70,
    evidenceConfidenceScore: 70,
    executionRiskScore: 20,
    complianceBlocked: false,
    commercialThresholdMet: true,
    summary: "Synthetic staging assessment with no customer data or commercial commitment."
  });
  await activateOpportunityHypothesis(prisma, context, commandId("hypothesis.activate"), {
    id: hypothesisId,
    expectedVersion: 2,
    assessmentId: assessment.id,
    reason: "Human-authorized activation for CW005A staging only."
  });
  const experiment = await createExperiment(prisma, context, commandId("experiment.create"), {
    hypothesisId,
    expectedVersion: 3,
    ownerMemberId: member.id,
    title: `CW005A ${config.runId} governed synthetic experiment`,
    objective: "Establish an accepted prerequisite for a deterministic API-first staging execution.",
    method: "Execute a bounded synthetic procedure without contacting a customer or Partner.",
    successCriteria: "The deterministic synthetic measurement reaches its declared threshold.",
    failureCriteria: "The deterministic synthetic measurement remains below its declared threshold.",
    measurementPlan: { metric: "cw005a.readiness", threshold: 1 }
  });
  await markExperimentReady(prisma, context, commandId("experiment.ready"), { id: experiment.id, expectedVersion: 1 });
  await startExperiment(prisma, context, commandId("experiment.start"), { id: experiment.id, expectedVersion: 2 });
  const run = await createExperimentRun(prisma, context, commandId("run.create"), {
    experimentId: experiment.id,
    expectedVersion: 3,
    operatorMemberId: member.id,
    executionContext: { mode: "cw005a.synthetic.staging" }
  });
  await startExperimentRun(prisma, context, commandId("run.start"), { id: run.id, expectedVersion: 1 });
  await recordExperimentMeasurement(prisma, context, commandId("measurement.record"), {
    runId: run.id,
    expectedVersion: 2,
    metricKey: "cw005a.readiness",
    metricLabel: "CW005A staging readiness",
    value: { integer: 1 },
    unit: "boolean",
    observedAt: "2026-08-12T00:02:00.000Z"
  });
  await succeedExperimentRun(prisma, context, commandId("run.succeed"), { id: run.id, expectedVersion: 2 });
  await completeExperiment(prisma, context, commandId("experiment.complete"), { id: experiment.id, expectedVersion: 3 });
  const learning = await proposeExperimentLearning(prisma, context, commandId("learning.propose"), {
    experimentId: experiment.id,
    expectedVersion: 4,
    outcome: "SUPPORTS_HYPOTHESIS",
    statement: "The deterministic synthetic staging prerequisite supports the bounded E2E readiness hypothesis.",
    implication: "Proceed only through the accepted human-governed Commerce API and execution boundaries."
  });
  await submitExperimentLearning(prisma, context, commandId("learning.submit"), { id: learning.id, expectedVersion: 1 });
  await acceptExperimentLearning(prisma, context, commandId("learning.accept"), {
    id: learning.id,
    expectedVersion: 2,
    reason: "Human-authorized CW005A synthetic prerequisite acceptance."
  });
  return {
    runId: config.runId,
    organizationId: organization.id,
    memberId: member.id,
    experimentId: experiment.id,
    learningId: learning.id,
    learningStatus: "ACCEPTED",
    source: "ACCEPTED_DATABASE_COMMAND_LAYER"
  };
}

async function main(): Promise<void> {
  const config = loadSeedCommercePrerequisiteConfig();
  const prisma = new PrismaClient(seedPrismaClientOptions(config.databaseUrl));
  try {
    await prisma.$connect();
    const rows = await prisma.$queryRaw<Array<{ databaseName: string }>>`SELECT current_database() AS "databaseName"`;
    if (rows[0]?.databaseName !== config.expectedDatabaseName) throw new Error("Connected database identity does not match CW005A_EXPECTED_DATABASE_NAME.");
    process.stdout.write(`${JSON.stringify(await seedCommercePrerequisite(prisma, config))}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.endsWith("seed-commerce-source.ts") === true) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : "Unknown seed failure" })}\n`);
    process.exitCode = 1;
  });
}
