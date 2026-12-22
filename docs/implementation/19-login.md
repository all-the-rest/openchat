# 19 — Login: email, password and the bcrypt takeover path

**Status:** 2026-12-18, #94 slice B. Files: `packages/contracts/src/index.ts`
(`loginRequestSchema`), `apps/server/src/auth.ts` (session and Basic
verification), `apps/server/src/auth-routes.ts` (login/me/logout),
`apps/server/src/account-store.ts` (credential check), `apps/server/src/env-auth.ts`,
`apps/web/src/pages/LoginPage.tsx`, `apps/web/src/auth/provider.tsx`.
Deployment values live in [`14-deployment.md`](14-deployment.md) and stay
owned there; this note covers the rule and the rotation story.

## Why an email too

The predecessor stack on the same host already asks for a user and a password,
and its edge gate carries both. A login that accepts only a password would
silently drop half of the credential pair during a takeover: two people sharing
one password, or a typo in the user, would still authenticate. The login name is
the account email: the BFF looks it up in `accounts.json`, and neither the
response nor its timing confirms whether an address exists. It is the first
half of the check. The form labels it `Email` and sends whatever is typed
(the server is the authority; Basic-mode deployments log in with
`OPENCHAT_USER`, which is not an address).

| Field | Bounds | Client |
| --- | --- | --- |
| `user` | 1–254 characters (the email) | visible `Email` label, `type="email"`, `autocomplete="username"` |
| `password` | 1–256 characters | unchanged password field |

Both are required by `loginRequestSchema`; a body without either answers 400
before the throttle or the password work runs.

## Verification

In session mode `AccountStore.verifyPassword(email, password)` normalizes the
email and always runs one bcrypt compare. For an unknown email it compares
against an existing stored hash (or a fixed cost-12 dummy when the store is
empty), so an unknown address costs the same round as a known one with a wrong
password. A disabled account answers `null` even with the right password. The
401 body is the same for a wrong password, an unknown email and a disabled
account: none of them is confirmed.

The route records one failure per client address and one per account in
fixed-window throttles (10 failures per minute each); a success clears both
buckets. A concurrency gate caps simultaneous bcrypt runs so a burst cannot
stall the single-threaded BFF.

In Basic mode (`AUTH_MODE=basic`) the environment credential is still checked
on every request: `OPENCHAT_USER` constant-time and the password against exactly
one source. That path never reads the account store.

Two environment password sources exist for bootstrap and Basic mode:

| `OPENCHAT_PASSWORD` | `OPENCHAT_PASSWORD_HASH` | Result |
| --- | --- | --- |
| set | empty | constant-time plaintext compare (Basic mode), or bcrypt bootstrap hash |
| empty | set | bcrypt compare (`$2a$`, `$2b$`, `$2y$`) |
| set | set | startup error: one source must win, and neither may silently |
| empty | empty | startup error: no credential at all |

The hash is validated at boot (prefix, cost 04–31, 60 characters), so a typo is
a boot failure rather than a login that can never succeed. Verification uses
`bcryptjs` (MIT, pure JavaScript, no postinstall or native toolchain), which
also reads hashes produced by other stacks — including the predecessor's
`$2a$14$…` value — without the plaintext. `AUTH_MODE=basic` still needs the
plaintext pair; a hash with basic auth is refused at boot.

## Docker Compose and the `$` in credentials

Compose interpolates `$` in `.env` values, so a hash written as
`$2b$12$abc…` arrives as `$2b$12` — the rest is read as an unset variable. The
symptom is not a boot error but every login failing. In a Compose `.env`, double
every `$` in `OPENCHAT_PASSWORD_HASH` (`$$2b$$12$$abc…`), and do the same for any
`OPENCHAT_PASSWORD` that contains `$`. The remote deploy's bootstrap
(`deploy/remote/env-bootstrap.sh`, [`20-remote-deploy.md`](20-remote-deploy.md))
does this while it writes the host `.env`; a Compose `.env` written by hand
needs the doubling done by hand. `deploy/swap.sh` does not touch the value — it
only passes `--env-file`. Outside Compose (systemd, a shell `export`) no
escaping is applied and the value must keep its single `$`. Boot validation
(`$2a$`/`$2b$`/`$2y$`, exactly 60 characters) means an over-escaped value fails
loudly instead of silently accepting no login.

