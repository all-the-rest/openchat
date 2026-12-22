# 62 — Accounts, login, roles and per-user isolation (#94)

Status: #94 is implemented and enabled - accounts, login sessions, roles,
invites, admin gating, revocation, principal migration and per-user stores
(slices A–F), plus Authentik header mode under #112. Owner decisions: issue
#94 comments of 2026-12-17 and 2026-12-18; design and threat model in ADR 0011
(`docs/decisions/0011-bff-auth-sso-proxy.md`). Spec notes:
`docs/spec/07-settings-auth.md`.

Login and the session cookie are backed by the account store. Basic mode
(`AUTH_MODE=basic`) is unchanged and still never reads the store.

## Store

`apps/server/src/account-store.ts` owns one JSON file (`apps/server/src/account-bootstrap.ts`
holds the first-boot admin creation):

- Location: `ACCOUNT_STORE_DIR/accounts.json`. The default is
  `WORKSPACE_DIR/.accounts`; `compose.dev.yaml` sets `/accounts`, a dedicated
  named volume mounted into the BFF only. The store used to live in the
  agent-shared chats tree (`WORKSPACE_DIR/chats/.accounts`) where a
  prompt-injected agent could rewrite the admin digest; no agent, sandbox or
  Hans container mounts the new volume.
- One-time import: on the first boot with an empty target,
  `apps/server/src/account-store-import.ts` copies an existing legacy
  `chats/.accounts` store (and its principal-migration marker) and writes
  `legacy-import.json`. After that the legacy directory is read-only history;
  a rollback image keeps writing it, and those writes are deliberately never
  re-imported. A non-empty target without the import record stops the boot
  with a conflict instead of guessing which store is authoritative. The copied
  store is validated before the record is written, so a corrupt legacy file
  stays a retryable boot failure, not a completed import.
- The legacy directory was agent-writable. A successful import warns with the
  imported account emails and the super-admin count. If an untrusted agent ran
  before the upgrade, verify those accounts and rotate their credentials.
  `OPENCHAT_ACCOUNTS_IMPORT=off` skips the import and boots with the fresh
  BFF-only store; the legacy directory stays untouched.
- The volume is durable state like the workspace: `deploy/remote/backup.sh`
  archives it (resolved from the `${PROJECT}_accounts` volume, or
  `--accounts-dir`) together with the other sources.
- Directory `0700`, file `0600`; a load tightens both if they are looser.
  Every write goes to a sibling `<file>.<pid>.<uuid>.tmp`, is `chmod`ed, then
  renamed over the record, so a crash can never leave a half-written store.
- Schema: `{ "version": 1, "users": [...], "invites": [...] }`. The version is
  checked exactly; an unknown version is a boot failure, not a reset.
- A **corrupt or unreadable** file throws `AccountStoreError`
  (`account_store_corrupt`). It is never silently replaced: starting empty
  would re-bootstrap a fresh super-admin and drop every account's password and
  session epoch. A missing file is the only "empty store" case.

`User` rows carry `id` (`u_<random>`), case-normalized unique `email`, a bcrypt
`passwordHash` (the store refuses anything that is not a bcrypt digest),
`role` (`super-admin|admin|user`), optional `disabledAt`, numeric `sessionEpoch`,
`createdAt`/`updatedAt` and the optional unique `externalId` (the stable hashed
`X-Authentik-Uid` that header mode maps to this account; 1–256 printable ASCII
characters without a comma or control bytes, shared with
`OPENCHAT_ADMIN_EXTERNAL_ID` and the header reader, never shown as a
credential). `Invite` rows carry `tokenHash`
(sha256 of a 32-byte base64url token), `role: "user"`, `expiresAt`, `createdBy`
and optional `usedAt`/`usedBy`. The raw invite token is returned once by
`createInvite()` and never stored.

The store API: `users`, `count`, `findById`, `findByEmail`, `createUser`,
`verifyPassword`, `changePassword`, `bumpSessionEpoch`, `disable`, `enable`,
`setRole`, `deleteUser`, `createInvite`, `invites`, `consumeInvite`.
`consumeInvite` marks the invite
used and creates its account in one write, so a crash cannot spend a token
without creating the user. `changePassword` stores the new hash and bumps the
epoch in the same write; `disable` does the same with `disabledAt`.

