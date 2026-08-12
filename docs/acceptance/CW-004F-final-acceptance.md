# CW-004F Final Integrated Stage Acceptance

Status: **CW-004F FINAL ACCEPTED — INDEPENDENT HUMAN STAGE REVIEW COMPLETE**

Date: 2026-08-12

Branch: `codex/cw-004f-final-consolidation`

Accepted technical base:

`31fb493b2bea291f4071f8b06ac414bd9c47aca8`

Base tag:

`cw-004f-d3b2c-human-reviewed-accepted-20260811`

## 1. Final stage decision

CW-004F is formally accepted as a complete integrated technical stage.

No new product behavior was implemented during Final Consolidation or
Independent Human Stage Acceptance.

The accepted implementation remains exactly the D3B2C technical tree.
This final document records the stage-level acceptance decision only.

## 2. Accepted milestone chain

The complete accepted chain is:

- CW-004F-A
- CW-004F-B
- CW-004F-C
- CW-004F-D1
- CW-004F-D2A
- CW-004F-D2B
- CW-004F-D3A
- CW-004F-D3B1
- CW-004F-D3B2A
- CW-004F-D3B2B
- CW-004F-D3B2C

Accepted tags resolve to:

- A: `88c4f05430137358a27391d1fed78000bc4e4679`
- B: `6c396da9d1936ae52364be599a4beb7a127b1849`
- C: `a9cc41aeaaebfde7b2cf2d01787289c63251f9e4`
- D1: `c272d7a2f796ff7eed2f84df1f9d60971d31771a`
- D2A: `0f70e708e6f26e553fa266aa6579394a91c82448`
- D2B: `41afc3eb8b30044000639da8edbb4e6cc8cdd902`
- D3A: `13d0affb17b404a51275d9225218722ac279fb40`
- D3B1: `3e91b2f972283f31cfb144edf432b35d92110736`
- D3B2A: `eece08fdb9d923b64f03c03d5d22874fd5d3274c`
- D3B2B: `8934aa73ff2768448cde5233689f56e6e18f8734`
- D3B2C: `31fb493b2bea291f4071f8b06ac414bd9c47aca8`

Independent audit proved every milestone commit is an ancestor of
the D3B2C accepted base and each adjacent accepted milestone remains
in the expected ancestry chain.

Historical note:

`docs/acceptance/CW-004F-C-acceptance.md` still contains its pre-final
`IMPLEMENTED — AWAITING HUMAN RE-REVIEW` wording.

That historical document is intentionally not rewritten. The
authoritative C-stage acceptance evidence is the immutable annotated tag:

`cw-004f-c-human-reviewed-accepted-20260806`

## 3. Final integrated architecture

The accepted normal execution chain is:

Order / Commerce source
-> Adapter Dispatch
-> D1 QUEUED Primary Ticket
-> D2A Execution Profile
-> D2B permanent execute-once Attempt
-> SUCCEEDED | FAILED | UNKNOWN

The accepted governed UNKNOWN recovery chain is:

UNKNOWN
-> D3A Reconciliation
-> D3B1 Retry Authorization
-> D3B2A Successor creation in HELD
-> D3B2B explicit Human Release to RELEASED
-> D3B2C Strict Profile and Request Equivalence
-> existing D2B execute-once
-> SUCCEEDED | FAILED | UNKNOWN
-> generation + 1 when ambiguity is governed again

There is no parallel retry execution API.

## 4. Permanent execution invariants

Final acceptance confirms:

- one Ticket permanently owns at most one Attempt;
- one Dispatch may own multiple generation Tickets;
- one Dispatch may therefore contain multiple Attempts, but each belongs
  to a different Ticket;
- UNKNOWN Attempts never become sendable again;
- predecessor Ticket and Attempt history is not rewritten by Successor
  execution;
- D3A Case history remains immutable;
- consumed D3B1 Authorization remains CONSUMED;
- a new Successor begins HELD;
- D3B2B Release is the explicit technical arming boundary;
- only RELEASED Successors are execution eligible;
- Successor execution requires exact frozen Profile equivalence;
- predecessor request hash/bytes must be reproducible;
- Successor business request semantics may differ only in the governed
  execution identity;
- IN_FLIGHT is committed before HTTPS send;
- once an external request may have left the process, inability to prove
  the remote result resolves conservatively to UNKNOWN;
- no UNKNOWN path performs automatic retry;
- recursive generation lineage is supported.

## 5. Human retry governance

UNKNOWN does not mean safe to retry.

A second external execution requires the governed chain:

Reconciliation FAILED
-> authoritative Partner `REMOTE_CONFIRMED_NOT_APPLIED` Evidence
-> Retry Authorization APPROVED
-> Authorization CONSUMED
-> Successor HELD
-> Human Release
-> Strict Equivalence
-> execute-once

