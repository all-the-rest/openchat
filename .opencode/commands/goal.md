---
description: Continue the 3.0 security implementation
---

Check the preconditions first; if one fails, stop and report it.

Branch: !`git branch --show-current && git log --oneline -1`
Toolchain: !`node --version && pnpm --version`
Tracker: !`gh auth status 2>&1 | head -3`
Release state (do not change): !`cat VERSION`

## Goal

Finish the 3.0.0 security work on `fix/hans-v0.14.0`: close #187, #188, #189,
#190, #193 and #192 (#186 is non-blocking), each with a fix, a regression test
and `Refs #<issue>`.

Done when `pnpm run gates:fast` is green (ratchet 4/4) and `pnpm run
deploy:test` is ok, a fresh review of `origin/main...HEAD` is approved,
two-account isolation is verified, and the branch is pushed - with nothing
deployed, tagged or version-bumped, and `hans.db` untouched.

Rules: no deploy, tag or version bump; no `hans.db`; no checkout/restore/reset;
English docs and commits; every UI string through i18n (en, de).

Work the tickets in order, one block at a time: implement, run both gates,
commit, push.
