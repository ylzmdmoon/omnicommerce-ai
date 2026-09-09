# CW-005A Deterministic Staging Scenarios

All data is synthetic and keyed by `cw005a.<runId>.*`. Business states from Intent through Successor Lineage are created through the existing HTTP API, except the explicitly documented accepted-learning prerequisite.

## Common source

The runner logs in through `POST /api/v1/auth/login`, then creates and governs Intent, Adapter Request, Catalog, Offer, Price, Capacity, Party, Order, Dispatch, Primary Ticket, and one ACTIVE Execution Profile. The Profile points to the public HTTPS Mock, uses `commerce.dispatch.manifest.v1`, `generic.reference.v1`, port 443, `BEARER_TOKEN`, and an opaque `credentialRef`.

## Scenario 1 — SUCCEEDED

1. Bind Primary Ticket ID to `SUCCESS` over the admin control API.
2. Call the accepted `execute-once` with Ticket ETag `"v1"`.
3. Replay with the same Idempotency-Key/body/original `If-Match`.

Assertions: Ticket/Attempt `SUCCEEDED`; `REMOTE_SUCCESS`; deterministic safe `externalReference`; `networkStartedAt` and request metadata present; one Attempt; one Partner receipt after replay.

## Scenario 2 — explicit FAILED

Run two independent Primary Tickets:

- `CLIENT_ERROR` → HTTP 400 → `FAILED / REMOTE_4XX`
- `SERVER_ERROR` → HTTP 503 → `FAILED / REMOTE_5XX`

A different-key terminal replay remains on the permanent Attempt and adds no receipt. Each Ticket has one Attempt and one receipt.

## Scenario 3 — UNKNOWN

The Mock receives and hashes the complete request, records its receipt, and then waits longer than the Profile timeout without sending an HTTP status. D2B produces `UNKNOWN / TRANSPORT_TIMEOUT` after the request crossed `IN_FLIGHT`.

Assertions: Ticket/Attempt `UNKNOWN`; non-null `networkStartedAt`, `requestBodyHash`, and `requestBytes`; one Attempt/receipt; different-key replay adds neither.

## Scenario 4 — governed retry succeeds

Starting from Scenario 3:

1. Open D3A Case; append `FAILED` Partner Evidence.
2. Require `--confirm-reconciliation-failed`; resolve `FAILED`.
3. Open D3B1 Authorization; append authoritative Partner Support `REMOTE_CONFIRMED_NOT_APPLIED` Evidence; submit.
4. Require `--confirm-retry-approval`; approve.
5. Consume; verify Successor `QUEUED`, Lineage `HELD v1`.
6. Require `--confirm-release`; release to `RELEASED v2`.
7. Bind Successor Ticket ID to `SUCCESS`; call the same accepted `execute-once` endpoint.

Assertions: Primary Ticket remains `RECONCILED_FAILED`; Primary Attempt remains `UNKNOWN`; D3A Case `RESOLVED_FAILED`; Authorization `CONSUMED`; Generation 1 Ticket/Attempt `SUCCEEDED`; Primary receipt=1; Successor receipt=1; Successor receipt `executionKey` equals Successor Ticket ID.

## Scenario 5 — recursive Generation 2, not executed

Create another Primary `UNKNOWN`, govern/release Generation 1, then execute Generation 1 against `AMBIGUOUS_TIMEOUT`. Repeat D3A, D3B1, consume, and explicit release.

Assertions for Generation 2: Ticket `QUEUED`; Lineage `SUCCESSOR / RELEASED v2`; `generation=2`; `rootTicketId` is the original Primary; `predecessorTicketId` is Generation 1; Attempt count=0; receipt count=0. The runner stops here and never automatically executes Generation 2.

## Evidence policy

Assertions use API representations plus a separate read-only Prisma layer. Exact mutable event totals are not hard-coded. The tool verifies current business Revisions, one-Attempt cardinality, and safe Audit/Outbox existence without printing Evidence summary, request/response bodies, endpoint details, IPs, leases, or secrets.