## Rotation

- **Account password:** change it through `POST /api/auth/password` (the
  account route). It requires the current password, and the store writes the
  new hash and bumps that account's `sessionEpoch`, so only that account's
  other cookies are invalidated; the changing browser gets a fresh cookie.
  The environment value is not consulted again in session mode.
- **Environment password or hash:** replace it and restart. It is the
  bootstrap credential only: a fresh store seeds the first admin from it, an
  existing account is never rewritten. Use it for Basic mode, where it is the
  login credential on every request.
- **`OPENCHAT_ADMIN_EMAIL`:** names the bootstrap login identity. Changing it
  after the first boot does not rename the stored account.
- **Disable an account:** `disable` sets `disabledAt` and bumps the epoch; its
  cookies die on the next request.
- **Invalidate every session now:** rotate `SESSION_SECRET`. All cookies fail
  signature verification at once; no per-session store exists to purge.

## Header mode: the IdP is the login (#112)

With `AUTH_MODE=header` there is no password form anywhere. Caddy's
`forward_auth` gate on the chat origin runs Authentik first and copies the
identity, display and group headers; the BFF reads the identity only from
`AUTH_IDENTITY_HEADER`, which header mode accepts only as `x-authentik-uid`
(the name Caddy strips and copies; any other would be client-supplied), and
only when the DIRECT socket peer is exactly `AUTH_HEADER_TRUSTED_PROXY` - a
single host address (`/32` or `/128`), because only Caddy's direct address is
legitimate. `X-Forwarded-For` is never used to decide identity.
`X-Authentik-Uid` is a **stable hashed identifier** — the closest thing to the
Authentik sub that is on the wire. Username and email are display metadata;
they never key an account.

The gate covers the whole chat origin except `/healthz` (deploy probe),
`/internal/*` (refused with 404 at the edge), the public share paths and the
static shell (`/assets/*`, `/sw.js`, `/manifest.webmanifest`, `/icons/*`).
`/api/auth/me` stays gated - forward_auth must copy the identity header for it
- and the SPA skips the `/me` bootstrap on `/shared/*` instead, rendering the
share route signed out. `/api/info`, `/api/sessions` and `/api/events` stay
gated too: the share route mounts none of their providers.

The value is trimmed and bounded (256 bytes, no control bytes or commas) and
looked up by `AccountUser.externalId`. A missing value, an untrusted peer, a
disabled account or an unmapped identity all answer the same stable 401 code
`no_account_for_identity`. There is no cookie, no Basic fallback and no
password throttle in this mode: with no password there is no oracle to
throttle. The optional group signup below is the one throttled action (per
client address).

`POST /api/auth/invite/accept` takes `{token, email}` and binds the trusted
identity to the freshly created account. Optionally, a group claim can create
one (see below). `POST /api/auth/login` answers 404, and
`POST /api/auth/logout` returns the configured `AUTHENTIK_END_SESSION_URL` (the
Authentik invalidation flow: the proxy provider has no OIDC end-session
endpoint) that the SPA navigates to.
`/api/auth/me` carries
`authMode: "header"` so the UI hides the form; a 401 with the header-mode code
makes the SPA full-reload `/` once so the gate can re-authenticate.

A header-mode deployment needs `OPENCHAT_ADMIN_EXTERNAL_ID` in the host `.env`
(`env-bootstrap.sh` refuses to write or keep a header-mode file without it): the
bootstrap super-admin has no other way to be reached through the gate. On boot
the id is bound once to the `OPENCHAT_ADMIN_EMAIL` account, else to the single
enabled super-admin; a second boot is a no-op. An id already held by another
account, a different existing id or several candidate super-admins stop the boot
with a clear error instead of guessing. It is an explicit owner mapping, not JIT
provisioning.

