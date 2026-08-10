import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const document = z.record(z.string(), z.unknown()).parse(load(readFileSync(fileURLToPath(new URL("../../../../docs/specs/openapi-v1.yaml", import.meta.url)), "utf8")));
const object = (value: unknown): Record<string, unknown> => z.record(z.string(), z.unknown()).parse(value);
const paths = object(document.paths); const components = object(document.components); const schemas = object(components.schemas); const responses = object(components.responses);
const consumePath = "/api/v1/commerce-execution-retry-authorizations/{authorizationId}/consume";
const lineagePath = "/api/v1/commerce-execution-tickets/{ticketId}/lineage";
const releasePath = "/api/v1/commerce-execution-tickets/{ticketId}/release";

describe("CW-004F-D3B2A OpenAPI", () => {
  it("publishes one idempotent consume command and one versioned Lineage read", () => {
    const consume = object(object(paths[consumePath]).post); const lineage = object(object(paths[lineagePath]).get);
    expect(consume.operationId).toBe("consumeCommerceExecutionRetryAuthorization"); expect(lineage.operationId).toBe("getCommerceExecutionTicketLineageForTicket");
    const consumeText = JSON.stringify(consume); expect(consumeText).toContain("#/components/parameters/IdempotencyKey"); expect(consumeText).toContain("#/components/parameters/IfMatch"); expect(consumeText).toContain("#/components/requestBodies/RetryAuthorizationConsumption");
  });

  it("publishes the dedicated idempotent governed release command", () => {
    const release = object(object(paths[releasePath]).post);
    expect(release.operationId).toBe("releaseCommerceExecutionSuccessorTicket");
    const text = JSON.stringify(release);
    expect(text).toContain("#/components/parameters/IdempotencyKey");
    expect(text).toContain("#/components/parameters/IfMatch");
    expect(text).toContain("#/components/requestBodies/ExecutionSuccessorRelease");
    expect(text).toContain("no Attempt");
    expect(text).toContain("no network");
  });

  it("documents CONSUMED, PRIMARY/SUCCESSOR, RELEASED/HELD, no-store and strong ETags", () => {
    const authorization = JSON.stringify(schemas.CommerceExecutionRetryAuthorizationResource); expect(authorization).toContain("CONSUMED"); expect(authorization).toContain("successorTicketId");
    const lineage = JSON.stringify(schemas.CommerceExecutionTicketLineageResource); for (const value of ["PRIMARY", "SUCCESSOR", "RELEASED", "HELD", "rootTicketId", "predecessorTicketId", "generation", "releasedAt", "releasedByMemberId", "releaseReason"]) expect(lineage).toContain(value);
    for (const name of ["RetryAuthorizationFound", "ExecutionTicketLineageFound", "ExecutionSuccessorReleased"]) { const response = JSON.stringify(responses[name]); expect(response).toContain("ETag"); expect(response).toContain("no-store"); }
  });

  it("does not expose Attempt, Transport, Credential or sensitive governance details through Lineage", () => {
    const lineage = JSON.stringify(schemas.CommerceExecutionTicketLineageResource).toLowerCase();
    for (const forbidden of ["leaseowner", "leasetoken", "leaseuntil", "resolvedaddress", "credentialref", "requestbody", "responsebody", "consumptionreason", "reviewreason", "submissionreason", "externalreference", "summary", "secret"]) expect(lineage).not.toContain(forbidden);
    const release = JSON.stringify(schemas.CommerceExecutionSuccessorReleaseResource).toLowerCase();
    for (const forbidden of ["releasereason", "releasedbymemberid", "leaseowner", "credentialref", "requestbody", "responsebody", "secret"]) expect(release).not.toContain(forbidden);
    const surface = JSON.stringify([paths[consumePath], paths[lineagePath], paths[releasePath]]).toLowerCase(); expect(surface).toContain("no attempt"); expect(surface).toContain("no retry"); expect(surface).toContain("no network");
  });
});