No governance stage alone is sufficient to send another request.

## 6. Recursive recovery proof

Accepted D3B2C evidence and the Final Consolidation regression prove
that a generation-1 Successor can itself become UNKNOWN and re-enter
the governed recovery chain.

The resulting generation-2 state is:

- `generation = 2`;
- `rootTicketId = original Primary Ticket`;
- `predecessorTicketId = generation-1 Ticket`;
- `releaseState = RELEASED`;
- Attempt count = `0`.

Generation-2 is not automatically executed.

## 7. Security boundary

Final acceptance preserves:

- HTTPS POST only;
- port 443;
- TLS >= 1.2;
- certificate verification;
- all-address DNS validation;
- pinned remote address;
- secureConnect remoteAddress verification;
- original hostname / SNI;
- redirects disabled;
- transport retries disabled;
- no caller-controlled dynamic URL;
- no caller-controlled dynamic headers;
- no dynamic executable code;
- credential secrets are not persisted;
- secrets are excluded from Audit, Outbox and logs;
- request / response bodies are excluded from security events;
- no Worker;
- no Scheduler;
- no Poller;
- no Backoff engine;
- no automatic retry.

## 8. Migration freeze

Final stage migration count:

`40`

Final independent audit confirmed:

- 40 Migration directories;
- 40 `migration.sql` files;
- no duplicate migration timestamp prefix;
- no Migration41;
- no historical Migration modification.

Migration40:

`20260811000100_cw004fd3b2c_strict_successor_retry_execution`

SHA-256:

`58be29f2965598d8762de9e42d30815921ce4193885019a353250e889eb1842d`

The working-tree Migration40 hash exactly matched the D3B2C Accepted tag.

## 9. Final Consolidation evidence

The read-only Codex Final Consolidation audit produced:

`CW004F_FINAL_READ_ONLY_AUDIT=PASS`

with:

- Production changes: 0;
- Test changes: 0;
- Docs changes: 0;
- Migration changes: 0;
- Commit / Push / PR / Tag: none;
- targeted cross-stage regression: 108/108 PASS;
- Prisma validate: PASS;
- contracts/database/API lint: PASS;
- contracts/database/API typecheck: PASS;
- `git diff --check`: PASS.

The initial D2B database invocation was prevented from reaching the
test database by sandbox access to localhost:15432. After access to the
existing local PostgreSQL service was permitted, the same test suite
passed 8/8. This was an environment isolation event, not a product
assertion failure.

## 10. Independent Human Stage Acceptance

Independent Human Stage Acceptance was performed again from the same
immutable D3B2C accepted base.

It independently re-ran:

- D2B Database: 8/8 PASS;
- D3B2B Database: 8/8 PASS;
- D3B2C Database: 7/7 PASS;
- D3B2C HTTP: 6/6 PASS;
- Retry Equivalence: 3/3 PASS;
- RLS Manifest: 14/14 PASS.

Total:

`46/46 PASS`

It also confirmed:

- Prisma validate: PASS;
- `git diff --check`: PASS;
- HEAD unchanged;
- staging empty;
- changed files 0;
- worktree clean;
- Migration count 40;
- Migration40 unchanged;
- Accepted milestone ancestry intact;
- Public Internet / Partner API access: NO;
- Production/Test/Docs/Migration changes: 0.

Final independent gate:

`CW004F_HUMAN_STAGE_ACCEPTANCE_GATE=PASS`

## 11. Reused migration evidence

Because both Final Consolidation and Human Stage Acceptance were
strictly read-only and the source/Migration tree remained unchanged,
the following D3B2C Human-Reviewed Accepted evidence remains valid and
is reused rather than rerun:

- Fresh Replay: 40/40 PASS;
- Fresh Drift: No difference detected;
- Long Drift: No difference detected;
- Populated Migration39 -> 40: PASS.

## 12. Full CI

Full repository CI was not run because repository-wide orchestration
does not provide a task-level guarantee that every worker is bounded.

No CI configuration was modified.

All required targeted Vitest work was run with:

`--no-file-parallelism --maxWorkers=1`

## 13. Final authority

CW-004F is now frozen as a Human-Reviewed Accepted technical stage.

The accepted product implementation remains the D3B2C code at:

`31fb493b2bea291f4071f8b06ac414bd9c47aca8`

The commit created by this final stage must contain only this
stage-level acceptance document and must not modify Product, Test,
Prisma Schema or Migration content.

Any future product work must begin from a new post-CW-004F stage and
must not amend, force-push, rewrite or delete the accepted CW-004F
history or tags.
