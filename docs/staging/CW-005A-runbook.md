# CW-005A Staging E2E Runbook

Status: `CW-005A IMPLEMENTED — AWAITING HUMAN RE-REVIEW — PUBLIC HTTPS STAGING VALIDATION IN PROGRESS`

## Safety boundary

CW-005A is an API-first staging toolkit. Apart from the exact P6 Node 22 compatibility patch in the D2B HTTPS transport, it does not change OmniCommerce production commands, `CommerceExecutionAttempt`, DNS policy, credentials, request/response contracts, Prisma Schema, or Migration 1..40. P6 preserves the accepted transport security and exactly-once boundaries. CW-005A does not add a worker, scheduler, poller, backoff, or automatic retry.

The operator-driven topology is:

```text
CW-005A runner --HTTPS--> OmniCommerce API
                               |
                               | accepted D2B HTTPS POST
                               v
                 public TLS ingress (valid certificate)
                               |
                               v
                  staging-partner-mock (HTTP backend)
```

The backend HTTP hop is private to the Partner Mock deployment. OmniCommerce always calls the public `https://<profile.host>:443/v1/execute` endpoint and therefore exercises certificate verification, DNS all-address validation, pinning, SNI, `IN_FLIGHT`-before-send, the accepted request builder, and the accepted response parser.

Never set or introduce `ALLOW_HTTP`, `SKIP_TLS_VERIFY`, private-IP allowances, DNS bypasses, Profile-governance bypasses, or automatic retry flags.

## Deployment

1. Allocate a dedicated Staging PostgreSQL database. Keep its exact name in `CW005A_EXPECTED_DATABASE_NAME`. The bootstrap URL and read-only assertion URL must identify that exact database.
2. Deploy the existing OmniCommerce API and dependencies with the normal runtime role and all 40 accepted Migrations.
3. Copy `infra/staging/env.example` into the deployment secret/config platform. Do not commit the populated file.
4. Put `CW005A_PARTNER_EXECUTION_BEARER`, `CW005A_PARTNER_ADMIN_BEARER`, database credentials, JWT, Redis, and object-store credentials in the Staging Secret Manager. The two Partner credentials must differ.
5. Use the reviewed durable GREEN deployment path below on a public host with public DNS and ports 80/443 reachable for ACME and HTTPS. `infra/staging/partner-mock-compose.yml` is the frozen historical BLUE definition: rebuilding it from current durable source fails because it does not supply a state path/volume. It is not a fresh-deployment recipe.
6. Confirm the public hostname resolves only to addresses accepted by D2B DNS policy and presents a publicly trusted certificate.
7. Prefer a Partner Mock host separate from the API host. If both share one public IP, verify hairpin NAT before running E2E; do not weaken DNS policy to make hairpin work.
8. Apply `infra/staging/api-compose.override.yml` (or its deployment-platform equivalent) to expose only the credential alias mapping and secret environment value to the API process.

The Caddy proxy uses a 40-second response-header/read timeout. It exceeds the maximum accepted D2B Profile `requestTimeoutMs` of 30 seconds. If another ingress is used, its upstream response timeout must be greater than the Profile timeout plus a safety margin. An early 502/503/504 turns an intended ambiguity into explicit `FAILED`, invalidating Scenario 3/5.

### Canonical durable Partner state and Blue/Green boundary

The pre-durable BLUE process keeps assignments and receipts in memory. Its receipt ledger was reconstructed as empty, but its complete current assignment map could not be proven from retained logs. The Human-approved S1 decision is therefore an explicit canonicalization, not a lossless migration:

```text
canonical assignments = {}
canonical receipts = []
unknown legacy assignments discarded = yes
historical Generation-1 SUCCESS evidence preserved = yes
historical assignment imported into live state = no
```

Do not delete or rewrite the historical Generation-1 evidence. It proves an assignment at a historical instant, not the final assignment map of the running BLUE process.

