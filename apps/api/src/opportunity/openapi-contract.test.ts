import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const openApiPath = fileURLToPath(
  new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)
);
const document = z.record(z.string(), z.unknown()).parse(
  load(readFileSync(openApiPath, "utf8"))
);
const paths = z.record(z.string(), z.unknown()).parse(document.paths);
const components = z.record(z.string(), z.unknown()).parse(document.components);
const schemas = z.record(z.string(), z.unknown()).parse(components.schemas);

function object(value: unknown): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).parse(value);
}

const opportunityPaths = [
  "/api/v1/opportunity-candidates",
  "/api/v1/opportunity-candidates/from-ai",
  "/api/v1/opportunity-candidates/{id}",
  "/api/v1/opportunity-candidates/{id}/submit",
  "/api/v1/opportunity-candidates/{id}/accept",
  "/api/v1/opportunity-candidates/{id}/reject",
  "/api/v1/opportunity-candidates/{id}/expire",
  "/api/v1/opportunity-hypotheses",
  "/api/v1/opportunity-hypotheses/{id}",
  "/api/v1/opportunity-hypotheses/{id}/support-links",
  "/api/v1/opportunity-hypotheses/{id}/assessments",
  "/api/v1/opportunity-hypotheses/{id}/ready",
  "/api/v1/opportunity-hypotheses/{id}/activate",
  "/api/v1/opportunity-hypotheses/{id}/conclude",
  "/api/v1/opportunity-hypotheses/{id}/retire"
] as const;

describe("CW-004E-C Opportunity OpenAPI contract", () => {
  it("publishes all 18 locked HTTP operations with unique operationIds", () => {
    for (const path of opportunityPaths) expect(paths).toHaveProperty(path);
    const operations = opportunityPaths.flatMap((path) =>
      Object.values(object(paths[path])).filter(
        (value) =>
          typeof value === "object" &&
          value !== null &&
          "operationId" in value
      )
    ).map((value) => object(value).operationId);
    expect(operations).toHaveLength(18);
    expect(new Set(operations).size).toBe(18);
  });

  it("keeps every Opportunity write request strict and Tenant-neutral", () => {
    for (const name of [
      "OpportunitySupportReference",
      "CreateHumanOpportunityCandidateRequest",
      "CreateAIOpportunityCandidateRequest",
      "OpportunityReasonRequest",
      "CreateOpportunityAssessmentRequest",
      "ActivateOpportunityHypothesisRequest",
      "ConcludeOpportunityHypothesisRequest"
    ]) {
      const schema = object(schemas[name]);
      expect(schema.additionalProperties).toBe(false);
      const properties = object(schema.properties);
      for (const forbidden of [
        "organizationId",
        "tenantId",
        "actorId",
        "status",
        "rowVersion",
        "supportSnapshot"
      ]) {
        expect(properties).not.toHaveProperty(forbidden);
      }
    }
  });

  it("locks the AI request to aiOutputCandidateId only", () => {
    const schema = object(schemas.CreateAIOpportunityCandidateRequest);
    expect(schema.required).toEqual(["aiOutputCandidateId"]);
    expect(Object.keys(object(schema.properties))).toEqual([
      "aiOutputCandidateId"
    ]);
  });

  it("documents three independent integer scores and no aggregate score", () => {
    const assessment = object(schemas.CreateOpportunityAssessmentRequest);
    const properties = object(assessment.properties);
    for (const score of [
      "potentialScore",
      "evidenceConfidenceScore",
      "executionRiskScore"
    ]) {
      expect(object(properties[score])).toMatchObject({
        type: "integer",
        minimum: 0,
        maximum: 100
      });
    }
    expect(properties).not.toHaveProperty("aggregateScore");
  });

  it("returns lifecycle Reasons only from the strict Hypothesis detail resource", () => {
    const listResource = object(schemas.OpportunityHypothesisResource);
    const detailResource = object(schemas.OpportunityHypothesisDetailResource);
    const listProperties = object(listResource.properties);
    const detailProperties = object(detailResource.properties);
    expect(listResource.additionalProperties).toBe(false);
    expect(detailResource.additionalProperties).toBe(false);
    for (const reason of [
      "activationReason",
      "conclusionReason",
      "retirementReason"
    ]) {
      expect(listProperties).not.toHaveProperty(reason);
      expect(detailProperties).toHaveProperty(reason);
      expect(object(detailProperties[reason])).toMatchObject({
        type: ["string", "null"],
        minLength: 1,
        maxLength: 2000
      });
    }
    expect(
      object(object(schemas.OpportunityHypothesisResponse).properties).data
    ).toEqual({ $ref: "#/components/schemas/OpportunityHypothesisDetailResource" });
  });

  it("requires Idempotency-Key on every Opportunity POST operation", () => {
    for (const path of opportunityPaths) {
      const post = object(paths[path]).post;
      if (post !== undefined) {
        expect(JSON.stringify(post)).toContain(
          "#/components/parameters/IdempotencyKey"
        );
      }
    }
  });

  it("requires If-Match on every versioned Opportunity command", () => {
    for (const path of [
      "/api/v1/opportunity-candidates/{id}/submit",
      "/api/v1/opportunity-candidates/{id}/accept",
      "/api/v1/opportunity-candidates/{id}/reject",
      "/api/v1/opportunity-candidates/{id}/expire",
      "/api/v1/opportunity-hypotheses/{id}/support-links",
      "/api/v1/opportunity-hypotheses/{id}/assessments",
      "/api/v1/opportunity-hypotheses/{id}/ready",
      "/api/v1/opportunity-hypotheses/{id}/activate",
      "/api/v1/opportunity-hypotheses/{id}/conclude",
      "/api/v1/opportunity-hypotheses/{id}/retire"
    ]) {
      expect(JSON.stringify(object(paths[path]).post)).toContain(
        "#/components/parameters/IfMatch"
      );
    }
  });

  it("documents strong ETags, no-store and governed non-automatic semantics", () => {
    const responses = object(components.responses);
    for (const name of [
      "OpportunityCommandCreated",
      "OpportunityCommandOk",
      "OpportunityCandidateCollection",
      "OpportunityCandidateFound",
      "OpportunityHypothesisCollection",
      "OpportunityHypothesisFound",
      "OpportunitySupportCollection",
      "OpportunityAssessmentCollection"
    ]) {
      const serialized = JSON.stringify(responses[name]);
      expect(serialized).toContain("ETag");
      expect(serialized).toContain("no-store");
    }
    const serialized = JSON.stringify(
      opportunityPaths.map((path) => paths[path])
    );
    expect(serialized).not.toMatch(/automatic scoring|auto-select|auto-approve/iu);
  });
});
