# ADR 0011 — BFF-Owned Multi-User Auth with a Trusted SSO Proxy to Hans

**Status:** accepted for v3.0 (owner decision 2026-12-17; design-first)
**Deciders:** owner, orchestrator
**Tracks:** #94 (accounts/roles), #98 (this decision), #99 (Hans SSO-proxy path)

## Context

OpenChat is single-user today (ADR 0002): one BFF session login, one Hans
service-user credential held server-side. v3.0 adds accounts, roles and
per-user isolation (#94). Hans already isolates sandbox commands per user
(Landlock + dedicated UIDs) and can accept an SSO header from a trusted proxy
(#99). An external identity provider was evaluated and rejected by the owner
(Pocket ID is off the table), as was an `code-auth`-style sidecar. The public
exposure rule is unchanged: only the OpenChat origin is public, authentication
stays inside the BFF.

## Options

1. **External IdP** (e.g. Pocket ID) in front of OpenChat and Hans.
   Rejected by the owner: another public auth component and service to run.
2. **Per-user Hans Basic credentials** held by the BFF.
   Rejected: the BFF would store every user's Hans password and rotate them;
   no per-user header/SSO path, and Basic stays enabled.
3. **BFF-owned auth + trusted SSO proxy header to Hans** (chosen).
   The BFF authenticates the OpenChat user and asserts that identity to Hans
   over a private network.

## Decision

1. The **BFF is the authentication authority** for OpenChat users: accounts,
   roles (`super-admin`, `user`), invites, password login (bcrypt), a `0600`
   JSON store, `sessionEpoch` invalidation and login throttling (#94).
2. The BFF acts as a **trusted proxy** on the internal `hans-auth` network
   (members: BFF and Hans only) from a **stable IP**. On every request,
   including SSE streams, it asserts the authenticated OpenChat username in
   `X-OpenChat-User` (#99). In SSO mode there is **no static Hans service-user
   credential and no service-user fallback**; Hans users are owner-seeded.
3. Hans runs with **`allowBasicAuth=false`** behind that trusted header. The
   ingress **strips** `X-OpenChat-User` (and any Hans auth header) from client
   requests; it is never accepted from the public edge.
4. **Hans users are seeded by the owner** from the runbook, not created by the
   agent at runtime. An existing single-user deployment boots as one
   `super-admin`.
5. **No external IdP, no `code-auth` sidecar, no public auth component.** SSO
   via a future IdP can be added behind the BFF later without changing Hans.

## Consequences

- The trust boundary is the private network plus the stripped header. Any
  process that can reach `hans-auth` could impersonate a user; keep the
  network internal-only and never publish it.
- Per-user ownership must be enforced in every BFF store (sessions, chat
  files, artifacts, memory, push subscriptions, shares), not only in the UI.
- No Hans credential is held in SSO mode; deploying a new OpenChat user
  requires an owner-run Hans user seed until a provisioning path exists.
- Hans Basic auth is disabled in SSO mode, so the runbook must verify the
  header path (including SSE) before cutover and keep a rollback to the
  previous release.
- Invariants, threat-model detail and Option C (BFF-signed assertion / new
  Hans auth mode) remain deferred; this ADR records the chosen boundary, not
  the full security proof.
