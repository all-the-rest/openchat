# 55 — Companion backend (#69)

Status: implemented on branch `feat/69-companion-backend` (uncommitted when this
page was written). Owner decisions: issue #69 comments of 2026-12-17, including
the same-day correction. Spec: `docs/spec/02-information-architecture.md`
§"Companion (always-on agent) surface", `docs/spec/06-agents-tasks.md`
§"Companion lifecycle", `docs/spec/07-settings-auth.md`. Store/route style
mirrors `docs/implementation/54-web-push.md`.

Wave 1 was **backend only**: records, routes and lifecycle. Wave 2 (this page's
"Wave 2" section) adds the first honest UI — sidebar rows, the conversation
route, creation and a lifecycle profile menu. Pet customisation, upload, the
prompt layer, auto-resume and memory ownership remain later waves.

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

## Wave 2 — first honest UI (#69)

Shipped on `feat/69-companion-ui`. The web client uses the wave-1 contracts; no
contract, route or port was changed. All strings are i18n `en`/`de` in the
flat `companion.*` catalogue; compiled catalogs were regenerated with
`pnpm --filter @openchat/web run i18n:extract` → German PO entries →
`i18n:compile`.

| Seat | Files | Behaviour |
| --- | --- | --- |
| API client | `apps/web/src/api/companions.ts`, spread into `apps/web/src/api/client.ts` | `list/get/create/update/deleteCompanion` plus `pause/resume/freeze/unfreezeCompanion`; ids encoded as path segments; freeze/unfreeze return the updated record, pause/resume/delete return `{ ok: true }`. Split endpoint module keeps `client.ts` under the 400-line ceiling |
| Shared store | `apps/web/src/companion/useCompanions.ts` | One module store shared by the sidebar and route (`useSyncExternalStore`): one fetch on first mount, honest `loading`/`failed`, explicit `reload`, and a re-read after writes. No optimistic rows. No provider was added, so the shipped shell and its tests are untouched |
| Sidebar | `apps/web/src/companion/CompanionEntry.tsx`, `apps/web/src/chat/SessionSidebar.tsx` | A labelled `<nav>` directly below New chat with one `PetSprite` row (26 px) + display name per Companion; `NavLink` marks only the open Companion active; a profile trigger with `aria-controls` opens the menu, which closes on outside pointerdown (never mid-request) and returns focus on cancel. Empty inventory shows one create row and no fake conversation; failed read shows a Retry. Regular session rows (including search hits) exclude every Companion `sessionID` through the same shared store, so each conversation appears once |
| Create | `apps/web/src/companion/CompanionCreateDialog.tsx` | Required name trimmed and bounded to 1..80, optional agent `<select>` from the existing `api.agents()` catalogue, pending state, inline validation/API errors (including 409 `companion_limit`), no optimistic row, focus returned to the trigger |
| Profile | `apps/web/src/companion/CompanionProfile.tsx` | Pet tile, conversation name, real pause badge from `useSessions`, frozen badge from recorded schedule ids, Pause/Resume, Freeze/Unfreeze, and a destructive delete confirmation naming the conversation and the frozen-automation count. No restart button, no guessed state; failed actions report the error and change nothing. Deleting the open Companion returns to `/` |
| Route | `apps/web/src/companion/CompanionPage.tsx`, `apps/web/src/App.tsx`, `apps/web/src/pages/ChatPage.tsx`, `apps/web/src/chat/ChatMenuSlot.tsx` | `/agent/:companionId` is lazy inside the protected shell; the wrapper resolves the BFF record (loading / failed+retry / not-found are honest states) and renders the existing `ChatPage` with `sessionID={companion.sessionID}` and `sessionActions="companion"`. Ordinary chats keep the default `"session"` mode. `ChatPage` takes two optional props (id defaults to the route param); the session menu moved to its own chunk slot; no chat logic was copied |
| Sprite mapping | `apps/web/src/companion/pet-state.ts` | Pure `companionPetState` maps only the one signal a shipped component feeds: session `paused` → waiting, otherwise idle. The remaining atlas states (running, approval wait, failed, one-shot jump) stay idle until a component supplies them; unknown fields are ignored, never guessed |

### Wave-2 decisions and deviations

- **Cap:** the BFF's per-user cap (default 20) is not in the contract. The
  create action mirrors the default locally and the BFF remains authoritative:
  a lower configured cap answers 409 `companion_limit`, shown inline. Hiding
  the action at the mirrored cap avoids a doomed request; no capability is
  claimed. Report to the orchestrator as a contract gap if a fetched cap is
  wanted later.
- **Delete copy:** the spec's pinned `companion.delete.body` says the delete
  removes own notes and schedules. Wave 1 deletes only the BFF record and the
  session; schedules are left in place (freeze pauses them) and memory ownership
  is unsolved. The wave-2 copy therefore names the conversation and the frozen
  automations, states that automations stay, that own notes are **not** deleted
  yet, and that external changes are not undone. The spec text must not be
  shipped as-is because it would promise effects that do not happen.