The durable service requires `CW005A_PARTNER_STATE_PATH`. A missing state file fails startup unless both `CW005A_PARTNER_BOOTSTRAP_PATH` and its exact `CW005A_PARTNER_BOOTSTRAP_SHA256` are explicitly supplied. The only accepted initial bootstrap is [partner-canonical-bootstrap.json](../../infra/staging/partner-canonical-bootstrap.json): schema version 1, receipt `nextSequence=1`, and empty assignments/receipts. Bootstrap is create-only and cannot overwrite an initialized state. Normal restart must omit the bootstrap variables and load the existing volume state.

Future deployment must use the separate `partner-mock-green` service in `partner-mock-green-compose.yml`. GREEN has:

- its own named volume `omnicommerce-cw005a-partner-green-state`, mounted at `/var/lib/cw005a-partner/state` and writable only by the container's `node` user;
- a host-loopback-only validation port `127.0.0.1:4301`, not public ports 80/443;
- an explicit immutable `CW005A_PARTNER_GREEN_IMAGE` identity and no Compose build stanza;
- access to the existing private Compose network under the distinct `partner-mock-green` alias.

GREEN requires that BLUE network to exist already, an explicitly identified prebuilt image, and an existing initialized state volume or the reviewed one-time bootstrap override. Run Compose with the base GREEN file first and its bootstrap override second, both under `infra/staging/`, so the relative canonical-bootstrap mount resolves correctly. Keep Caddy cutover as a separate operation against the BLUE project. These files cover the existing BLUE/GREEN topology; a fresh host with no BLUE network/ingress still needs a separately reviewed infrastructure initialization plan.

Both Dockerfiles install from `pnpm-lock.yaml` with `--frozen-lockfile`. The API image builds the five runtime workspace packages before compiling the API, then runs `scripts/runtime/prepare-api-runtime-workspaces.mjs` only inside the runtime image. That helper validates every expected package/export/dist target before rewriting package root exports to `./dist/index.js`; repository package exports stay source-based. Local source builds are not an image-build or immutable-image acceptance proof. The Node base tags are versioned but not digest-pinned; execution image approval remains a separate deployment input.

The one-time `partner-mock-green-bootstrap.override.yml` adds only the read-only, hash-pinned canonical bootstrap. It must not be used for a normal restart. BLUE remains the active public upstream while GREEN health, authenticated scenario/receipt introspection, and persistence across restart are independently verified. This S1 implementation does not build an image, start GREEN, reload Caddy, or change live state.

`Caddyfile.green` and `partner-mock-caddy-green-cutover.override.yml` prepare a later, separately authorized config-only cutover from BLUE to GREEN. They are not applied by S1. The topology is single-active: never mirror, fan out, or dual-write a Partner request. Before any mutation reaches GREEN, rollback is routing traffic back to the still-running BLUE instance. Once GREEN has accepted a new assignment or receipt, BLUE no longer has equivalent state, so routing back to BLUE is not a state-safe rollback and requires a new human-governed recovery decision. Do not destroy BLUE until that later boundary is explicitly accepted.

## Credential binding

The Profile persists only `credentialRef`, normally `cw005a.partner`.

```text
credentialRef: cw005a.partner
COMMERCE_EXECUTION_CREDENTIAL_BINDINGS_JSON:
  {"cw005a.partner":"CW005A_PARTNER_EXECUTION_BEARER"}
CW005A_PARTNER_EXECUTION_BEARER:
  <secret supplied by Secret Manager>
```

Do not put the bearer in the Profile, database, fixtures, command line, logs, docs, or Acceptance evidence.

## Bootstrap and prerequisite

Load the Staging environment without printing it, then run:

```sh
pnpm staging:cw005a:bootstrap
pnpm staging:cw005a:reference
pnpm staging:cw005a:seed
```

`bootstrap-identity.ts` directly creates or replays only:

- `Organization`
- `UserAccount`
- `OrganizationMember`
- `Role`
- exact `RolePermission` bindings
- `MemberRole`