`verifyPassword` always runs one bcrypt compare: for an unknown email it
compares against an existing stored hash (or a fixed cost-12 dummy when the
store is empty), so the response time does not reveal whether an address
exists. A bcrypt error on the stored value answers `null` instead of throwing.

## Bootstrap

`apps/server/src/index.ts` (the process entry) creates the store and calls
`bootstrapAdminAccount()` before the server listens:

- When the store has **no users**, one `super-admin` is created from the
  environment credential: `OPENCHAT_ADMIN_EMAIL`, and
  `OPENCHAT_PASSWORD_HASH` when set, otherwise a bcrypt hash of
  `OPENCHAT_PASSWORD` (cost 12).
- When the store already has any user, the account itself is never rewritten.
  A changed environment password, email or role on a later boot never
  overwrites the existing account's password, role or `sessionEpoch`.
- Header mode additionally runs `bindAdminExternalId()` on every boot: with a
  configured `OPENCHAT_ADMIN_EXTERNAL_ID` it binds that gate identity once to
  the `OPENCHAT_ADMIN_EMAIL` account, else to the single enabled super-admin.
  A second boot is a no-op; an id already held by another account, a different
  existing `externalId` or several candidate super-admins stop the boot with a
  clear error instead of guessing.
- A corrupt store stops the boot here.

The bootstrap deliberately lives in the entry point, not in `createApp()`:
`createApp()` is also built by tests and embedded uses, which must never write
to a deployment's data directory.

## Login and sessions

`apps/server/src/auth-routes.ts` owns `POST /api/auth/login`,
`GET /api/auth/me` and `POST /api/auth/logout`.

- Login takes `{ user, password }`; `user` is the email address (max 254
  characters, trimmed and lower-case compared). A wrong password, an unknown
  email and a disabled account all answer the same `401 invalid_credentials`
  after the same bcrypt work.
- Two fixed-window throttles protect it: per client address and per account.
  The verification gate still caps concurrent bcrypt runs.
- The session cookie is `oc_session` (`__Host-oc_session` with
  `COOKIE_SECURE=1`): `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`. Its
  value is `userId.sessionEpoch.expires.signature`.
- The signature key is per account:
  `HMAC(SESSION_SECRET, "openchat-session-key-v2\0" + userId)`, so one
  account's cookie can never be replayed as another's.
- Every authenticated request reloads the account by id and rejects a
  missing, disabled or epoch-stale account. A password change, a disable or a
  deleted account therefore revokes that account's cookies immediately;
  `SESSION_SECRET` rotation revokes all of them.
- The pre-account two-part cookie (`user.expires.signature`) fails closed; it
  is not reinterpreted as the new format.
- `/api/auth/me` and the login response return `{ user: email }` as the
  display identity, while the request principal (`c.set("user")`) is the
  account id. Downstream stores key their records by that id.
- Logout clears the cookie; there is no server-side session record, so a
  copied cookie stays valid until its expiry or the next epoch bump.
- `POST /api/auth/password` changes the signed-in account's own password. It
  requires the current password first (a stolen cookie alone is not enough),
  shares the per-address and per-account login throttles and the bcrypt gate,
  stores the new digest and bumps the epoch in one write, and returns a fresh
  cookie for this browser. Every other cookie of that account dies; other
  accounts are untouched. It answers `404` outside session mode (header mode
  has no password form, Basic mode has no account store).

Password change deliberately keeps the account's open SSE hub and push
registrations, unlike disable and delete. The epoch bump already kills every
other cookie, and the person changing the password stays signed in on this
browser: revoking the hub and push would silently drop every device of the
account for a routine rotation. When the change is incident-driven (the
password may have leaked), disable the account first or delete it; those paths
revoke the hub and push registrations.

Basic mode keeps verifying the environment credential (`OPENCHAT_USER` /
`OPENCHAT_PASSWORD`) on every request, and its login route sets no cookie.
It never consults the account store, so disabling an account has no effect on
Basic-mode logins; remove the environment credential or disable it at the edge
instead.

