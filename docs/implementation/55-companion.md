# 55 — Companion backend (#69)

Status: implemented on branch `feat/69-companion-backend` (uncommitted when this
page was written). Owner decisions: issue #69 comments of 2026-12-17, including
the same-day correction. Spec: `docs/spec/02-information-architecture.md`
§"Companion (always-on agent) surface", `docs/spec/06-agents-tasks.md`
§"Companion lifecycle", `docs/spec/07-settings-auth.md`. Store/route style
mirrors `docs/implementation/54-web-push.md`.

This wave is **backend only**. There is no sidebar entry, `/agent/:agentId`
route, profile popover, pet picker or settings page yet.

## Decisions carried into code

- **Option A:** the BFF owns one record per Companion and each record pins one
  long-lived Hans session. No new Hans API and no first-class Companion agent
  kind are assumed.
- **Multiple Companions per user** are supported; each is created with its own
  record, system prompt text and session. The per-Companion prompt text is
  stored but not yet injected into the host.
- **Built-in agent:** `general` by default; `agentID` can be supplied at create
  time. It is the same agent id other chats may use, so agent-scoped
  instructions are shared until a dedicated agent/prompt layer exists.
- **Pause/resume** uses the existing session `pauseSession`/`resumeSession`.
- **No restart button.** Always-on auto-resume after an interrupt is a later
  wave; there is no restart route here.
- **Freeze** pauses the Companion session and its active schedules without
  deleting anything. **Delete** destroys the Companion session and its record.
- Profile, pet selection and pet storage stay BFF-side in wave 1; the pet field
  is stored metadata only.

## Record and storage

`packages/contracts/src/companion.ts` exports `Companion` (`id`, `agentID`,
`sessionID`, `displayName`, optional `petID`, `systemPrompt`,
`frozenScheduleIDs`, ISO `createdAt`/`updatedAt`), `CompanionListResponse`,
`DEFAULT_COMPANION_AGENT_ID`, and strict zod request shapes:

- `companionCreateSchema`: `displayName` 1..80 required; `agentID` 1..64,
  `petID` 1..64 and `systemPrompt` ≤ 8000 optional; unknown keys rejected.
- `companionUpdateSchema`: `displayName`/`petID`/`systemPrompt`, at least one
  present; unknown keys rejected.

`apps/server/src/companion-store.ts` keeps `chats/.companions/companions.json`
in the BFF workspace: one 0600 atomic JSON file, per-user arrays, cap 20 per
user, corrupt file starts empty, and `persist(next)` runs before the in-memory
assignment as in `push-store.ts`. CRUD is `list`/`get`/`create`/`update`/
`remove`; reads return defensive copies. Hitting the cap throws
`CompanionStoreFullError`.

## Routes

`apps/server/src/companion-routes.ts` is registered beside the push routes in
`routes.ts`; all paths sit behind the existing `/api/*` guard and refuse a
missing principal with 401. Another user's id is always the same fixed 404, so
existence is not revealed across accounts.

| Route | Behaviour |
| --- | --- |
| `GET /api/companions` | `{ companions }` for the caller only |
| `POST /api/companions` | validate; `createSession({ title: displayName, directory: workspace, agent: agentID ?? "general" })`; store the id; 201 |
| `GET /api/companions/:id` | one owned record or 404 |
| `PATCH /api/companions/:id` | rename the session first when `displayName` actually changes, then update the record |
| `DELETE /api/companions/:id` | delete the session; a `not_found` session still removes the record; other host errors keep the record and map via `app.onError` |
| `POST /api/companions/:id/pause`, `/resume` | existing session pause/resume; `{ ok: true }` |
| `POST /api/companions/:id/freeze` | pause the session, pause each `status: "active"` schedule of it, store their ids |
| `POST /api/companions/:id/unfreeze` | resume exactly the recorded ids (ignore `not_found`), clear the list, then resume the session |

If the per-user cap refuses the record after `createSession`, the new session
is deleted best-effort and the request answers 409 `companion_limit`; a genuine
store write failure deletes it too and answers 500. No unreachable long-lived
session is left behind. `BackendError`s from pause/rename/schedule calls keep their usual
status mapping (404/409/400/501/502). The port requires `directory` on
`createSession`, so the BFF passes `config.WORKSPACE_DIR` — the brief's call
shape otherwise stays the same.

## Freeze semantics

Freeze is a reversible stop, not a delete: the session is paused, active
schedules of that session are paused through `listSchedules` +
`pauseSchedule`, and only their ids are recorded in `frozenScheduleIDs`
(union with any ids already frozen). Already-paused and finished schedules are
not touched. Unfreeze resumes **only** those recorded ids (schedules deleted
while frozen are ignored on `not_found`), clears the list and then resumes the
session; it starts no new schedules and auto-resumes nothing beyond the
recorded ids.

If the store write after pausing fails, the session and the paused schedules
stay paused without recorded ids. That partial-state window is accepted and
tested, not silently swallowed: the owner recovers with `/resume` and
`/tasks`.

## Tests

- `packages/contracts/test/companion-schema.test.ts`: bounds, required fields,
  at-least-one update field and unknown-key rejection.
- `apps/server/test/companion-store.test.ts`: CRUD, defensive copies, 0600
  atomic file, reload, corrupt-file recovery, per-user cap, failed write.
- `apps/server/test/companion-routes.test.ts`: auth, create defaults/explicit
  agent, validation, cap-409 and store-failure cascade, rename-first patch,
  delete cascade including `not_found`, pause/resume, freeze/unfreeze with
  schedules (idempotent double freeze, mid-freeze host failure) and fixed-404
  owner scoping (two app instances sharing one store).

## Explicitly later waves

- UI: sidebar entry under New chat, `/agent/:agentId` conversation header,
  profile popover, customise dialog, pet picker and settings pets management.
- Always-on auto-resume after an involuntary interrupt; deliberate stop means
  destroying the Companion. No restart button in v1.
- Per-Companion prompt layer: stored `systemPrompt` is not injected anywhere;
  using it needs a Hans custom agent or a BFF-held prompt layer.
- Memory ownership: identifying a Companion's own notes and their delete
  semantics.
- Delete cascade for Companion-owned memory and pets: wave 1 deletes the
  session and its BFF record only; schedules are left in place (freeze pauses
  them). External changes are never undone.
- Pet storage/validation and the sprite rendering engine (#89).
