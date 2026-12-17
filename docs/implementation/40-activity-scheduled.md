# 40 — Activity and Scheduled: background work you can follow and steer

Status: waves F5 on issue #72 (Refs, not Closes — see Deferrals).
Spec: `06-agents-tasks.md` (Task board, Scheduling).
Contracts: `packages/contracts/src/tasks.ts`, `packages/contracts/src/apps.ts`
(`McpServerEvents`).

## Surface map (verified before building)

| Surface | Contract / port | BFF | Hans (verified in `/projects/hans`, read-only) | Fake | Live (OpenCode 2.3.0 SDK) |
| --- | --- | --- | --- | --- | --- |
| Schedules | `Schedule` + `list/create/pause/resume/deleteSchedule`, `listAutomationRuns` | `/api/sessions/:id/schedules`, `/api/schedules/:id[/pause\|resume\|runs]` | `GET/POST /api/automations`, `POST …/pause\|resume`, `DELETE`, `GET …/runs`, `POST …/run` (`automation_http.rs`). Trigger `{at\|every(seconds)\|cron(expr)\|event{server,event}}`, top-level `tz`, `expires`, prompt action target `action.to.session` (`automations.rs::prepare`, `cron.rs`) | `FakeTaskStore`, one-shot derived fire time; runs synthetic (`fake-tasks.ts`) | `experimental.schedule.*`: `when in\|at\|every\|cron` each with optional `tz`, `ends{after,at,times}`; no run history → `501` |
| Create fields | `prompt` + exactly one timing (`ends`/`every`/`cron`/`event`), optional `timezone`, `endDate` (recurring only). Contract validation mirrors Hans bounds (fix round): cron per-field ranges (0–59, 0–23, 1–31, 1–12, 0–7), steps ≥ 1, no empty list entries, `lo ≤ hi`; `every` ≥ 60 s (Hans' default `minIntervalSecs`, host-configurable backstop); `at`/`endDate` must be in the future. No-slot cron (e.g. Feb 30) is syntactically in bounds and still fails host-side — the host remains the backstop there | `createScheduleRequestSchema` | as above; `tz` accepts `UTC`, fixed offsets and DST-aware IANA names (hans#81 / `chrono-tz`), forwarded verbatim — only zone existence is a host-side backstop | consumes the same contract schema, so the fake rejects the same invalid bodies (pinned); `every` derives `nextRunAt`, cron/event honestly none (fake never fires) | maps `every/cron/tz/endDate`; `event` throws `unsupported` before any request |
| Jobs | `BackgroundJob{id,sessionID,childSessionID?,kind shell\|subagent\|image,status running\|completed\|error\|cancelled,title?,started,finished?}` + `listJobs()`. Steer/redirect require a positive `childSessionID` (fix round): Hans sets it from the job's own `session_id` (the child), live maps it and drops blanks | `GET /api/jobs` | `GET /api/jobs?limit=` (`jobs_http.rs`, **GET only** — no stop endpoint). Rows: `turn` (depth 0) and `subagent` (depth>0, `session_id` = the child session, label = agent id only, `agent.rs::job_begin`); automation runs register `shell`/`automation` rows. **No error text, timeline, files or result fields exist.** | seeded via `seedJobs` or `POST /api/__fake/job` (fake mode only) | `experimental.job.list()`; subagent rows carry `childSessionID` (now mapped), shell/image payloads stay adapter-side |
| Stop-task | — (no port method; per-session `interrupt(sessionID)`) | `POST /api/sessions/:id/interrupt` | `POST /api/sessions/:id/interrupt` cancels that session's turn flag | flips the fake run state | session interrupt endpoint |
| Redirect | — (`prompt(sessionID, {delivery:"queue"})`) | `POST /api/sessions/:id/prompt` | queued prompt behind an active run forwards `delivery:"queue"` (hans#57) | accepts queued prompts | prompt endpoint |
| Waiting approval | `PermissionRequest` per session; cross-session queue `PendingApprovalsResponse` (#73) | `GET /api/permissions` | per-session permissions (gate frames) | `FakePermissions` | per-session list |
| Parent link | `SessionInfo.parentID` (#55) | session list | `parentId` on session rows | seeded parent/child pair | `parentID` |
| Event discovery | `McpServerEvents` + `listMcpServerEvents(name)` (new). Each event carries `requiresArgs`: Hans-side derived from the schema's `required` list only (schema itself never crosses), so the picker can disable events Hans creation would reject (fix round) | `GET /api/apps/:name/events` (apps throttle) | `GET /api/mcp/servers/:name/events` — fail-closed 403 while automations disabled, uniform 404 unknown/foreign, `eventsCapable:false` bodies for permission/disabled/unsupported servers (`mcp_http.rs::events`); event types carry schemas that never cross the adapter (`mcp_events.rs`) | `filesystem` offers one selectable push event, one non-push and one push/requiresArgs (disabled in the picker with reasons); others honestly incapable | `unsupported` (no discovery API in the pinned client) |
| Global events | `automation.delivered`, `automation.run.finished` forwarded (`hans-global-events.ts`); **no job lifecycle events exist** (Hans publishes none for jobs; `run.*` is dropped as locally synthesized for turns) | SSE fan-out | `/api/events` (hans#51) | fake events | live events |
| Proactive research | **no marking field anywhere** (contract, Hans jobs/automations, live `JobInfo`) | — | none | none | none |

No schedule **edit** exists on either host (Hans automations have no PATCH;
the SDK schedule surface is create/list/get/pause/resume/delete), and neither
host has a **notification-rule** field or a per-run **new-thread destination**
(the prompt action always delivers into its target session). Those are
deferred below, never faked.

## Seats

- **Activity: `/tasks` section below Schedules** (the #69 agent profile does
  not exist yet; the issue's "merged into/linked from /tasks" seat is the
  honest one today). Groups use only backend states: `running`, `done`,
  `failed` from `BackgroundJobStatus`, plus `waiting` derived by
  cross-referencing the #73 approvals queue (`GET /api/permissions`, the same
  aggregation the queue page uses) against the task's own child conversation
  — waiting applies only to subagent jobs whose `childSessionID` is in the
  approvals session set (shell/image owner-session approvals never
  false-positive a job into waiting). There is no host `waiting` job state,
  and sign-in/connection waiting has no backend signal at all, so no such
  group is rendered. When the approvals read itself fails, waiting is
  *unknown*: the grouping omits waiting and shows “Waiting state couldn't
  be checked right now.” (`tasks.activity.waitingUnknown`, role=status)
  instead of silently keeping a stale set or an empty one; a successful
  read restores the cross-reference. Group headings carry counts
  (`{count, plural, …}`), and group-count changes from silent polls are
  announced once via an always-mounted polite region. A row expands to its
  honest detail: started/finished, open-conversation link (task session =
  `childSessionID` when the host positively identifies the child),
  parent link whenever the task session carries a `parentID` — resolved
  through `SessionInfo.parentID` (the #55 field) with a raw-id fallback
  link when the parent row itself is not loaded (the sidebar's existing
  agent-badge grouping is unchanged) — and, for completed rows, the
  unverified copy (“Completed here only means the run finished. No result
  is attached to this row…”). Error rows carry no invented error text (the
  job contract has none on any host); the detail says error details live in
  the conversation. Waiting rows link to `/approvals` **by choice**: the
  queue stays the single place that answers approvals (no inline
  approve/deny here, so no divergent decision logic), and handoff surfacing
  stays in the queue (#73).
- **Stop-task** is offered only for running `subagent` jobs with a positive
  `childSessionID`, because stop is a per-session interrupt: on Hans the
  subagent job's `session_id` *is* the child session (the adapter now sets
  `childSessionID` from it), on live it is the mapped `childSessionID`
  (blanks dropped). A subagent row whose host omitted the child id offers
  no stop/redirect rather than guessing. Shell/image rows name the owning
  session — interrupting it would stop an unrelated parent turn, which
  would be a lie, so those rows get no stop. Redirect drafts are scoped
  per job id, so a draft typed for one task can never be sent to another.
  The confirmation copy distinguishes all three acts verbatim: stop
  interrupts the task's current turn now; it does not pause the agent (chat
  menu, #73) and does not pause or delete any schedule (pinned in e2e).
  **Redirect** (same availability) sends a queued follow-up prompt into the
  task conversation (`delivery:"queue"`), so it lands behind the running
  turn instead of conflicting.
- **Freshness is polling, labelled.** Hans global events forward automation
  lifecycle (`automation.delivered`, `automation.run.finished`) but publish
  nothing for jobs, so Activity cannot be push-driven honestly. `/tasks`
  re-reads silently every 30 s once the first load succeeded (the approvals
  pattern; before that the manual Retry is the recovery path); a failed
  silent reload keeps the rows and shows the stale note
  (`tasks.activity.stale`) in both sections (always-mounted regions)
  instead of freezing silently. A row control that loses focus because a
  poll remounted its row has focus restored to the same job+control —
  only when focus was displaced to `<body>`, never stealing focus the user
  placed elsewhere.
- **Scheduled form** gains the timings the contract now carries: once
  (after/at, unchanged), **every** (duration), **cron** (five fields),
  **event** (server select from the apps catalogue → *List watched events*
  → radio pick; submit stays disabled until a selectable event is picked,
  and the copy states listing starts no monitoring — only Create does).
  Only Hans-acceptable events are pickable (fix round): non-push events and
  push events whose schema requires args render disabled with the reason
  (“does not push…” / “needs arguments this form can't provide”); supplying
  event `args` is deferred (no form surface — see Deferrals). The catalogue
  load failure shows a retryable alert instead of a silent empty select,
  listing parks focus on the loading status and moves it to the first
  selectable option on ready (announcing the available count), and stale
  list responses are ignored when the server selection changes. Every
  value input carries an explicit label distinct from its timing radio,
  a visible `(required)` mark + `aria-required` where applicable, and
  submit-time field-tied errors (`aria-invalid` + describedby + focus to
  the first invalid field) using the same contract-mirroring bounds;
  submit stays enabled for invalid-but-filled states and is disabled only
  structurally (no session / no event picked, with a helper text naming
  the reason). Timezone and end
  date fields appear for recurring timings: timezone is `UTC`, a fixed
  `±HH:MM` offset or a DST-aware IANA name such as `Europe/Vienna` (the
  contract checks only the shape, up to 64 chars; Hans resolves zone
  existence via `chrono-tz` and both adapters forward `tz` verbatim —
  the hint lists all three forms; a Hans `every` row's
  detail renders host-derived as raw seconds, e.g. `3600s`);
  the session select is labelled *Destination conversation* because both
  hosts deliver results into that session (`action.to.session` / schedule
  `sessionID`). The create notice is built only from fields on the returned
  row (trigger kind/detail, timezone, ends/next run), so a created-from-
  conversation schedule shows the same saved fields in its row for the same
  reason. Pause/resume/delete keep their semantics; the delete confirmation
  now states pause≠delete explicitly. Failed runs keep `lastError` plus the
  kept-error note; nothing claims a retry policy the host does not declare.
- The page keeps the server-side note verbatim (“Scheduled tasks run on the
  server even when the browser is closed.” — spec 06).

## Verified semantics

- **Stop ≠ pause ≠ cancel.** Stop-task = `interrupt(taskSessionID)`: Hans
  `Agent::interrupt` cancels only that session's turn flag. Session pause
  (#65/#73) persists `paused_at`, interrupts only that session's own turn,
  and refuses new turns with a fixed 409 — no child session and no schedule
  is touched (`pause_http.rs`). Schedule pause/resume only flip the
  automation status. The three confirmations/copy blocks stay separate
  (chat menu pause panel, Activity stop note, /tasks delete note).
- **Event triggers are real on Hans** (hans#48, closed): creation validates
  fail-closed (server exists, allowlisted for the session's agent, owner
  permission, events-capable, named event exists with `push` delivery,
  `args` against `inputSchema`, prompt/code action only —
  `automation_events.rs::validate_event_prepare`). The adapter forwards
  `{type:"event",server,event}` with no args. Live OpenCode has no event
  trigger in `ScheduleWhen`, so live create throws `unsupported` and live
  event *discovery* throws `unsupported` (#71 pattern); the form surfaces
  that as the unsupported state, never as an empty invention.
- **Create-from-conversation**: an agent-created schedule lands in the same
  store and appears in the list (trigger/timezone/end fields included, via
  the normalizers above) on the next 30 s refresh. There is **no**
  confirmation card surface in the chat transcript backend (no
  schedule-created event type in the contract), so no card is faked;
  surfacing one needs a backend transcript/event surface first.

- **IANA timezones are supported** (hans#81, closed; Hans v0.10.0, resolved
  here via the v0.11.0 pin in #66): the contract accepts `UTC`, fixed
  offsets and bounded IANA shapes; Hans resolves zone existence (DST-aware,
  `chrono-tz`) and both adapters forward `tz` verbatim. The create-form hint
  and error name all three spellings.

## Deferrals (issue #72 stays open for these)

- **Agent-profile seat + badge**: blocked on #69 (after the #68 spec slice).
  Activity lives on `/tasks` only; no fake profile is rendered.
- **Schedule edit**: neither host offers an update endpoint (Hans
  automations: create/pause/resume/delete/run only; SDK: create/list/get/
  pause/resume/delete). Pause/resume/delete cover today's lifecycle; edit
  needs a host surface first.
- **Notification rule** (“silent routine progress, interrupt only on
  deadline-risk”): no field on Hans automations or the SDK schedule create;
  output goes to the destination conversation (and the global
  `automation.run.finished` push carries metadata only). The form states
  this instead of inventing a rule.
- **Destination variant “new task thread per run”**: prompt automations
  always deliver into the target session on both hosts; the destination
  choice today is *which* conversation.
- **Job timeline/files/results/errors beyond times**: the job contract has
  no such fields on any adapter (Hans `Job` is id/kind/session/label/status/
  times; live kind payloads stay adapter-side). The conversation is the
  result surface; completed rows are labelled unverified accordingly.
- **Proactive-research badge**: no backend marking exists anywhere
  (verified across contract, Hans and live shapes), so no badge and no
  invented classification. Revisit when a host marks such rows.
- **Sign-in/connection waiting group**: no backend signal exists; approvals
  waiting is the only waiting group rendered.
- **Inline waiting answer**: deliberately not built — waiting rows link to
  `/approvals` (the #73 queue), which stays the single answering surface.
- **Event trigger arguments**: Hans validates event `args` against the
  event's input schema at creation; events requiring args are shown
  disabled with the reason. Supplying args needs a form surface for
  arbitrary schemas, which does not exist today.

## Security

- Every new host string (timezone, trigger detail, event names/descriptions,
  delivery words, `childSessionID`) is sanitized and bounded at the adapter
  boundary; event schemas never cross (`inputSchema`/`payloadSchema` are
  dropped by the normalizer).
- Stop/redirect act only on the task's own session id taken from the job
  row; no schedule id is ever sent to interrupt/prompt.
- The `/api/__fake/job` seed hook is registered only in fake mode behind the
  same auth guard as the other `__fake` controls (anonymous POST pinned
  401). Its rows are range-checked (`finished ≥ 0` and `≥ started` when
  present; id/sessionID/title/childSessionID capped at 256 chars, rejected
  over), duplicate ids are rejected (400, documented semantics), and the
  fake job store caps at 200 rows.

## Files

```
packages/contracts/src/tasks.ts        triggerKind/detail/timezone, childSessionID, timing schema, Hans-mirroring cron/future/minimum validation
packages/contracts/src/apps.ts         McpServerEvents/McpServerEvent (requiresArgs)
packages/opencode/src/index.ts         listMcpServerEvents port (facade trimmed to budget)
packages/opencode/src/schedule-input.ts  CreateScheduleInput timings (re-exported by index.ts)
packages/opencode/src/hans-schedules.ts create/list/pause/resume/delete/runs on automations
packages/opencode/src/hans-schedule-trigger.ts  trigger build + tz/trigger normalization
packages/opencode/src/hans-jobs.ts     subagent childSessionID = job session
packages/opencode/src/hans-mcp-tools.ts  events discovery normalizer + call (requiresArgs bool only)
packages/opencode/src/hans-phase2.ts   listMcpServerEvents wiring
packages/opencode/src/live-tasks.ts    when mapping (every/cron/tz), trigger/tz normalize, childSessionID
packages/opencode/src/live-task-api.ts ends.at forwarding; event → unsupported
packages/opencode/src/live-admin-api.ts events discovery → unsupported
packages/opencode/src/fake-tasks.ts    timing storage, addJob test hook
packages/opencode/src/fake-mcp-seed.ts  seeded tool rows + deterministic filesystem events
packages/opencode/src/fake-mcp-inventory.ts  listEvents delegation
packages/opencode/src/fake-mcp.ts / fake-host-admin.ts  listMcpServerEvents delegation
packages/opencode/src/fake.ts          seedJob fake-mode control
apps/server/src/tasks.ts               create pass-through of timing fields
apps/server/src/mcp-routes.ts          GET /api/apps/:name/events
apps/server/src/fake-controls.ts       POST /api/__fake/job (fake mode only)
apps/web/src/api/client.ts             listServerEvents (facade stays in budget)
apps/web/src/api/tasks.ts              schedule/job endpoints (widened createSchedule)
apps/web/src/tasks/TasksPage.tsx       30 s silent poll + stale (both sections), approvals cross-reference w/ waiting-unknown
apps/web/src/tasks/activity.ts         grouping/stop-availability pure helpers (orderJobs moved here; JobList removed)
apps/web/src/tasks/ActivityList.tsx    grouped Activity + detail, focus lifecycle, count announcements
apps/web/src/tasks/ActivitySteerControls.tsx  stop/redirect controls (per-job drafts)
apps/web/src/tasks/ScheduleList.tsx    schedule rows, pause≠delete copy, delete/pause focus lifecycle
apps/web/src/tasks/ScheduleCreateForm.tsx  form state, catalogue/event sequence guards, saved summary
apps/web/src/tasks/ScheduleTimingFields.tsx  timing radios + labelled value inputs
apps/web/src/tasks/schedule-validation.ts  submit-time field validation (shared contract bounds)
apps/web/src/tasks/ScheduleEventFields.tsx  server select + selectable-only watched-event picker
docs/spec/06-agents-tasks.md           task-board section updated to the shipped shape
```

## Tests

Ratchet: the test-count baseline rises 2546 → 2571 in the F5 commit and
2571 → 2590 in this fix round (+19 declared cases, new cases only); the
file-length count stays at 0 (extracted helpers in new files:
`hans-schedule-trigger.ts`, `schedule-input.ts`, `fake-mcp-seed.ts`,
`api/tasks.ts`, `ScheduleCreateForm.tsx`, `ScheduleEventFields.tsx`,
`tasks-fixtures.ts`, `ActivitySteerControls.tsx`, `ScheduleTimingFields.tsx`,
`schedule-validation.ts`, plus test splits `tasks-activity-harness.tsx`,
`tasks-schedule-form.test.tsx`, `fake-tasks-store.test.ts`).

Backend: contract schema (every/cron/event accept; two timings, malformed IANA/bad offset
timezone, endDate misuse, bad cron reject; fix round: cron field bounds/
steps/lists/ranges, every ≥ 1 minute, past `at`/`endDate` reject,
injected-now future checks, Feb-30 contract-accepts/host-backstop pin),
Hans create bodies for every/cron/event with `tz`/`expires` forwarded and
trigger normalization (incl. event rows with no `nextRunAt`), Hans events
discovery (schemas dropped — only the `requiresArgs` bool crosses,
nameless rows skipped, disabled-403 → `unsupported`), live `when` mapping
for every/cron+tz+`ends.at`, event create → `unsupported` with no host
call, `childSessionID` mapping on Hans (child = job session) and live
(blank dropped), fake timing storage + contract-schema parity rejections
+ seeded three-event discovery + duplicate-id/200-cap seeder pins, server
routes (timing pass-through, events route auth + 404, `/api/__fake/job`
anonymous-401 pin, happy path plus malformed kind/status/started/
finished-range/length rejections and duplicate rejection).

Web unit: pure grouping (empty, waiting-by-cross-reference, shell/childless
never waiting, steer requires `childSessionID`), group headings with
counts, approvals link (job-labelled), parent link incl. raw-id fallback,
unverified label, unknown-status defensive label, stop confirm copy
distinctness + interrupt target + schedule still Active + focus lifecycle
(confirm entry on Cancel, cancel returns to Stop, failure restores
Confirm, success settles on the next row toggle), redirect queued prompt
body + per-job draft scoping + failure focus restore, shell job offers
neither stop nor redirect, waiting-unknown note + restore on successful
read, stale indication in both sections after a failed silent reload,
every-form saved summary (timezone/end), form labels/required marks and
submit-time field errors (cron bounds, every minimum, empty prompt) with
focus to the first invalid field, event picker (submit disabled before
listing/picking; non-push and requiresArgs options disabled with reasons;
ready count announced + focus on first selectable; catalogue-failure
retry), pause≠delete note, schedule delete/pause focus lifecycle
(title-labelled Cancel, return to Delete, next-row settle + deleted
notice, pause/resume swap restore). E2E (fake, serial,
`activity.spec.ts`): seeded jobs in waiting/done/failed groups, approvals
link, stop leaves the schedule Active, unverified copy on the completed
row, recurring create via the form shows the timezone summary, and a
390px no-horizontal-overflow case on `/tasks`.
