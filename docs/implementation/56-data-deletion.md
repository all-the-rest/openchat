# 56 — Delete-all-data flow (#109)

Status: shipped on issue #109, the one funded follow-up split out of #78
(owner decision 2026-12-17). #78 is closed as shipped; every other deferral in
doc 42 stays declined unless a host reports it. Refs #109.

Contracts: `deleteAllDataRequestSchema`, `DeleteAllDataResponse`,
`DELETE_ALL_DATA_AREAS` (`packages/contracts/src/deletion.ts`). Route:
`POST /api/data/delete`. UI: the destructive section of `/settings/data`
(`apps/web/src/settings/DataDeletionSection.tsx`).

## Request and response

The request body is strict: exactly `{ "confirm": "DELETE" }`. A missing or
wrong token, an extra field, a non-object body or invalid JSON is refused with
400; no area is touched and no throttle budget is consumed. Authentication is
required (401 without a principal). Two accepted attempts per client address in
a 60-second window are allowed; further attempts get 429 with `Retry-After`.

The answer always carries the same shape:

```json
{
  "ok": true,
  "partial": false,
  "deleted": {
    "sessions": 2, "schedules": 1, "companions": 1, "pets": 1, "chatFiles": 2,
    "artifacts": 1, "memory": true, "push": 1
  },
  "failed": []
}
```

Counts are confirmed removals, zero when nothing was found. `memory` is a
boolean because facts, audit log and index are wiped as one unit; `false`
means the wipe was not fully completed (the three files are renamed
independently) and a retry removes the rest. `failed`
holds stable area codes; `ok` is false and the status is 207 when any area
failed, otherwise the status is 200. No id, path, prompt, fact, subscription key
or error text from a store is echoed. One fixed audit line,
`delete-all-data completed`, is emitted to the boot/warning sink without counts
or content.

## Deletion order

The order is fixed and documented so a partial cascade is predictable:

1. **Sessions, then schedules within each session.** `backend.listSchedules`
   is called before `backend.deleteSession` because some hosts do not cascade
   schedules; `not_found` means the host already removed one and is not a
   failure. Each session is handled independently, and the BFF forgets its
   server-owned turn state for every session id whether the delete succeeded or
   the host reported it already gone. Companion sessions are ordinary sessions
   here and are deleted in this step.
2. **Companion records** (`companions.clearUser(user)`): BFF records only,
   keyed by the authenticated principal.
2b. **Pet records and sheets** (`pets.clearUser(user)`, #89): one principal's
   records plus its whole sheet directory, including orphans.
3. **Chat working files** (`chatFiles.deleteAll()`): every safe session
   directory under `WORKSPACE_DIR/chats`, including its files and `index.json`.
   The bookkeeping directories `.companions`, `.pets`, `.push` and `.usage` are
   deliberately kept: the first three were cleared by their own stores in steps
   two, 2b and six, and `.usage` is fallback accounting history, not chat
   content.
   Any other dot-prefixed or unsafe name is skipped as well.
4. **Artifacts** (`artifacts.deleteAll()`): one whole content-addressed
   directory is the atomic unit. A directory is renamed to a hidden quarantine
   name and then removed; a failed removal is renamed back so the surface never
   shows metadata without bytes or the reverse. Stops at the first failure and
   reports the directories already removed.
5. **Memory** (`memory.wipe()`): facts, audit log and index are each rewritten
   to empty content through the existing temp-file-and-rename path, in that
   order. The operation is bounded by the new empty content and never reads the
   old files; the next write recreates what it needs.
6. **Push** (`push.clearUser(user)`): that principal's subscriptions and
   preferences, plus the other keys of the same human after the one-time
   principal merge: in session mode the merge target clears its legacy keys;
   in Basic mode the caller is one legacy key and clears the target and every
   legacy key of the same human. Other accounts' rows are untouched, and a row
   that exists under several keys is counted once.

If one area fails, the remaining areas are still attempted. There is no
transaction or rollback across areas: the report describes what actually
happened, not an intended end state.

## What is not deleted

- **Hans database rows outside OpenChat.** The BFF deletes sessions and
  schedules through its backend port; it has no access to the wider Hans
  database, its accounts or unrelated projects.
- **Browser-local state.** Drafts, queued composer text, theme, locale, motion,
  model/agent defaults and other `localStorage` settings stay in the browser.
  The UI tells the user to reload so the app rebuilds from the cleared server
  state; clearing the browser's own storage is a separate, user-owned action.
- **Host configuration and credentials.** Provider keys, MCP app connections,
  custom rules and instructions, the Code host surface and the host-wide model
  default are configuration, not BFF-owned user data.
- **Fallback usage counters** under `chats/.usage` (see step 3).
- **Other users' keyed data.** Companion records and push rows are filtered by
  the authenticated principal; on a single-user deployment the global stores
  (sessions, artifacts, chat files, memory) hold one owner's data.
- **Signed artifact URLs already minted** in an open page. They expire on their
  own TTL; deleting the stored bytes is what removes the data.

## Partial-failure recovery

A 207 lists the area codes that did not complete and the confirmed counts for
the rest. The instance remains usable: authentication, session listing and
other routes keep working. Retry the same confirmed request after the cause
(e.g. a full disk or an unavailable host) is resolved; already-completed areas
are then no-ops, so a retry is safe and idempotent in effect. Because there is
no rollback, anything already deleted must be restored from a backup if the
user needs it — which is why the UI shows the backup reminder and the export
links before the confirmation is enabled. The fixed audit line never records
which area failed; the response is the honest source for that.

## Ownership note (#94)

The route accepts any authenticated account and scopes per-user stores to that
principal. Session mode authenticates as the account id, Basic mode as
`OPENCHAT_USER`, and the one-time principal merge means one human may own rows
under several keys. The blast radius follows that: a merged row is deleted
under every key of the family (the target and its legacy keys), which is
exactly the rollback copy, so a later Basic-mode boot finds the data gone too.
Other accounts' rows are never touched.

Since slice D the cascade itself is role-aware. A super-admin (and Basic mode,
which has one owner credential and no account) runs the full cascade,
including the deployment-wide artifacts and memory stores. A regular account
deletes only its own rows: sessions as the host scopes them, the chat-file
directories of those sessions, push subscriptions and preferences, Companion
records and pets. Artifacts and memory have no per-user attribution yet (that
lands with #74C and slice F), so they are reported in the response's `skipped`
list instead of being cleared - a member's delete-all can never destroy
another account's data. The UI shows the skipped areas with the administrator
as their owner.

## Files and tests

- `packages/contracts/src/deletion.ts`, `packages/contracts/src/index.ts`
- `apps/server/src/data-deletion-route.ts`, `apps/server/src/app.ts`,
  `apps/server/src/routes.ts`
- Store operations: `memory-files.ts`, `memory-store.ts`, `artifacts-store.ts`,
  `chat-files-store.ts`, `push-store.ts`, `companion-store.ts`
- Web: `api/client.ts`, `settings/DataSettings.tsx`,
  `settings/DataDeletionSection.tsx`, `i18n/messages/dataDeletion.ts`, both
  locale catalogs
- Tests: `apps/server/test/data-deletion-route.test.ts`,
  `apps/server/test/data-deletion-stores.test.ts`,
  `apps/web/test/settings-data-deletion.test.tsx`
