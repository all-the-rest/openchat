# 51 — Subagent runs in the chat (#93)

Status: 2026-12-16. Issue #93 (part of the agent/tasks epic).
Spec: `06-agents-tasks.md`. Builds on the parent/child session grouping in
`31-subagent-sessions.md`.

## What ships

| Surface | Behavior |
| --- | --- |
| Transcript rows | One collapsible row per subagent job linked to the current chat (`SubagentRunList`, `SubagentRunRow`) |
| Row status names | Toggle accessible name carries title and status: `Subagent run: {title}, {status}` (`Running`, `Done`, `Failed`, `Stopped`; unknown host states say `Unknown state`) |
| Row details | Keyboard toggle (`aria-expanded`/`aria-controls`); expanded shows started/finished when known, an honest note that the result and replies stay in the subagent thread, and an `Open thread` link to the child conversation; no invented result/timeline/replies sections |
| Duration | Running rows read the current clock; terminal rows freeze at `finished`. A terminal row without `finished` shows no duration instead of inventing one |
| Status entry | Its own top-bar `Status` button as the rightmost header control (not nested in the secondary-controls overflow), so its end-aligned dialog stays inside 320/390 px headers even when the files toggle is visible; 44 px coarse-pointer target at every width |
| Running list | Every running `subagent` job with a positive `childSessionID`, even when its parent chat is not open; title, status badge, `Open thread` link, and `Stop` when a stop target exists |
| Stop flow | Inline confirmation explains Stop interrupts this subagent only and does not pause the chat or change any schedule. Stop calls `interrupt(childSessionID)`, disables controls while in flight, announces the action, never removes or changes a row optimistically, refreshes the real job list after the host answers, and reports a failed interrupt or failed post-stop refresh. It announces `Stopped` only when the refreshed row is terminal; if the host has not settled it yet, the row stays `Running` with a waiting notice and the 5 s poll settles it. Cancelling returns focus to Stop; Escape/outside click close the panel and Escape restores focus to the trigger |
| Polling | `GET /api/jobs` is read on open and refreshed every 5 s while the chat is loaded; a session switch resets rows and ignores late/stale-session responses, and out-of-order responses from older requests are dropped. A failed silent poll keeps the rows and marks them stale (`These subagent rows may be out of date…`); an initial failure shows an unavailable state with Retry |

ChatPage lazy-loads `SubagentRunList` and `SubagentStatus` as separate Vite
chunks, keeping the existing 500 kB ChatPage chunk budget from regressing.
The existing transcript scroll/pin logic is unchanged: `Transcript` only renders
the optional `subagentRuns` node below the messages, so a row settling never
changes the user's scroll position or jumps to latest.

## Selection and stop rules

- A transcript row requires `job.kind === "subagent"`, a positive
  `job.childSessionID`, and a loaded child session row whose `parentID` equals
  the current chat's session id. A missing child row or an ambiguous owner is
  never guessed into a row.
- Rows order by `started`, then job id.
- The Status panel lists running subagent jobs with a positive
  `childSessionID` across all chats; its title uses the job title, then the
  child chat title when loaded, then the localized generic fallback.
- Stop is offered only for running subagent rows with a positive child session
  id, and `interrupt` always receives that child id, never the parent session
  id or a schedule id.

## Verified contract and backend gaps

The pinned `ChatBackend`/`@openchat/contracts` shape exposes
`BackgroundJob{id,sessionID,childSessionID?,kind,status,title?,started,finished?}`
and `listJobs()`; there is no job streaming or update subscription.

Confirmed missing on both hosts and not faked in the UI:

- No `result`, `summary`, `replies`, `timeline`, or `error` field on a job.
  Completed/failed rows only state that the result lives in the child thread;
  no result text or synthetic timeline is rendered.
- No host job lifecycle events (`GET /api/events` has no `job.*` event types),
  so rows update by polling rather than push.
- No todo/plan state or todo event on Hans, and no one-shot timer rows with
  cancel-on-read/message conditions. These adjacent transcript patterns are
  not built against invented events. Tracked on the Hans side as
  [all-the-rest/hans#95](https://github.com/all-the-rest/hans/issues/95).
- Hosts that omit `childSessionID` (or report a blank value) cannot be linked
  or stopped safely; those jobs are omitted from these subagent surfaces
  rather than guessing the parent or child conversation.

## Fake backend

`FakeBackend.interrupt(sessionID)` now also settles the fake task store's
running subagent jobs owned by that interrupted session: matching
`childSessionID` when present, or the Hans-shaped `sessionID` when no child id
is present. Only running subagent rows become `cancelled` with
`finished = max(clock, started)`; shell/image jobs, other sessions' jobs, and
already-terminal rows are untouched. This lets the fake reproduce a real host
settling a stopped run without adding a fake job event source.

## Tests

- `apps/web/test/subagent-runs.test.tsx`: selection, title fallback, status
  mapping, stop target, duration freeze/missing-finish handling, row status
  transitions, accessible names, keyboard expansion, thread link, i18n
  `en`/`de`.
- `apps/web/test/subagent-status.test.tsx`: Status trigger/panel semantics,
  44 px target, Escape/outside/focus return, loading/error/retry/stale/empty
  states, running list, inline Stop confirmation, busy disabling and
  announcement, no optimistic removal, still-running post-stop refresh staying
  honest, failure/refresh-failure alerts, focus restore, German labels.
- `apps/web/test/subagent-poll.test.tsx`: polling interval, silent failure
  stale retention, initial failure and retry, session-switch reset/late
  response drop, out-of-order response drop, and transcript scroll not being
  stolen when a subagent row changes.
- `packages/opencode/test/fake-tasks-store.test.ts` and
  `apps/server/test/tasks.test.ts`: fake settle-on-interrupt semantics and
  the HTTP seed → interrupt → jobs round-trip.
- `apps/web/e2e/subagents.spec.ts`: delegated run row, keyboard expansion,
  thread link, Status panel stop → `Stopped` row from refreshed fake jobs, and
  no-horizontal-overflow checks at 390/320 px and at 390 px with the files
  toggle visible.