Before any write it requires `CW005A_ENVIRONMENT=staging`, compares the database name parsed from `CW005A_BOOTSTRAP_DATABASE_URL` with `CW005A_EXPECTED_DATABASE_NAME`, and verifies `current_database()` after connection. It fails closed on mismatch or duplicate organization markers.

`bootstrap-reference-data.ts` is the explicit global reference-data gate between Identity Bootstrap and Seed. It validates the complete configured Country identity (`alpha2`, `alpha3`, `numericCode`, `name`, `ACTIVE`) and either creates it once or reports `EXISTING_EXACT`. Any conflicting natural key, metadata mismatch, or INACTIVE row fails closed; it never updates, repairs, activates, deletes, merges, or retries reference data. Existing optional Country metadata is left untouched.

`seed-commerce-source.ts` uses the accepted database command layer only for the pre-API `ExperimentLearning=ACCEPTED` prerequisite. It still requires the exact global `Country` selected by `CW005A_COUNTRY_ALPHA2` and remains fail-closed when that row is absent. It does not silently provision reference data, use raw SQL, or perform direct Prisma writes for governed business states.

Copy the safe IDs from bootstrap/seed output into `CW005A_ORGANIZATION_ID`, `CW005A_MEMBER_ID`, and `CW005A_LEARNING_ID`. Passwords, hashes, JWTs, and Partner credentials are never emitted.

## EV1 Reference and Seed transaction evidence

Real Reference Bootstrap validation completed successfully: FIRST returned `CREATED`, REPLAY returned `EXISTING_EXACT`, and the stable result was exactly one `ACTIVE` `CN` / `CHN` / `156` / `China` row with optional Country metadata still `NULL`.

The first real Seed attempt then exposed the remote interactive-transaction default-budget limitation at its first governed `createMarket()` command. Independent read-only rollback proof was exact: `market=0`, `idempotency=0`, `audit=0`, `revision=0`, and `outbox=0`; no partial governed business write survived.

The staging Seed CLI now constructs its own Prisma client with fixed bounded defaults `maxWait=5000` and `timeout=20000`. It does not set a global isolation level, alter accepted Production command/kernel transaction code, add an environment timeout override, or introduce retry/automatic replay. Do not manually rerun the real Seed until P4 has completed Human Review.

## Node 22 pinned HTTPS transport preflight

Node 22 may invoke a custom lookup with `options.all=true` when automatic address-family selection is enabled. The P6 transport contract therefore requires all four controls together:

- `agent:false`, so each execution owns a new TLS connection and body transmission always observes that connection's `secureConnect`
- request-local `autoSelectFamily:false`
- `family` equal to the validated pinned address family
- an `all=true` lookup callback containing exactly one pinned `{ address, family }` entry; scalar lookup returns that same pinned address and family

These controls do not relax certificate verification, DNS all-address validation, remote-address pinning, original hostname/SNI, HTTPS/443, or `IN_FLIGHT`-before-send. They do not enable a fallback DNS address, Happy Eyeballs fallback, connection pooling, retry, HTTP, proxying, private-IP bypass, or process-wide DNS mutation.

After P6 Human Review and deployment, a harmless transport probe must complete with a trustworthy response (an expected non-success status such as `404` is acceptable when `complete=true`) before any new business execution is authorized. Never directly rerun an existing `UNKNOWN` Attempt. Recovery from the permanent original and generation-1 `UNKNOWN` histories must continue through the governed D3A/D3B1/D3B2A/D3B2B flow to a new generation-2 `RELEASED` Successor; only that new Ticket may later enter `execute-once` after its own approval gates.

## Run E2E

Public access is opt-in. Without `CW005A_EXTERNAL_E2E=1`, the runner exits safely with `NOT_RUN_CONFIG_REQUIRED` and performs no network call.

Run one scenario or all scenarios:

