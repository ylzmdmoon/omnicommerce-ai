# CW-004E-A.2 AI Governance Kernel Integration

Status: ACCEPTED
Base: CW-004E-A.1 Database Foundation
Implementation Milestone: CW-004E-A.2

## 1. Purpose

Integrate the AI Governance persistence objects established by CW-004E-A.1 into
the OmniCommerce Platform Kernel. AI objects become governed enterprise objects
with a shared transaction boundary, audit trail, entity revision history,
transactional outbox events and idempotent command execution.

This contract authorizes Kernel integration only. It does not authorize model
execution, an API surface, a Worker workflow or any external AI provider.

## 2. Scope and ownership

### ALLOWED

- `packages/database/src/`;
- `packages/database/test/`;
- existing Platform Kernel shared code required by the database package.

The implementation must reuse the existing Tenant transaction, AuditEvent,
EntityRevision, OutboxEvent and IdempotencyRecord capabilities. It must not
create parallel Kernel abstractions for AI Governance.

### FORBIDDEN

- `apps/api` and any HTTP Controller or DTO;
- `apps/worker` and background execution handlers;
- OpenAPI changes;
- OpenAI, Gemini, Claude or any other AI SDK;
- Prompt execution, Agent framework or AI workflow engine;
- Opportunity, Experiment or Commerce objects;
- Marketplace, Listing or external platform integration.

## 3. Command architecture

Every authorized write follows one transaction pipeline:

```text
Command
  ↓
Tenant Context
  ↓
Database Transaction
  ↓
Domain Mutation
  ↓
Audit Event
  ↓
Entity Revision
  ↓
Outbox Event
  ↓
Idempotency Record
```

The active Organization comes only from authenticated Tenant Context. Client
payloads cannot select or override `organization_id`. Domain mutation, Audit,
Revision, Outbox and completed Idempotency result commit or roll back together.

## 4. Authorized commands

### 4.1 Create AI Task

Creates one `AITaskDefinition` and atomically records:

- `AuditEvent` with action `AI_TASK_CREATED`;
- initial `EntityRevision` for the task aggregate;
- Outbox event `ai.task.created.v1`;
- completed `IdempotencyRecord` with the stable command result.

### 4.2 Create Prompt Version

Creates one immutable `AIPromptVersion` and atomically records:

- `AuditEvent` with action `AI_PROMPT_VERSION_CREATED`;
- creation `EntityRevision` for the immutable version row;
- Outbox event `ai.prompt.version.created.v1`;
- completed `IdempotencyRecord` with the stable command result.

`AIPromptVersion` remains an immutable version row. Its creation Revision proves
the transaction that introduced it; it does not authorize in-place Prompt
editing or a second mutable revision system.

### 4.3 Transition AI Candidate

Transitions an existing `AIOutputCandidate` only through the CW-004E-A.1 state
machine, including:

```text
REVIEW_REQUIRED
  ↓
ACCEPTED
```

The same command boundary handles a permitted transition to `REJECTED`. Each
successful transition atomically records:

- updated `AIOutputCandidate` and incremented aggregate version;
- `AuditEvent` with `AI_CANDIDATE_ACCEPTED` or `AI_CANDIDATE_REJECTED`;
- new `EntityRevision` for the Candidate aggregate;
- `ai.candidate.accepted.v1` or `ai.candidate.rejected.v1` Outbox event;
- completed `IdempotencyRecord` with the stable command result.

Where the existing database package introduces a Kernel-managed Candidate
creation path, it must use `AI_CANDIDATE_CREATED` and
`ai.candidate.created.v1`. This event contract does not authorize AI execution
or automatic Candidate generation.

## 5. Idempotency contract

All write commands require an `Idempotency-Key` and bind the key to a canonical
request payload hash within the active Organization and command scope.

- Same key and same payload returns the original response without repeating the
  mutation, Audit, Revision or Outbox event.
- Same key and different payload fails with `409 IDEMPOTENCY_KEY_REUSED`.
- A failed transaction cannot leave a completed IdempotencyRecord.
- Retry behavior must use the existing Platform Kernel implementation and
  retention rules.

## 6. Audit contract

Reuse the existing `AuditEvent`. Supported actions are:

```text
AI_TASK_CREATED
AI_PROMPT_VERSION_CREATED
AI_CANDIDATE_CREATED
AI_CANDIDATE_ACCEPTED
AI_CANDIDATE_REJECTED
```

Audit records contain only entity type, entity ID, action and bounded metadata.
They must not contain Prompt content, Context content, AI output content,
Candidate payload, Secret or provider response content.