## Administration API

`auth-routes.ts` registers the account administration surface, implemented in
`account-admin-routes.ts`:

- `GET /api/accounts` (admin or super-admin) lists `{ id, email, role,
  disabledAt, createdAt }`; the password digest and the session epoch are
  never returned.
- `PATCH /api/accounts/:id/role` `{ role }` (super-admin only) assigns a role;
  nobody changes their own role and the last super-admin can never be
  demoted.
- `PATCH /api/accounts/:id/disabled` `{ disabled }` disables or re-enables an
  account. A disabled account's cookies are rejected on the next request, and
  its login answers the same `401` as a wrong password. An `admin` may only
  change regular `user` accounts; a `super-admin` may change everyone else.
  Nobody may change their own account, and the last enabled super-admin can
  never be disabled.
- `POST /api/accounts/invites` (admin or super-admin) mints a one-time invite
  and returns the raw token exactly once; `POST /api/auth/invite/accept` is the
  public onboarding route. In session mode it takes `{ token, email, password }`
  and sets a cookie; in header mode it takes `{ token, email }` and binds the
  trusted gate identity to the new account (no password).
- `DELETE /api/accounts/:id` (super-admin only) deletes one account. It must
  already be disabled (`409` otherwise), nobody deletes their own account, the
  disabled state is synced downstream once more before the row is removed, and
  the account's event hub and push registrations are revoked. Its cookie dies
  with the missing row; unused invites it minted are dropped too (a live
  onboarding credential must not outlive its issuer), while used invite rows
  stay as audit history. Deletion never removes the data the account owned -
  that is Hans' delete path - so the row goes only after the principal is
  disabled.
- The bootstrap or the store API remain the only sources of the first
  super-admin; every other account is created by an invite or the optional
  group signup below.

## Group signup in header mode (#204)

Header mode can create an account for an unknown gate identity when the owner
configures `AUTH_SIGNUP_GROUP` (comma-separated Authentik group names, empty by
default = off). The group is the project's access list: Caddy copies
`X-Authentik-Groups` only from the Authentik outpost (client values are
stripped), and the BFF reads it only from the direct trusted peer, bounded and
trimmed. One exact, case-sensitive match creates one enabled account:

- role `user`, `externalId` = the trusted uid, `passwordHash` = bcrypt of a
  random unknown value (header mode has no password form);
- email = the trusted `X-Authentik-Email` when valid and free, else the
  deterministic `authentik-<hash prefix>@authentik.invalid` (reserved TLD); a
  taken address is never reused and does not refuse the signup;
- then the Hans provisioning seam runs best effort and the runtime mirror is
  triggered (as it is after invite acceptance);
- one audit line with the account id and the matched group only.

Creation is charged to the per-address login throttle. A second enabled
account without `HANS_SSO_HEADER` is refused with 409 (it would share one Hans
identity), exactly like an invite acceptance. An existing account - including
a disabled one - is never provisioned again: a disabled account stays
disabled. Group membership never grants a role; an admin promotes the user.
Leaving the group does not delete the account: the reconcile job disables its
Hans principal, and account removal stays manual (super-admin). The trust
boundary is unchanged: an untrusted peer, an ambiguous uid or an absent group
creates nothing and answers the ordinary header-mode 401.

## Runtime mirror into Hans (#205)

When `BACKEND_MODE=hans`, the deployment uses account identities and
`HANS_SSO_HEADER` is set, the BFF mirrors the store into Hans' user table as
the dedicated `HANS_SYNC_USER` (default `openchat-sync`; a Hans admin seeded by
`deploy/hans/seed-hans-mcp.py`, never a managed `u_...` principal). Every store
account is created or updated in Hans (role `admin` for a super-admin,
`openchat` otherwise, disabled state mirrored), and managed `u_...` Hans users
that no account owns are disabled first and deleted only once disabled with no
sessions and no refused delete. The job runs hourly and right after invite
acceptance, role change and disable/enable; without the SSO header it is a
no-op, because the sync user is not a Hans admin pre-cutover. Unmanaged users
(`hans`, `admin`, the sync user) are never touched, one user's failure does not
stop the run, and the logged summary is counts only. The account store stays
the authority; Hans is a mirror.

