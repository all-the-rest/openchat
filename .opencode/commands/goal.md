---
description: Verify the preconditions and the completion condition, then continue the 3.0 security implementation
---

You are continuing the OpenChat 3.0.0 release work on this machine. First check
the preconditions below; if any fails, stop and report exactly what is missing.

Repository and branch:

!`git rev-parse --show-toplevel && git branch --show-current && git log --oneline -3`

Toolchain:

!`node --version && pnpm --version`

Tracker access:

!`gh auth status 2>&1 | head -5 && gh issue list --repo all-the-rest/openchat --state open --limit 15 --json number,title --jq '.[] | "#\(.number) \(.title)"'`

Release state (must stay untouched during implementation):

!`cat VERSION && git status --porcelain | head -20`

## Context

- Product: OpenChat, a self-hosted chat UI over OpenCode/Hans (pnpm
  workspaces; React + Vite + TypeScript web app; Node + Hono BFF; Hans as the
  chat backend).
- Branch: `fix/hans-v0.14.0`, based on `origin/main`. Release target: 3.0.0 -
  multi-user accounts with invite-only onboarding, Authentik header SSO on
  the chat origin, Hans v0.14.0. Production still runs 2.6.5; nothing from this
  branch is deployed.
- Architecture that must hold: `AUTH_MODE=header` in production with Caddy
  `forward_auth` against Authentik on the chat origin only; the BFF trusts
  identity headers only from the direct socket peer inside
  `AUTH_HEADER_TRUSTED_PROXY` (never `X-Forwarded-For`); accounts map on the
  hashed `X-Authentik-Uid` via `externalId` with no JIT creation;
  `session`/`basic` stay for rollback; the artifacts origin stays ungated.
- Hans history is never migrated. Multi-user isolation uses Hans's own user
  management: the owner keeps the existing `hans` identity (history stays
  visible), every other account gets its own Hans user. The SSO-header bridge
  stays off until a safe migration exists.
- Hard rules: clean room (no copying from the reference product); English for
  docs, code, identifiers and commits; every user-visible string through i18n
  (`en`, `de`); never deploy, tag, bump the version or touch `hans.db`; no
  `git checkout/restore/reset` of uncommitted work.

## Goal (completion condition)

The goal is reached only when ALL of the following hold:

1. Every open security ticket is closed: #187, #188, #189, #190, #193 and the
   feature #192. #186 (accessibility) is explicitly non-blocking. Each closed
   finding has a committed fix, a regression test for the failing case, and
   `Refs #<issue>` in the commit.
2. `pnpm run gates:fast` is green (lint, typecheck, test, build, python:check,
   ratchet 4/4) and `pnpm run deploy:test` reports `deploy tests: ok`.
3. A fresh review of the whole range against `origin/main` returns APPROVED
   (general, security, architecture); multi-user isolation is verified with
   two accounts: B cannot see A's sessions, events, push, memory, artifacts,
   documents, templates or memory index, and the owner's history stays
   visible.
4. The branch is pushed; nothing is deployed, tagged or version-bumped, and
   `hans.db` and chat history are untouched.
5. The final report lists per ticket: fixed/open, commit ids, gate output, and
   anything that still needs an owner decision.

Then stop: the deployment happens on the original machine (version bump to
3.0.0, `deploy/remote/deploy.sh --domain all-the.rest --tag v3.0.0
--expect-version 3.0.0`, VPS verification).

## Work

Work the tickets in order (#187, #188, #189, #190, #193, #192), one logical
block at a time. Each ticket contains `file:line` evidence. For every block:
implement the fix with a regression test, run both gates, commit with
`Refs #<issue>`, and push the branch. Continue with the next block.