## 7. Entity Revision contract

Ongoing aggregate revision tracking is required for:

- `AITaskDefinition`;
- `AIOutputCandidate`.

Prompt Version creation records one creation EntityRevision as required by the
atomic command contract. `AIPromptVersion` itself remains immutable.

Do not add aggregate revision tracking for:

- `AIModelRegistry`;
- `AIRun`;
- `AIUsageRecord`.

Every EntityRevision uses the active Tenant, stable entity type and entity ID,
and the same aggregate version used by optimistic concurrency and the event.

## 8. Outbox event contract

Required event types:

```text
ai.task.created.v1
ai.prompt.version.created.v1
ai.candidate.created.v1
ai.candidate.accepted.v1
ai.candidate.rejected.v1
```

Event data is restricted to:

```text
id
aggregateVersion
status
domain
```

The CloudEvents-compatible envelope and existing correlation, causation,
Tenant and classification fields remain mandatory. Event data must not include
Prompt body, Context, Candidate content, AI output, Secret or provider response.

## 9. Transaction failure and rollback

Database integration tests must inject a failure at each relevant boundary. If
Domain mutation, Audit, Entity Revision, Outbox or Idempotency completion fails,
the transaction must leave none of the command effects committed.

Tests must compare pre-command and post-failure counts and verify the target
aggregate remains unchanged. Assertions cannot rely only on a thrown error.

## 10. Concurrency

Candidate acceptance requires the expected aggregate version and the existing
optimistic concurrency contract. For two concurrent accept commands against the
same `REVIEW_REQUIRED` Candidate and version:

- exactly one succeeds with the result semantics later mapped to HTTP `200`;
- the other fails with `409 CONCURRENCY_CONFLICT`;
- only one accepted Revision, AuditEvent and OutboxEvent exists;
- retrying the winning Idempotency-Key returns the original result.

These status codes define Kernel result semantics for future adapters. A.2 does
not implement an HTTP endpoint.

## 11. Migration discipline

Default: no Migration.

The CW-004E-A.1 Schema is sufficient for this package. A new forward-only
Migration is permitted only if an unavoidable schema defect is demonstrated and
approved before implementation. Previous migrations must never be modified.

## 12. Required database integration tests

Tests under `packages/database/test/` must cover:

1. command transaction boundary and Tenant Context injection;
2. Audit, EntityRevision and Outbox atomicity for each command;
3. same-key/same-payload idempotent replay;
4. same-key/different-payload `IDEMPOTENCY_KEY_REUSED`;
5. rollback after injected failure with no partial Kernel records;
6. concurrent Candidate acceptance with one winner;
7. Tenant A cannot read, reference or mutate Tenant B AI objects;
8. Audit and Outbox payloads contain no Prompt, Context or Candidate content.

No test may invoke a network, AI provider, API application or Worker.

## 13. Acceptance criteria

### Kernel

- PASS command transaction boundary;
- PASS Tenant Context.

### Governance

- PASS Audit;
- PASS Entity Revision;
- PASS Outbox.

### Reliability

- PASS idempotency replay;
- PASS idempotency conflict;
- PASS concurrency handling;
- PASS transaction rollback.

### Security

- PASS Tenant isolation;
- PASS sensitive-content exclusion from Audit and events.

### Tests

- PASS database integration tests;
- PASS existing Kernel and RLS regression suites.

## 14. Completion boundary

A.2 is complete only when the database package implements and verifies the
authorized commands without modifying API, Worker, OpenAPI, Prisma Schema,
Migration, configuration or any CW-004E-B through CW-004F domain.

## 15. Related documents

- [CW-004E-A AI Governance contract](CW-004E-A-ai-governance-task.md)
- [CW-004E Master contract](CW-004E-master-implementation-boundary.md)
- [CW-004A Kernel contract](CW-004A-kernel-events-task.md)
- [AI Governance model](../product-intelligence/14-ai-governance-model.md)
- [Domain events and consistency](../product-intelligence/10-domain-events-and-consistency.md)

## Acceptance

- Status: ACCEPTED
- Accepted date: 2026-08-01
- Accepted implementation commit: `bcc5ad38fd6c9d19572e970d5499a3579c9559cb`
- Command, Audit, EntityRevision, Outbox and Idempotency integration completed atomically.
- A.2.2 Audit and Revision requirements were completed inside A.2.1.
- A.2.3 Outbox requirements were completed inside A.2.1.
- A.2.4 integration-test requirements were completed inside A.2.1.
- No additional A.2 implementation subphase is required.
