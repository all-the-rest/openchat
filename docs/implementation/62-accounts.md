# 62 — Account store and single-user bootstrap (#94, slice A)

Status: slice A of #94 (accounts, roles, per-user isolation). Owner decisions:
issue #94 comments of 2026-12-17 and 2026-12-18; design and threat model in
ADR 0011 (`docs/decisions/0011-bff-auth-sso-proxy.md`). Spec notes:
`docs/spec/07-settings-auth.md`.

Auth behaviour is **unchanged** in this slice: login still compares the
environment credential in `apps/server/src/auth.ts`, and nothing reads the
account store on the request path. Slice B wires login and sessions to it.

## Store

`apps/server/src/account-store.ts` owns one JSON file (`apps/server/src/account-bootstrap.ts`
holds the first-boot admin creation):

- Location: `WORKSPACE_DIR/chats/.accounts/accounts.json`, beside the push,
  Companion and pet stores (`.push`, `.companions`, `.pets`). `WORKSPACE_DIR`
  is the existing data-directory override; there is no separate path variable.
- Directory `0700`, file `0600`. Every write goes to a sibling
  `<file>.<pid>.<uuid>.tmp`, is `chmod`ed, then renamed over the record, so a
  crash can never leave a half-written store.
- Schema: `{ "version": 1, "users": [...], "invites": [...] }`. The version is
  checked exactly; an unknown version is a boot failure, not a reset.
- A **corrupt or unreadable** file throws `AccountStoreError`
  (`account_store_corrupt`). It is never silently replaced: starting empty
  would re-bootstrap a fresh super-admin and drop every account's password and
  session epoch. A missing file is the only "empty store" case.

`User` rows carry `id` (`u_<random>`), case-normalized unique `email`, a bcrypt
`passwordHash` (the store refuses anything that is not a bcrypt digest),
`role` (`super-admin|user`), optional `disabledAt`, numeric `sessionEpoch` and
`createdAt`/`updatedAt`. `Invite` rows carry `tokenHash` (sha256 of a 32-byte
base64url token), `role: "user"`, `expiresAt`, `createdBy` and optional
`usedAt`/`usedBy`. The raw invite token is returned once by
`createInvite()` and never stored.

The store API: `users`, `count`, `findById`, `findByEmail`, `createUser`,
`verifyPassword`, `bumpSessionEpoch`, `disable`, `createInvite`, `invites`,
`consumeInvite`. `consumeInvite` marks the invite used and creates its account
in one write, so a crash cannot spend a token without creating the user.

## Bootstrap

`apps/server/src/index.ts` (the process entry) creates the store and calls
`bootstrapAdminAccount()` before the server listens:

- When the store has **no users**, one `super-admin` is created from the
  environment credential: `OPENCHAT_ADMIN_EMAIL`, and
  `OPENCHAT_PASSWORD_HASH` when set, otherwise a bcrypt hash of
  `OPENCHAT_PASSWORD` (cost 12).
- When the store already has any user, nothing is written. A changed
  environment password, email or role on a later boot never overwrites the
  existing account's password, role or `sessionEpoch`.
- A corrupt store stops the boot here.

The bootstrap deliberately lives in the entry point, not in `createApp()`:
`createApp()` is also built by tests and embedded uses, which must never write
to a deployment's data directory. `createApp()` remains free of account
side effects until slice B needs the store for login.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENCHAT_ADMIN_EMAIL` | `${OPENCHAT_USER}@localhost` | Login email of the bootstrap super-admin. Normalized (trim + lower-case); a value that is not one address fails the boot. |

`OPENCHAT_USER` stays the current login username and is only used here to
derive the default email. An existing deployment can set
`OPENCHAT_ADMIN_EMAIL` explicitly; leaving it empty keeps the derived value.
`deploy/env.example`, `.env.example` and `deploy/remote/env-bootstrap.sh`
document the key.

## Security notes

- Only bcrypt digests reach the file; the environment plaintext is hashed in
  memory and never persisted or logged.
- Emails are normalized before uniqueness checks, so `Owner@Example.com` and
  `owner@example.com` are one account.
- `verifyPassword` answers `null` for a disabled account, and disabling bumps
  the epoch once. A stale session value (old epoch) is rejected by the caller in
  slice B.
- Invites are single-use and expire after 7 days by default; consuming an
  unknown, used or expired token throws a distinct error code.

## Not in this slice

Login/session rework, per-user signing keys, routes and UI, role gating, invite
delivery, and per-user data ownership (slices B–F). The env credential remains
the only login source.

## Tests

- `apps/server/test/account-store.test.ts`: `0600` mode, atomic write failure,
  corrupt/unknown-version file, email normalization and uniqueness, invite
  hash-only storage/single use/expiry/used-by, epoch bump and disable,
  bootstrap on first and second boot, no plaintext in the file.
- `apps/server/test/env-accounts.test.ts`: admin email derivation, explicit
  override, normalization and refusal of an invalid value.