### Group signup (#204)

`AUTH_SIGNUP_GROUP` (host `.env`, optional, empty by default) is a
comma-separated list of exact Authentik group names. Empty keeps onboarding
invite-only. The gate copies `X-Authentik-Groups` from the outpost; like every
`X-Authentik-*` header the client value is stripped before the gate, and the
BFF reads the copied one only when the DIRECT peer is the trusted proxy. The
value is bounded (8 KiB, 64 names, 128 characters each); malformed entries are
dropped.

When the uid has no account and one configured group matches exactly
(case-sensitive), the BFF creates ONE enabled account with role `user`,
`externalId` = the uid and a bcrypt digest of a random value nobody knows -
there is no password form that could use it. The login email is the trusted
`X-Authentik-Email` when it is one valid address and no account holds it;
otherwise it is deterministic:
`authentik-<16 hex of sha256(uid)>@authentik.invalid` (`.invalid` is reserved
by RFC 2606). An address belonging to another account is never reused. The
account is then mapped through the Hans provisioning seam best effort (a
failure does not undo the signup) and the runtime mirror runs. One audit line
records the account id and the matched group - never the uid header, the email
or the digest.

Creation is charged to the per-address login throttle (10 attempts per
minute), so a misconfigured proxy cannot spray accounts. Never created: when
the group is absent or unconfigured, when the peer is untrusted, when the uid
header is ambiguous, or when an account - even a DISABLED one - is already
bound to the uid. A disabled account stays disabled; signing in never
resurrects it. Group membership never grants a role: the account is `user`
until an admin promotes it.

Leaving the group does not delete the account: the hourly reconcile job
disables the Hans principal, and removing the OpenChat account stays manual
(a super-admin action). The node adapter lets such a request reach the app
before it buffers a body, so the middleware can provision it; every other
unauthenticated request keeps the pre-buffer 401.

### Rollback

Keep `OPENCHAT_PASSWORD` (or its hash), `SESSION_SECRET` and `COOKIE_SECURE` in
the host `.env` even while header mode runs. Order matters: **never remove the
gate while `AUTH_MODE=header`**. The BFF would keep trusting `X-Authentik-Uid`
from the direct peer while the strips that delete forged headers are gone, so
anyone who can reach the BFF could impersonate the owner. The safe sequence:

1. Set `AUTH_MODE=session` in the host `.env` and restart `bff`, keeping every
   password/session value. The BFF now ignores the identity header, so the gate
   in front of it is harmless; a double login (Authentik, then the app's
   password form) is expected and acceptable.
2. Verify that the session login works **through the gate**.
3. Only then reinstall the fragment without the gate (staged validate + reload;
   both site blocks and every handler stay, only the marked `forward_auth` and
   the identity strips go):

   ```bash
   sed "s/__OPENCHAT_DOMAIN__/$DOMAIN/g" deploy/remote/Caddyfile.openchat > /tmp/openchat.caddy
   bash deploy/remote/caddy.sh --install --fragment /tmp/openchat.caddy --no-gate
   ```

The password form and the app cookie return; `artifacts.` was never gated.
`caddy.sh --remove` is **not** the rollback: it removes the whole fragment,
including the artifact origin. A later `deploy.sh` renders the gate-less
fragment by itself while `.env` says `AUTH_MODE=session`. See
[`20-remote-deploy.md`](20-remote-deploy.md) for the cutover order.

## The edge is a gate, not the second login

Caddy terminates TLS and routes the app and the optional artifact host. In
session/basic modes it does not authenticate: the login form, the throttle, the
signed cookie and the bcrypt compare are the application's, so the same rules
hold behind a tunnel or a direct loopback port. In header mode the gate is the
only browser login and the BFF deliberately refuses every other credential.
