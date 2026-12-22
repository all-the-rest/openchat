# ADR 0013 — Multi-User Accounts, Roles and Per-User Isolation

**Status:** accepted (2026-12-22, owner)
**Deciders:** owner, orchestrator
**Supersedes:** ADR 0002's single-user auth model (its multi-user out-of-scope statement was already superseded by ADR 0011).
**Complements:** ADR 0011 (BFF auth, trusted SSO proxy to Hans), ADR 0004 (fake-backend tests).

## Context

Hans is the multi-user backend: one shared session database, an owner on every row, `404` for a
foreign session even by id, per-user encryption keys with the username as AEAD associated data, and
owner-scoped sandboxes, workspaces, automations, memory, KV and MCP policy
(`hans docs/privacy.md:3-15,19-32,156`). OpenChat must authenticate each browser request as exactly
one Hans user and carry that principal on every call; it does not rebuild the isolation.

What Hans accepts today (`hans src/auth.rs`):

1. **Basic** with a Hans user's password, rate-limited per peer address and issuing a Hans cookie; off
   in `sso.mode=header` unless `sso.allowBasicAuth=true` (`:196-198,301-337`).
2. **A Hans-issued signed cookie** bound to the username and password-hash fingerprint; disable or
   password change revokes it (`:339-359`).
3. **A trusted-proxy header**, honoured only from a peer inside `sso.trustedProxies`, with exactly one
   configured name exactly once, a bounded valid username, and an existing active user unless
   `sso.autoCreateUsers` is true (`hans src/sso.rs:73-78,152-172,183-190`; `src/auth.rs:251-279`). It is
   unsigned and carries no per-request secret: Hans trusts the network peer
   (`hans docs/guide/access-security.md:62-98`).

The BFF owns the browser accounts: a `0600` JSON store with bcrypt digests, roles, invites,
`sessionEpoch` invalidation and throttling (`apps/server/src/account-store.ts`). Production logs in
through the Authentik gate (`AUTH_MODE=header`); the BFF maps the hashed `X-Authentik-Uid` to an
account's `externalId` (`apps/server/src/header-auth.ts:191-252`) and asserts the account id to Hans in
`X-OpenChat-User` from its static address (`packages/opencode/src/hans-client.ts:269-282`;
`packages/opencode/src/hans-identity.ts:18-24`; `apps/server/src/middleware.ts:386-396`).

#94 requires this consolidated ADR. Parts exist under ADR 0011 (`docs/implementation/62-accounts.md`);
this records the decision and what is still unproven. Single-user remains valid: exactly one account.

## Options for the BFF → Hans identity

### (a) Per-user Hans credentials stored by the BFF

The BFF keeps each account's Hans password (encrypted under a BFF key) and sends Basic per call, or
stores each Hans cookie after login. Hans supports it with `sso.mode` off or `allowBasicAuth=true`
(`hans src/auth.rs:196-198,301-337`).

- **Trust boundary:** Hans verifies a real credential, but a BFF compromise yields all N of them, and
  the BFF can already act as every user.
- **Storage:** N long-lived Hans secrets plus rotation, on top of the account store and
  `SESSION_SECRET`; stored cookies also need expiry handling.
- **Revocation:** two stores must agree (BFF disable, Hans password change or disable); a half-done
  change leaves one path valid.
- **Audit:** Hans records `via: password` (`hans docs/guide/access-security.md:338-345`).
- **Cost:** reopens the password surface globally, shares one per-address login bucket at the BFF's IP,
  and adds no isolation the BFF does not already have.

### (b) One service credential plus a BFF-asserted principal header

The BFF authenticates the OpenChat user, then asserts that user's Hans username in a header from a
trusted address; Hans supports exactly this (`hans src/sso.rs:73-78,152-172`; `src/auth.rs:251-279`).

- **Trust boundary:** internal network, the BFF's static address and header stripping at the edge and
  in the BFF. The header is unsigned: anything that can reach Hans from a trusted address could
  impersonate a user, and a BFF compromise is an all-user compromise.
