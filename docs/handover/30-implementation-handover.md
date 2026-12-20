# Handover: finish the 3.0 security implementation on another machine

This document is the handover prompt for the next agent. Paste the prompt below,
then run `/goal` (`.opencode/commands/goal.md`) once the repository is present -
it checks the preconditions and restates the completion condition.

## Prompt to paste

> You continue the OpenChat 3.0.0 release work in this repository. Read
> `docs/handover/30-implementation-handover.md` completely, then run the
> `/goal` command to verify the preconditions and the completion condition. Work only on the open security
> tickets listed there, never deploy, never tag, never touch `hans.db`.
> After each logical block run `pnpm run gates:fast` and `pnpm run deploy:test`,
> commit with `Refs #<issue>`, and push the branch. Report per ticket what is
> fixed and what is open. The deployment is resumed on the other machine only
> after this work is merged.

## Where we are

- Product: OpenChat, a self-hosted chat UI over OpenCode/Hans.
- Branch: `fix/hans-v0.14.0`, based on `origin/main` (`b30a80d`).
- Release target: **3.0.0** (multi-user, invite onboarding, Authentik header
  SSO on the chat origin, Hans v0.14.0). `VERSION` is still `2.6.5`; the bump is
  a separate release step and must not happen here.
- Production still runs 2.6.5 on the VPS. Nothing from this branch is deployed.
- The visual UI was already reviewed; accessibility leftovers are in #186.

## Hard rules (from AGENTS.md and the release session)

- Clean room: never copy from the reference product. Document observable
  behaviour only.
- English for docs, code, identifiers and commits. Every user-visible string
  goes through i18n (`en`, `de`).
- Implementation agents do not commit or push? No - on this handover machine
  the owner wants commits and pushes per block. But never deploy, never tag,
  never bump the version, never modify `hans.db` or chat history.
- Gates before every commit: `pnpm run gates:fast` (lint, typecheck, test,
  build, python:check, ratchet) and `pnpm run deploy:test` for deploy changes.
- Keep the working tree's uncommitted work: no `git checkout/restore/reset`.

## Architecture decisions that must hold

- `AUTH_MODE=header` in production: Caddy `forward_auth` against Authentik on
  the chat origin only; the BFF trusts identity headers only from the direct
  socket peer inside `AUTH_HEADER_TRUSTED_PROXY` (never `X-Forwarded-For`).
- Account mapping keys on the stable hashed `X-Authentik-Uid` via
  `externalId`; no JIT account creation; onboarding is invite-only.
- `session`/`basic` remain for rollback. Safe rollback order: set
  `AUTH_MODE=session`, restart BFF, verify login through the gate, then
  `caddy.sh --install --no-gate`.
- Artifacts origin stays ungated.
- Hans history is never migrated; the SSO-header bridge stays off until a
  safe procedure exists. Multi-user isolation must therefore work with
  Hans's own user management.
- The owner's admin external id is
  `369248c2de2379f00fad2c09b6574ae8d3f142720502d60a0b2eb239222a9ffc`.

## Open tickets (source of truth)

Umbrella: #191. Work these in this order:

1. **#187 multi-account isolation** (largest): per-account Hans identity
   using Hans multi-user management, owner scoping in the memory, artifact and
   document stores, principal-aware internal sidecar routes, admin mutation
   queue actor revalidation, SSE/push revocation on disable, shared Google
   grant, legacy import trust.
2. **#188 edge/deploy hardening**: `AUTH_MODE` parsing in `render-caddy.sh`
   (fail closed toward the gate), deploy ordering (gate before a header-mode
   BFF), trusted-proxy host prefix, `AUTH_IDENTITY_HEADER` must match Caddy's
   strip/copy set, seeder proxy validation, action SHA pinning, Google token
   files out of the build context, CSP.
3. **#189 BFF hardening**: push SSRF, `/models` memory, share-store wiring,
   bcrypt 72-byte limit, account-store lstat, log identities, secret minimum
   lengths, invite throttle separation.
4. **#190 web client**: artifact sandbox egress, sign-out, draft storage,
   email preview fetches, Mermaid remote images.
5. **#193 documents service**: Jinja sandbox escape, LibreOffice env leak,
   ZIP bomb.
6. **#192 feature**: inline images in chats (SVG via `<img>` only).
7. **#186 accessibility**: non-blocking, first bugfix release.

Each ticket contains `file:line` evidence. A finding counts as closed only
when the fix is committed, the gates are green and the failing case is covered
by a test.

## Already done in this branch (do not redo)

- Hans v0.14.0 pin and auth rate budget; invite onboarding + Hans
  provisioning; Authentik header SSO; four review rounds (Caddy route
  ordering verified with `caddy adapt`, rollback order, admin binding,
  externalId validator, invite hash ordering, a11y fixes).
- See `git log origin/main..HEAD`.

## When the implementation is done

Do not deploy. Report back:

- Tickets fixed/open with commit ids.
- `gates:fast` and `deploy:test` output (ratchet lines).
- Anything that still needs an owner decision.

The owner then resumes deployment on the original machine with
`deploy/remote/deploy.sh --tag v3.0.0 --expect-version 3.0.0
--admin-external-id 369248c2…ffc` after the version bump and release.