## Browser storage scope

A shared browser must not show one account's client-side data to another.
`apps/web/src/storage/scope.ts` wraps `localStorage`: after sign-in every key
is written as `openchat.user:<email>:<key>`. The scope starts from the last
signed-in user (`openchat.lastUser`, a hint only) so the first paint already
reads the right namespace, and is corrected by `/api/auth/me` or the login
response. Signed out, keys stay plain, so the login screen and device-level
state (the `openchat.lastUser` prefill itself) work unchanged. The scope is UX
isolation, not a security boundary: the session cookie still gates every API
call.

Drafts (localStorage with the sessionStorage fallback), dictation consent,
theme, locale, model/agent defaults, favourites, sidebar state and the pet
creation panel all go through the scoped stores; the downloaded dictation model
is a shared origin cache, not account data. Onboarding persists no browser key:
the first-run gate is derived from `/api/info`, Companion onboarding is
component state and the invite is server-side, so there is nothing
onboarding-specific to namespace. When an account email is renamed,
`renameStorageScope(oldEmail, newEmail)` moves that account's localStorage and
sessionStorage rows to the new namespace instead of orphaning them; a value
already written under the new email wins over the old copy. Sign-out drops the
in-memory scope, so no later signed-out screen reads the previous account's
namespace.

On the first super-admin sign-in after the upgrade the legacy global keys are
moved into that account's namespace once (marker
`openchat.storage-migrated` in the same namespace) and removed. A regular
account signing in first leaves them for the admin, since they are not that
account's data. `LoginResponse` carries the account's `role` so the client can
decide this; Basic mode has no account and no role.

## Legacy principal migration

Before accounts, stores keyed rows by `OPENCHAT_USER` ("owner"). On the first
session-mode boot after the upgrade, `apps/server/src/principal-migration.ts`
merges `.push` subscriptions and preferences, `.companions` records and
`.pets` records (including sheets and creation areas) from that legacy key into
the first admin's id. The first admin is the bootstrap result, else the first
stored super-admin, else the first user. Basic mode is skipped: it
authenticates as `OPENCHAT_USER`, so its rows stay under that key.

The merge is one-time per source principal, guarded by
`principal-migration.json` beside the account store (`ACCOUNT_STORE_DIR`).
Each completed merge records the source principal, the target account id and
a timestamp. Merging on every boot would resurrect rows deleted under the
account id and keep feeding the legacy push copies. A second boot reads the
marker and does nothing; rows written under a legacy key after the merge (a
rollback window) are not merged automatically. A changed `OPENCHAT_USER` is
merged as a new source on the next boot, and every source merged into the
same target is suppressed for delivery. The target is re-validated on every
boot: when the account is gone or disabled, the marker grants no authority
and the legacy rows deliver again instead of being stranded. The marker is
written only after every store merged, so a crash retries the merge; it is
idempotent by id (subscriptions by endpoint, Companion/pet records by id,
files by path) and bounded by the per-user caps (push subscriptions,
Companions, pets, pet bytes): the target never exceeds them and what does not
fit stays under the legacy key, with a boot warning for the partial result.
An unreadable marker stops the merge rather than risking a re-merge, and so
does a store that failed to load: a corrupt push/Companion/pet file starts
empty, and writing the marker then would permanently hide the rows still on
disk. The boot warns, writes nothing, and retries after the operator repairs
the file.

The merge copies, it never deletes the source. In `.pets` the sheet and
creation directories merge before the records are written. Push preferences
are copied only when the admin id has none; an existing record wins and the
legacy record stays readable under its own key (a field-wise union would keep
re-enabling channels the admin turned off). The push notifier treats the
account id as authoritative once merged: a legacy row never delivers on its
own, so a device is notified once and an unsubscribed or disabled account row
is not resurrected from the legacy copy.