- **Storage:** none per user. The BFF holds `SESSION_SECRET` and bcrypt digests; Hans authority is the
  network position. A dedicated Hans admin (`openchat-sync`) runs the user mirror through the same path.
- **Revocation:** disabling the OpenChat account rejects the cookie or header mapping immediately, and
  the mirror disables the Hans user; Hans rejects a disabled user on every path
  (`hans docs/guide/access-security.md:94-95`).
- **Audit:** Hans records `via: sso` with the username; the BFF records account administration. No
  secret travels in the header.

### (c) Hybrid

Header for user traffic plus stored per-user Basic credentials for break-glass or background work.
Because `allowBasicAuth` is one global switch, a "narrow" Basic credential reopens Basic for every Hans
user and still requires storing and rotating passwords. Trust boundary, storage and revocation are the
union of (a) and (b); audit splits between `via: password` and `via: sso`. It doubles the auth paths,
revocation story and test matrix for a fallback a release rollback already provides. Revisit only if
Hans offers a signed assertion or a non-global Basic switch.

## Decision

Adopt **(b)** with no static Hans password in steady state: the BFF asserts user principals and the
dedicated sync principal over the trusted header.

**Identity mapping**

1. The browser identity never reaches Hans. Header mode maps `X-Authentik-Uid` to an account; session
   mode maps email+password. The BFF asserts that account's id, `u_…`, as the Hans username and stable
   external identity.
2. `HANS_SSO_HEADER=X-OpenChat-User` is set on every call, including `GET /api/events` SSE, the WebSocket
   upgrade, schedules, background jobs and each principal's event hub. A call outside a principal
   context fails closed; there is no service-user fallback
   (`packages/opencode/src/hans-client.ts:251-282`).
