---
description: Check the handover preconditions and the goal/completion condition for the 3.0 security implementation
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
   two accounts.
4. The branch is pushed; nothing is deployed, tagged or version-bumped, and
   `hans.db` and chat history are untouched.
5. The final report lists per ticket: fixed/open, commit ids, gate output, and
   anything that still needs an owner decision.

Then stop: the deployment happens on the original machine (version bump to
3.0.0, `deploy/remote/deploy.sh --tag v3.0.0 --expect-version 3.0.0`, VPS
verification).

Start by reading `docs/handover/30-implementation-handover.md`, then work the
tickets in order (#187, #188, #189, #190, #193, #192), one logical block at a
time: implement, run both gates, commit, push.