- **Externally managed chat:** `sessionActions="companion"` suppresses the
  reused `ChatPage`'s session menu (rename/pin/archive/delete/pause/export).
  Acting on the raw `companion.sessionID` through `useSessions()` would bypass
  the BFF record — deleting would leave a dangling Companion and archiving
  would hide the thread while the row stayed. All lifecycle stays in
  `CompanionProfile`; a test proves the Companion route offers no destructive
  session action. Ordinary session rows and search hits are filtered by the
  same Companion `sessionID` set, using the shared store (no second fetch).
  **Other session pickers (command palette, search sources, `/tasks`
  destinations) still list Companion sessions** until the server tags them.
- **Profile location:** the lifecycle menu opens from the sidebar row; wave 4
  also opens the same profile from the Companion header cluster (see below).
- **Pet art:** rows and the profile tile render the shipped default sheet
  (`/pets/cat-spritesheet.png`, #89). There is no per-Companion `petID`
  resolution, upload, picker or edit affordance yet.
- **E2E:** not added. The Playwright fake stack has no Companion fixtures or
  seeded records; wiring them would require new scenario plumbing beyond this
  wave. Component/route tests cover rows, active marking, validation, pending,
  errors, lifecycle calls, delete confirmation, the wrapper's session routing
  and the shell insertion; the full Vitest web suite is green.

### Wave-2 tests

`test/companion-api.test.ts`, `test/companion-pet-state.test.ts`,
`test/companion-entry.test.tsx`, `test/companion-create-dialog.test.tsx`,
`test/companion-profile.test.tsx`, `test/companion-page.test.tsx`,
`test/companion-chat-actions.test.tsx`, plus the extended
`test/app-shell.test.tsx`.

## Wave 3 — pet selection (#89 slice C)

The profile's pet tile and name button open one `PetSelectionDialog`
(`apps/web/src/companion/PetSelectionDialog.tsx`): title + close in the header, a
`Save` that appears only after a committed change, a non-interactive preview, a
bounded nickname box, the preset grid and the owner's pet grid. A tile previews
immediately and marks selection with a ring (no layout shift); closing discards
the draft. Save sends the changed fields (`petID`, `petNickname`) through
`PATCH /api/companions/:id`; the shared store replaces the row on success, and a
failure keeps the dialog open with an inline error and no state change.

Companion rows and the profile tile resolve their sheet through
`sheetForPet`/`spriteVersionForPet` (`pet-state.ts`): the stored `petID` maps to
the owner's BFF sheet, while unset, preset, unknown and foreign ids fall back to
the shipped cat and never request another account's sheet. `petNickname` is a
new optional `Companion` field (contract + update schema only, 0..80, empty
clears it), kept separate from `displayName`; the store validates it on reload.

The create action opens no form: it closes the dialog, writes the seed prompt
to the Companion session's draft and publishes a one-shot fill
(`apps/web/src/chat/composerFill.ts`) that the mounted `ChatComposerDock` hands
to the existing `Composer.fillRequest`. Nothing is sent; an unmounted composer
shows the stored draft when it opens.

## Wave 4 - Companion header cluster (#69)

The Companion conversation route now owns its header instead of the generic
session header. `ChatPage` takes one optional `header` slot; `CompanionPage`
passes `CompanionHeader`, and ordinary chats keep their existing header. The
reused chat body is unchanged. On the Companion route the pinned header also
replaces the files/side-panel toggle, context meter, completion pickers and
subagent status; those stay on ordinary chats.

- **Centred profile trigger:** pet glyph + truncated display name in the middle
  seat, opening the shipped `CompanionProfile` (no second popover
  implementation) with `align="center"` and `headerMode`. `Escape` closes it,
  focus returns to the trigger, and arrow keys walk its controls. The trigger
  marker keeps a click on the trigger from closing and immediately reopening.
- **Four named icon actions** (36 px desktop, 44 px coarse target): call,
  activity, customise, more. Call and activity have no backend and render
  `aria-disabled` with an `aria-describedby` explanation instead of hidden or
  dead-looking controls; they stay focusable so the reason is announced.
- **Customise** opens the shipped `PetSelectionDialog` - the one customisation
  surface, now with several triggers.
- **Activity** is disabled with its reason: the activity drawer is a later wave
  (#72/#75).
- **More menu:** open browser (disabled, no browser pane), Companion profile,
  and pause/resume through the BFF. Restart is omitted per the owner decision
  (always-on continues automatically); delete stays in the profile
  confirmation.
- **Profile popover extras** (header only): call, channel and browser rows,
  each disabled with its reason and naming the Companion's browser. No
  last-active line: no backend reports activity time (`updatedAt` is a write
  time). The pet tile carries the pencil edit badge.
- **Narrow widths:** at `sm` and up both side seats reserve the action
  cluster's width, so the trigger is truly centred and the icons cannot
  overlap it. Below `sm` the trigger takes the first column, truncates, and the
  actions stay in the second column - at 320 px a centred trigger and four
  coarse-pointer targets cannot coexist.

## Wave 5 — status helper line, onboarding and E2E (#69)

Status: implemented on `main` in 3900bc9 (review fixes follow it). All new
strings are i18n `en`/`de` in the flat `companion.*` catalogue; the compiled
catalogs were regenerated with `i18n:extract` → German PO entries →
`i18n:compile` (`i18n:check`: 2 catalogs in parity, 1578 messages).

| Seat | Files | Behaviour |
| --- | --- | --- |
| Status derivation | `apps/web/src/companion/companion-status.ts` | Pure `companionStatus`: a pending approval request → `waiting` (most actionable, wins over pause), `session.paused` → `paused`, a listed non-paused session with a loaded approvals queue → `active`, and nothing (the line is omitted) while any signal is unknown. Dot classes follow the shipped tool-card status-dot pattern |
| Helper line | `apps/web/src/companion/CompanionStatusLine.tsx`, `CompanionEntry.tsx` | Each sidebar row renders the pet, the name and a dot + localised state. Signals come from `useSessions` and the shared `usePendingApprovals` store the approvals badge already polls, so there is no second fetch. Unknown state renders no line, never a guessed "active" |
| Pet signals | `apps/web/src/companion/pet-state.ts` | `PetSignals` gains `waitingForInput`; it and `paused` map to the waiting sprite. Neither signal proves a run is in flight, so running/error rows stay untouched |
| Onboarding | `apps/web/src/companion/CompanionOnboarding.tsx`, `CompanionEntry.tsx` | The empty inventory shows a first-run card beside the existing create action (never auto-opens). Steps: intro → name/appearance → optional apps → first conversation; every step is skippable, "Skip setup" jumps to the last step, and the last step creates the Companion with the default `companion.name` or the trimmed typed name and opens `/agent/:id`. Failure keeps the dialog open with an inline error and adds no row |
| E2E | `apps/web/e2e/companion.spec.ts` | Fake-backend coverage: the three helper-line states driven through the real BFF (pause route + seeded permission), a Companion session listed once, `/agent/:id` surviving a reload with its profile opening/closing, and onboarding both skipped end to end and with a typed name |

### Wave-5 decisions and deviations

- **Onboarding entry:** the card is shown exactly while the inventory is empty
  and does not persist a "done" flag. Creating a Companion hides it naturally;
  no hidden state can suppress a genuine first run. It never opens by itself.
- **Appearance:** the name step previews the shipped default pet and says it can
  be changed later. Pet selection requires an existing record (`PATCH`), so it
  stays in the profile's selection dialog.
- **Apps step:** an entry point only. It renders the link to `/apps` when
  `/api/info` reports the app surface (the same `apps.available` gate as the
  sidebar entry) and is otherwise absent, not a dead control.
- **Computer step omitted:** the issue allows the entry point only where the
  workspace/computer slice lands, and this build has no computer-association
  surface. The step is left out rather than faked.
- **No suggested responsibilities:** the intro shows none. Suggestions may only
  come from context the owner has enabled (spec 02 landing rule) and the flow
  is exposed no such context.
- **Sharing the approvals store:** the helper line adds no poller of its own;
  the sidebar badge's store is already mounted in the same tree.

### Remaining against the issue's acceptance

- **Entry hidden when the surface is unsupported, and the hidden-state
  redirect:** no always-on capability descriptor exists on `ChatBackend` or in
  `/api/info` (the #64 named gap), so there is nothing honest to gate on yet.
  Inventing a flag would claim a capability decision the backend has not made.
- **Rename propagation:** the profile has no Companion rename affordance yet
  (only the pet nickname is editable); the BFF `PATCH` rename is covered by the
  server tests. Not part of this wave.

## Explicitly later waves

- Pet customisation beyond the selection dialog: the full customisation surface
  behind the header customise button (which opens the shipped selection dialog),
  the own-pet grid on the settings page and the pet-creation skill (#89 slices
  B/C ship the dialog and `/settings/pets`; the skill is slice D).
- Always-on auto-resume after an interrupt; deliberate stop still means
  destroying the Companion. No restart button in v1.
- Per-Companion prompt layer: stored `systemPrompt` is not injected anywhere;
  using it needs a Hans custom agent or a BFF-held prompt layer.
- Memory ownership: identifying a Companion's own notes and their delete
  semantics.
- Companion-owned automation overview and delete cascade for Companion-owned
  memory and pets: wave 1 deletes the session and its BFF record only; schedules
  are left in place (freeze pauses them). External changes are never undone.
- A server-side Companion tag on the session record so every session picker
  (palette, search, task destinations) can exclude it without a client-side
  list intersection.
- Wire live run/error/success signals into the Companion pet and expand
  `pet-state.ts` beyond pause and pending input (both wired in wave 5). No
  shipped signal proves a run in flight or a failure yet.
- Activity drawer, browser pane and narrow-width parity surfaces (#72/#75).