3. Hans runs `sso.mode=header`, `sso.headers=["X-OpenChat-User"]`, `trustedProxies=[<BFF address>/32]`,
   `allowBasicAuth=false`. The seeder sets `autoCreateUsers=true` (#203; Hans' default is `false`), so an
   asserted principal unknown to Hans is created on first request. The mirror stays authoritative and
   disables or deletes orphaned `u_…` users.
4. The edge strips inbound `X-OpenChat-User` and Hans auth headers; the BFF overwrites them outbound.
   The Hans network is internal-only, BFF and Hans.

**Roles**

- `super-admin` (owner): bootstrap account; assigns roles; enables/disables any account; every admin
  route. One enabled super-admin always remains; nobody changes their own role or disabled state.
- `admin`: delegated administration (MCP setup, per-tool policies, connectors/settings); invites or
  disables `user` accounts. Cannot touch super-admins or other admins, cannot assign roles.
- `user`: owns sessions, files, artifacts, schedules, memory, push and shares; no admin route.

Routes check roles server-side (`requireAdmin`/`requireSuperAdmin`,
`apps/server/src/middleware.ts:294-309`); hiding UI is never a control. Basic mode has no account and
is a single-owner rollback.

**Sessions and cookies**

- `AUTH_MODE=session`: one cookie per account, `__Host-oc_session` in production (`oc_session` over
  HTTP): `HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/`, no `Domain`, fixed TTL. Value
  `userId.sessionEpoch.expires.HMAC`, keyed by `HMAC(SESSION_SECRET, "openchat-session-key-v2\0" +
  userId)`, so it never replays across accounts (`apps/server/src/auth.ts:51-115`).
- Every request reloads the account; missing, disabled, deleted or epoch-stale is rejected. Password
  change, disable and delete bump or remove the epoch, so only that user's sessions die;
  `SESSION_SECRET` rotation revokes all. No server-side session list: logout clears the cookie, a
  copied cookie lives until TTL or an epoch bump. Password change intentionally does not revoke the
  account's SSE hub or push registrations: the epoch already kills the other cookies and the
  changer stays signed in here, while disable and delete do revoke them. Use disable for a
  suspected compromise.
- `AUTH_MODE=header`: no OpenChat cookie. The gate session is the browser session; the BFF re-maps the
  uid per request, disable applies immediately, logout is the gate's end-session URL.
- Login throttles stay per address and per account; header mode has no password oracle, so only
  optional signup is throttled.

**Per-user surface**

- Server state is keyed by account id and ownership-checked in every store: sessions, chat files,
  artifacts, schedules, memory, push preferences, shares, email/connector credentials, pets and
  companions.
- Browser state is namespaced per account: local storage (theme, language, model/agent defaults,
  shortcuts), drafts, dictation caches and onboarding. The namespace key is the signed-in login
  identity (normalized email; the account id stays the server principal) and a future email rename
  must migrate it; pre-upgrade global keys migrate once to the first super-admin, and sign-out clears
  memory. It is UX isolation, not a security boundary (`apps/web/src/storage/scope.ts`;
  `docs/implementation/62-accounts.md:202-219`).
- Preferences that must follow a user across devices are BFF-owned per account; device presentation
  stays browser-local.

**Migration of an existing single-user deployment**

1. First boot with an empty store creates one `super-admin` from `OPENCHAT_ADMIN_EMAIL` and the
   environment password/hash; in header mode `OPENCHAT_ADMIN_EXTERNAL_ID` binds the gate identity. That
   is the owner.
2. `OPENCHAT_USER` stays the legacy principal: push, pets, companions and preference rows merge once
   into the first admin behind a marker; the legacy rows stay for rollback
   (`docs/implementation/62-accounts.md:221-278`).
3. A legacy `chats/.accounts` store is imported once into the BFF-only volume; afterwards it is
   read-only history.
4. Single-user remains valid: one enabled account, Basic mode still a rollback. A second enabled
   account without `HANS_SSO_HEADER` is refused instead of sharing one Hans identity
   (`apps/server/src/principal-isolation.ts:22-29`).
5. Hans history owned by the old service user `hans` cannot be migrated by renaming rows: owner-scoped
   encryption and workspaces make it unreadable and inconsistent, and no supported migration API
   exists (`docs/implementation/63-hans-sso-activation.md:124-140`). The cutover stays blocked until a
   tested procedure exists or the owner accepts a documented archive/rollback.
6. Rollback: switch to session mode first, then remove the gate. Never remove the gate while
   `AUTH_MODE=header`.

## Non-goals

- Teams, sharing and public links: #58 (signed expiring share link) is separate.
- Billing, plans and metered quotas.
- Public sign-up. Onboarding stays invite-based (plus optional group-gated JIT), and #87 is connector
  OAuth for mail/calendar, not login.

## Consequences and risks

- One Hans identity per account, no per-user Hans secrets; revocation is one account disable plus the
  Hans mirror.
- Residual: a BFF compromise is an all-user compromise, and the unsigned header trusts everyone
  reaching Hans from the trusted address. Keep that network internal and the header stripped.
- The Authentik gate is a production dependency; session/basic modes must keep working for rollback.
- Copied cookies survive until TTL or an epoch bump; no server-side session record is added here.
- Hans deletion can leave data (disable keeps it, delete wipes it only after validation). Account
  deletion must disable first and never leave an active Hans principal.
- One Hans SSE connection per active principal; per-principal hubs bound what each sees.
- Per-user browser storage is UX isolation only.

## Implementation slices

1. Account store, bootstrap, legacy import, invites, roles, admin API.
2. Per-account login, cookie and epoch revocation, throttles.
3. Principal propagation through every adapter path (routes, streams, upgrades, background work).
4. Per-user BFF stores, ownership checks, server-side admin gating.
5. Hans mirror, SSO cutover and two-user acceptance (`deploy/test/sso/`,
   `docs/implementation/66-sso-acceptance.md`).
6. Per-account browser state, drafts/caches, onboarding.
7. Migration/rollback runbook and the single-user acceptance rerun (`pnpm run gates:fast`).
