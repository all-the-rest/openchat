# ADR 0011 — BFF-Owned Multi-User Auth with a Trusted SSO Proxy to Hans

**Status:** accepted for v3.0 (owner decision 2026-12-17; design-first; amended
2026-12-18: Authentik gate selected as the primary browser-login path; amended
2026-12-19: both session and header modes remain for rollback/local use, but
production selects the Authentik header mode at auth.all-the.rest; OpenChat
owns accounts and maps the stable hashed `X-Authentik-Uid` to them; amended
2026-12-19: header mode implemented in code, pending the production cutover
verification recorded in `docs/implementation/20-remote-deploy.md`; amended
2026-12-21: optional group-gated JIT account creation in header mode, #204)
**Deciders:** owner, orchestrator
**Tracks:** #94 (accounts/roles), #98 (this decision), #99 (Hans SSO-proxy
path), #112 (Authentik gate)
**Supersedes:** the multi-user out-of-scope statement of ADR 0002

## Context

OpenChat is single-user today (ADR 0002): one BFF session login, one Hans
service-user credential held server-side. v3.0 adds accounts, roles and
per-user isolation (#94). Hans already isolates sandbox commands per user
(Landlock + dedicated UIDs) and can accept an SSO header from a trusted proxy
(#99). A new external identity provider was evaluated and rejected by the
owner (Pocket ID is off the table), as was a `code-auth`-style sidecar;
reusing the owner's existing Authentik gate is option 4. The public
exposure rule is unchanged: only the OpenChat origin is public. On 2026-12-18
the owner chose that gate as the v3.0 browser login path (#112). On 2026-12-19
the owner clarified that both auth modes may remain in the code, but production
uses Authentik SSO at auth.all-the.rest as the only browser login. OpenChat,
not Authentik, remains the authoritative user store for Hans; the forwarded
stable HASHED uid (`X-Authentik-Uid`, the closest thing to a sub that crosses
the wire) is mapped to an OpenChat account's `externalId`. Username and email
are copied by the gate but currently unread by any UI; they are display
metadata at most and never identity. The internal BFF-to-Hans trusted-header
bridge is independent of that browser hop.

## Options

1. **External IdP** (e.g. Pocket ID) in front of OpenChat and Hans.
   Rejected by the owner: another public auth component and service to run.
   (2026-12-18: reusing the owner's existing Authentik gate is a different
   case - see option 4.)
2. **Per-user Hans Basic credentials** held by the BFF.
   Rejected: the BFF would store every user's Hans password and rotate them;
   no per-user header/SSO path, and Basic stays enabled.
3. **BFF-owned auth + trusted SSO proxy header to Hans** (chosen for the
   BFF-to-Hans hop).
   The BFF authenticates the OpenChat user and asserts that identity to Hans
   over a private network.
4. **Authentik gate in front, mapped to BFF accounts** (chosen 2026-12-18 for
   the browser hop). The gate authenticates the browser; the BFF trusts its
   identity header only from the gate (`AUTH_MODE=header`) and maps it to an
   account. No second login form, no OpenChat-side IdP. Combined with option 3
   for the BFF-to-Hans hop.

## Decision

1. The **BFF owns OpenChat's accounts and sessions**: accounts, roles
    (`super-admin`, `admin`, `user`; `admin` added 2026-12-19: administration
    limited relative to `super-admin`), invites, a `0600` JSON store, `sessionEpoch`
    invalidation and throttling (#94). Production v3.0 authenticates browsers
    through the Authentik gate (`AUTH_MODE=header`, #112), mapping the stable
    hashed uid (the `X-Authentik-Uid` header) to one of these accounts through
    its `externalId`; there is no password form in that mode. Onboarding is
    invite-based, plus an optional JIT path (#204): when `AUTH_SIGNUP_GROUP`
    names an Authentik group, an unknown identity in it gets one `user`
    account. `AUTH_MODE=session` and `basic` remain in the code for local
    development and rollback only.
2. The BFF acts as a **trusted proxy** on the internal `hans-auth` network
   (members: BFF and Hans only) from a **stable IP**. On every request,
   including SSE streams, it asserts the BFF user id of the authenticated
   account in `X-OpenChat-User` (#99). In SSO mode there is **no static Hans
   service-user credential and no service-user fallback**; Hans users are
   owner-seeded.
3. Hans runs with **`allowBasicAuth=false`** behind that trusted header. The
   ingress **strips** `X-OpenChat-User` (and any Hans auth header) from client
   requests; it is never accepted from the public edge.
4. Hans users are explicitly synchronized with the Hans 0.14 user-admin API
     from OpenChat accounts. Each account id is both the Hans username and
     stable `externalId`; automatic SSO account creation remains disabled.
     The first account of an existing single-user deployment is a
     `super-admin`.
  5. **No IdP inside OpenChat and no `code-auth` sidecar.** The external
     Authentik gate at auth.all-the.rest is the production browser identity
     source; OpenChat maps its stable hashed uid to a local `externalId` and
     remains the authority for Hans users. The private BFF-to-Hans SSO path is
     independent and stays inactive (`HANS_SSO_HEADER` empty) until the owner's
     migration decision is unblocked.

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
- v3.0's browser login depends on the Authentik gate being productive (owner
  infrastructure). Until then the single-user password login remains; the
  gate must strip any client-supplied identity header and the BFF must trust
  the header only from the gate's address.
- Per-user event streams need Hans support for multiple concurrent streams
  (all-the-rest/hans#109); until then Basic auth remains the rollback.

## Threat model

**Invariants**

1. `X-OpenChat-User` (and any Hans auth header) is accepted only on the
   BFF-to-Hans hop. The BFF strips or overwrites any inbound `X-OpenChat-User`
   on all routes, and Caddy refuses `/internal/*` at the edge.
2. The BFF trusts the browser identity only as delivered by its reverse proxy
   (Caddy): the Authentik outpost is a forward-auth subrequest and does not
   rewrite the main request. Caddy deletes client-supplied
   `X-Authentik-*`/`Remote-*` headers before the gate, copies
   `X-Authentik-Uid`, `-Username`, `-Email` and `-Groups` (the display pair is
   UI metadata; groups only gate optional JIT signup, #204), and the BFF keys
   accounts only on the uid: username, email and groups are never identity. The
   BFF also requires the DIRECT socket peer to be exactly inside
   `AUTH_HEADER_TRUSTED_PROXY` - one host address (`/32`/`/128`), never a
   subnet - and accepts only `x-authentik-uid` as the identity header, the one
   name Caddy strips and copies (`X-Forwarded-For` is never consulted for
   identity). A shared Caddy/BFF gate secret remains an open defence-in-depth
   decision.
   Two different `externalId` namespaces exist and must not be conflated: an
   **OpenChat account**'s `externalId` is the hashed Authentik uid
   (`X-Authentik-Uid`), while a **Hans user**'s external identity is the
   OpenChat account id (`u_…`) that the seeder provisions.
3. Every BFF store row carries an owner; a request can read or write only rows
   of its own account, and role checks gate admin routes.
4. In SSO mode no static Hans service-user credential exists; Hans runs with
   `allowBasicAuth=false` and `trustedProxies` is exactly the BFF's static
   `/32`.
5. The `hans-auth` network is internal-only with exactly the BFF and Hans as
   members.
6. A missing or unparseable identity fails closed (401/403), never as an
   anonymous or default user. Cookies are `HttpOnly`, `SameSite=Lax`, signed
   and `Secure` in production over HTTPS.
7. Secrets (session secret, Hans admin password, internal tokens) live in
   `0600` files or the environment - never in the client, argv or logs.

**Threats and mitigations**

| Threat | Mitigation |
| --- | --- |
| Forged identity header from the browser | Caddy strips client-supplied identity headers and is the BFF's only peer; the BFF overwrites `X-OpenChat-User` |
| Stolen session cookie | `sessionEpoch` revocation, TTL and logout (no server-side session record yet; epoch + TTL is the model); gate/outpost session invalidation is #112 decision 6 (open) |
| Cross-user data access | Owner checks in every store plus a two-user E2E |
| Cross-user event leakage | Per-session stream connection once Hans supports multiple streams (hans#109; spike first) |
| Replayed Hans assertion | Private network and header stripping; no assertion leaves the host |
| MCP abuse or sidecar compromise | URL-only sidecars, no stdio, scoped internal tokens, principal enforcement (#97) |
| Gate outage or bypass | Fail closed; the BFF is reachable only through the gate. Documented exemptions: `/healthz` (deploy status probe), `/internal/*` (404 at the edge), the public share paths and the anonymous bootstrap reads `/api/auth/me` + `/api/info` |
| Mixed deployment during rollout or rollback | One documented cutover order; roll back to the previous release image; the BFF fails closed on an unexpected identity mode |
| Secret leakage | Owner-run seeds, no secrets in argv or logs |

**Residual risk:** a BFF compromise is an all-user compromise - it holds every
session and the Hans proxy identity.

**Deferred:** Option C (BFF-signed assertion, new Hans auth mode), to revisit
when the BFF and Hans no longer share a trusted host or network, or when Hans
adds a signed-assertion mode; and Hans-native multi-stream support
(all-the-rest/hans#109).
