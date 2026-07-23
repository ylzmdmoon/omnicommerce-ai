# ADR-013 — Authentication and Session Security

**Status:** Accepted

**Date:** 2026-07-23

**Scope:** CW-003

## Context

CW-002 established multi-organization users, membership-scoped RBAC and a
Refresh Token session foundation, but intentionally provided no login or token
issuance. CW-003 needs an enterprise authentication baseline without expanding
into OAuth, SSO, MFA or product-domain behavior.

One User may belong to multiple Organizations. Authentication therefore cannot
infer a tenant from email alone, and every issued session must remain bound to
the selected Membership.

## Decision

- Login requires email, password and an explicit `organizationId`.
- Passwords use Argon2id with 64 MiB memory, three iterations, parallelism one
  and a 32-byte output. Only `password_hash` is persisted.
- Access Tokens are HS256 JWTs with issuer, audience, subject, session,
  organization and membership claims. Configuration limits lifetime to at most
  15 minutes.
- Refresh Tokens are opaque `session-id + 256-bit secret` values. PostgreSQL
  stores only a SHA-256 Hash and session metadata.
- Every successful refresh creates a successor and atomically revokes its
  predecessor. Reuse of a revoked predecessor revokes the whole Token Family.
- Refresh sessions have explicit expiry, revocation and Membership-scoped
  composite foreign keys.
- Refresh Cookies are HttpOnly, Host-only, limited to `/api/v1/auth`, have a
  configurable Secure flag, and support Strict or Lax SameSite.
- NestJS routes are authenticated by default. Explicit public metadata is
  required for health, system information, login, refresh and logout.
- The authentication Guard revalidates the live session, User, Organization and
  Membership, injects `TenantContext`, and resolves live Permission Keys.
- Permission authorization uses a decorator and Guard over stable
  `resource:action` keys.
- Login failures are limited in Redis using a SHA-256 fingerprint of
  Organization, normalized email and source IP. Redis stores no plaintext
  identity or password.
- Login success/failure, refresh success/failure and logout create
  organization-scoped `AuditEvent` rows. Passwords and tokens are never audit
  payloads or log fields.

## Consequences

- Refresh rotation invalidates the previous session and its access token.
- Disabling a User, Organization, Membership or session takes effect on the
  next guarded request rather than waiting for JWT expiry.
- Unknown Organizations and unparseable sessions cannot create an AuditEvent,
  because inventing an Organization to satisfy the foreign key would violate
  the tenant boundary.
- Redis is an availability dependency for login protection but remains outside
  the business system of record.
- The local HTTP example disables Secure Cookie delivery; production must use
  HTTPS and enable it.
- The current deployment supports same-site Strict/Lax cookies only. A
  cross-site Web/API topology requires a separate CSRF decision before
  SameSite=None can be introduced.

## Forward fix / rollback

Applied migrations are append-only. Session schema defects must be corrected by
a new forward migration. Compromised signing secrets require secret rotation
and revocation of existing sessions. The Redis login-failure counters expire
automatically and contain only hashed fingerprints.