Rollback path: because the legacy rows and files remain, a rollback to the
previous image or a boot with `AUTH_MODE=basic` still sees the old data. In
Basic mode the push notifier is not given the merge, so the legacy row
delivers as `OPENCHAT_USER` (the documented rollback logs in as that user).
The one-directional parts are push preferences (the admin id's existing record
wins) and rows written under the legacy key after the merge. Delete-all clears
the whole family of the merge target in session or header mode (other accounts
keep their rollback copy); in Basic mode the caller is one legacy principal and
the target plus every legacy key of the same human is cleared. Merged rows shared
by several keys are counted once in the response. Deleting a single merged row
leaves the legacy copy until it is deleted under that key too.

Rolling the *account store* back is separate: an old image reads
`chats/.accounts` again, so accounts and password changes made after the move
are invisible until the legacy directory is restored from a backup. The
import never writes back; keep the legacy directory until the rollback window
is closed.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENCHAT_ADMIN_EMAIL` | `${OPENCHAT_USER}@localhost` | Login email of the bootstrap super-admin. Normalized (trim + lower-case); outside Basic mode (session and header) a value that is not one address fails the boot; Basic mode never reads it. |
| `AUTH_SIGNUP_GROUP` | empty | Header mode only: comma-separated Authentik groups whose members get a `user` account on first sign-in (#204). Trimmed, de-duplicated, no empty entry, no control bytes, each name at most 128 characters; empty disables signup. |
| `ACCOUNT_STORE_DIR` | `WORKSPACE_DIR/.accounts` | Directory of `accounts.json`, the principal-migration marker and the import record. `compose.dev.yaml` sets `/accounts`, a BFF-only volume. |
| `OPENCHAT_ACCOUNTS_IMPORT` | on | `off`/`0`/`false`/`no` skips the one-time import of a legacy `chats/.accounts` store and boots with the fresh BFF-only store. |

`OPENCHAT_USER` is the legacy principal: the Basic-mode login name and the
source key of the one-time migration. In session mode the login identity is
the admin email; in header mode the gate's hashed uid is the identity and the
admin email only selects which account `OPENCHAT_ADMIN_EXTERNAL_ID` binds to.
An existing deployment can set `OPENCHAT_ADMIN_EMAIL` explicitly; leaving it
empty keeps the derived value. `deploy/env.example`, `.env.example` and
`deploy/remote/env-bootstrap.sh` document the key.

## Security notes

- Only bcrypt digests reach the file; the environment plaintext is hashed in
  memory and never persisted or logged.
- Emails are normalized before uniqueness checks, so `Owner@Example.com` and
  `owner@example.com` are one account.
- `verifyPassword` answers `null` for a disabled account, and disabling bumps
  the epoch once. The session reader rejects an old epoch or a disabled
  account on every request.
- Invites are single-use and expire after 7 days by default; consuming an
  unknown, used or expired token throws a distinct error code.

## Remaining gaps

- **Agent-side internal routes and the MCP sidecars.** These once had no
  end-user identity: the sidecars authenticated only with their shared bearer
  token, so an agent turn for a regular account resolved to the owner's store
  (`owner-stores.ts`). #97 closes that: Hans signs the per-call user/session,
  each sidecar verifies it and re-signs it for the BFF, and the BFF runs the
  store access as that principal (see `38-hans-deployment.md`). Without
  `HANS_SSO_HEADER` the deployment is single-owner and the legacy owner path
  still applies by design.
- **Real-Hans two-user E2E.** The server suite proves the BFF half against the
  fake host (principal propagation, BFF-owned stores, SSE hubs); Hans' own
  ownership filter is Hans' tested contract (Hans `docs/privacy.md`). The
  acceptance run against a deployed two-user Hans remains to be recorded.

Header mode is implemented under #112: accounts gained an optional
`externalId` that maps the stable hashed `X-Authentik-Uid`; see
[`19-login.md`](19-login.md) and ADR 0011.

## Tests

- `apps/server/test/account-store.test.ts`: `0600`/`0700` modes (write and
  load-time tightening), atomic write failure, corrupt/unknown-version file,
  email normalization and uniqueness, invite hash-only storage/single
  use/expiry/used-by, epoch bump and disable, bootstrap on first and second
  boot, no plaintext in the file.
- `apps/server/test/auth-verify.test.ts`: the dummy bcrypt compare for an
  unknown email, a wrong password, a bcrypt failure and a disabled account.
- `apps/server/test/auth.test.ts`: email login, case/space normalization,
  hardened cookie, generic error for wrong password and unknown email,
  tampered and legacy-format cookies, logout, bcrypt prefix variants and
  Basic mode.
- `apps/server/test/account-session.test.ts`: epoch revocation, per-account
  revocation on password change and disable, two accounts in one store and the
  cookie value format.
- `apps/server/test/account-admin-guards.test.ts`: a regular user is refused
  on every account admin route when calling it directly, an admin cannot
  assign roles or delete, and a super-admin cannot change their own role.
- `apps/server/test/account-delete.test.ts`: deletion requires a disabled
  account, removes the persisted row, clears push registrations and rejects the
  old cookie; self-deletion is refused; a downstream failure keeps the row and
  echoes nothing.
- `apps/server/test/account-password.test.ts`: the current password is
  required, the epoch bump kills the other sessions of that account only and
  reissues this browser's cookie, repeated failures are throttled per account,
  the body is validated, and the route is `404` in Basic mode.
- `apps/server/test/header-signup.test.ts`: group-gated JIT creation - one
  enabled `user` account that authenticates the next request, nothing for a
  non-matching group, an empty config, an untrusted peer or an ambiguous uid,
  a disabled account stays disabled, the Authentik email is used only when
  free (a synthetic reserved address otherwise), concurrent duplicates create
  one account, the per-address limiter bounds creation, and provisioning is
  best effort without the digest. `env-header.test.ts` covers the bounded
  group parsing, exact matching and `AUTH_SIGNUP_GROUP` validation.
- `apps/server/test/principal-migration.test.ts`: one-time merge with the
  marker, the legacy principal stays readable, a deleted account row is not
  resurrected after a restart, per-user caps, a changed `OPENCHAT_USER`, a
  disabled or deleted target, a crash-retry with a leftover sheet, an
  unreadable marker and the no-op cases.
- `apps/server/test/principal-migration-load-errors.test.ts`: an unreadable
  store file or store directory leaves the marker absent and merges after
  repair; all three per-user stores report the load error.
- `apps/server/test/account-store-import.test.ts`: the one-time legacy import,
  its record, the crash window, the conflict failure and the same-directory
  no-op.
- `apps/server/test/push-principal-mode.test.ts`: Basic mode delivers as
  `OPENCHAT_USER` even when a merge is wired, session mode delivers once as the
  account id.
- `apps/web/test/storage-scope.test.ts`: plain keys while signed out,
  per-account namespacing, `clear()`/enumeration never reaching another
  account, the one-time migration marker and the untouched login prefill.
- `apps/server/test/directory-merge.test.ts`: recursive copy, no symlink
  following (source or target), an interrupted copy leaves no partial file,
  the byte budget copies whole files only, and the entry/depth walk bounds.
- `apps/server/test/env-accounts.test.ts`: admin email derivation, explicit
  override, normalization, refusal of an invalid value in session mode,
  tolerance of one in Basic mode, and the account store directory default and
  override.
- `apps/server/test/two-user-isolation.test.ts`: two logged-in accounts over
  one app - session and schedule routes reach the host as the caller (a
  foreign id answers 404 on read, rename, delete, create, pause and runs, and
  nothing is renamed or deleted), and chat files stay behind the session owner
  even after the session-owner registry forgot the id (the fallback branch of
  `canAccessSession`).
- `apps/server/test/two-user-isolation-stores.test.ts`: memory reads, edits,
  deletes and exports touch only the caller's store (a foreign edit is a 404,
  a foreign delete a no-op, an owner delete real), and one account's event
  never reaches the other's SSE stream.
- `apps/server/test/two-user-harness.ts`: the shared two-account setup - real
  logins, an ownership stand-in over the fake host that records the principal
  of every host call, and a principal-bucketed event source. The host is the
  fake backend, not Hans; the harness comment states that limit.