```sh
pnpm staging:cw005a:e2e -- --scenario success
pnpm staging:cw005a:e2e -- --scenario failed
pnpm staging:cw005a:e2e -- --scenario unknown
pnpm staging:cw005a:e2e -- --scenario retry-success \
  --confirm-reconciliation-failed \
  --confirm-retry-approval \
  --confirm-release
pnpm staging:cw005a:e2e -- --scenario generation2 \
  --confirm-reconciliation-failed \
  --confirm-retry-approval \
  --confirm-release
```

`--scenario all` still requires all three confirmation flags. The flags are an operator declaration, not a product retry policy. Missing flags stop before the corresponding Resolution, Approval, or Release command.

The runner accepts only explicit HTTPS API and Partner origins. The Partner control origin hostname must exactly equal `CW005A_EXPECTED_PARTNER_HOST`. It never accepts a dynamic arbitrary upstream URL.

## Diagnostics and evidence

The [owner evidence boundary](CW-005A-owner-evidence.md) records why the historical I3 collector scripts are local evidence rather than supported source tooling. Never include `out/` or the I3 intake archive/checksum handoff in a source commit or Docker context.

### Safe source checks before human acceptance

Run the protected-file gate first, without loading `.env`:

```sh
corepack pnpm staging:cw005a:verify
corepack pnpm --filter @omnicommerce/staging-toolkit lint
corepack pnpm --filter @omnicommerce/staging-toolkit typecheck
corepack pnpm --filter @omnicommerce/staging-toolkit test
corepack pnpm --filter @omnicommerce/staging-partner-mock lint
corepack pnpm --filter @omnicommerce/staging-partner-mock typecheck
corepack pnpm --filter @omnicommerce/staging-partner-mock test
corepack pnpm --filter @omnicommerce/api exec vitest run src/commerce-execution-runtime src/commerce-execution-reconciliation src/commerce-execution-retry-authorization src/commerce-execution-ticket-lineage --no-file-parallelism --maxWorkers=1
corepack pnpm --filter @omnicommerce/api typecheck
corepack pnpm --filter @omnicommerce/staging-partner-mock build
corepack pnpm secrets:scan
```

Run these sequentially and stop at the first failure. The tests use local fixtures; they do not authorize bootstrap, seed, database integration tests, public E2E or deployment. Preserve the first failure output and rerun after addressing its cause. This is a working-tree source check: inspect `git diff` and `git diff --cached` separately before any later approved staging/commit operation. Passing tests does not approve a commit or attest an index version that differs from the tested files.

Safe runner output contains only `runId`, current scenario, resource IDs, terminal statuses/result codes, correlation IDs in errors, receipt counts, versions, and safe assertion counts. Partner receipts contain:

- `executionKey`
- `idempotencyKey`
- `receivedAt`
- scenario
- request SHA-256
- request byte count
- response intent
- sequence/count

Receipts and logs never contain Authorization, bearer values, headers, full request/response bodies, credentials, customer data, D3 evidence summary text, or TLS material.

The runner's Prisma assertion connection is read-only by contract and verifies Ticket/Attempt cardinality, current EntityRevision, and existence of safe Audit/Outbox evidence. It never mutates a business resource.

## Replay and reset

Every command key derives deterministically from `runId` and purpose. Replaying the same `runId` uses the same command key, body, and original precondition. A state that has advanced beyond the requested scenario fails clearly; the runner does not silently create a second ambiguous history.

Do not delete Attempt, Case, Evidence, Authorization, Lineage, Revision, Audit, or Outbox rows. Prefer a new `runId`. To reset everything, rebuild only the dedicated CW005A Staging database after verifying environment identity and taking an explicit destructive operator action outside this toolkit.

## Backup, restore, and rollback minimum

Before pilot UAT, enable database backups/PITR, test one restore, document migration rollback/deployment rollback, retain audit evidence, monitor certificate expiry and Partner reachability, and alert on `UNKNOWN`, failed execution, stale lease, and Outbox/Job dead-letter states. CW-005A documents these requirements but does not build a full backup or observability platform.

Application rollback removes the staging-only runner/Partner Mock deployment. It does not roll back any accepted Migration. Immutable E2E histories remain available for audit.
