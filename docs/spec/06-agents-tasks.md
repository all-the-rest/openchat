# 06 — Agents and Tasks

## Agents

- List agents from `agent.list()`.
- Show name, description, mode (primary/subagent) and model.
- Select a primary agent per session.
- Subagents are started by the primary agent through the subagent tool; the UI
  shows parent/child sessions and their status.
- Shipped (#93): a delegated subagent run appears in the parent transcript as
  one collapsible row (status, title, duration, Open thread) and a top-bar
  Status panel lists running subagents with Stop; see
  [`implementation/51-subagent-runs.md`](../implementation/51-subagent-runs.md).
- The UI never silently changes the agent.

## Companion lifecycle (proposed parity, OBS-051; #73)

The Companion header's **more** menu (spec 02) offers open browser, pause
(shown as resume while paused), and an **advanced** submenu with restart and
delete. These are separate lifecycle acts; none silently stands in for another:

- **Pause / resume (main task/agent):** asks the host to pause the Companion's
  active main work and refuses new turns while paused (resume reverses it).
  Conversation, memory/own notes and schedules stay intact. This is **not**
  stopping a delegated task (a running subagent job is stopped from its
  Activity/task-detail action via `interrupt()`, spec 02 OBS-055) and **not**
  cancelling a schedule (pause/resume/delete of a schedule stays in `/tasks`
  with `pauseSchedule`/`resumeSchedule`/`deleteSchedule`). Existing
  `pauseSession`/`resumeSession` can back a host-mapped Companion conversation;
  an agent-scoped pause/restart capability beyond session pause is a named
  `ChatBackend` gap. If the host cannot pause/resume this Companion, the action
  is disabled with a visible reason/`unsupported`, never a no-op success.
- **Restart:** asks the host to restart the Companion's runtime/main work while
  keeping the existing conversation, own notes and schedules, and never sends
  a prompt or duplicates the conversation. It requires confirmation whenever an
  active run would be interrupted. If the host has no restart operation, if
  restart can only be achieved by deleting/recreating the conversation, or if
  the capability is absent, the action is disabled with the reason (a
  delete-and-recreate would require the delete confirmation instead). The
  header status reflects the state the backend reports after restart.
- **Delete (irreversible):** requires a confirmation step that is visually
  marked destructive and spells out the effects: it deletes the Companion
  **conversation**, its **own notes/memory**, and its **Companion-owned
  schedules**; **external changes already made are not undone**. Cancelling
  leaves everything untouched. On success the conversation is gone, the
  Companion entry disappears, and the route returns to `/`. The action is
  offered only when the host can carry out all named effects; if it cannot
  identify/delete the Companion's own notes or schedules, show an honest
  unavailable/blocked reason instead of partial silent deletion. Shared facts
  in `/memory` that the host has not identified as Companion-owned are never
  silently reclassified or deleted; the owner remains in control of the
  archive (spec 06 Memory).
- **Gating and honesty:** every lifecycle action is gated by its explicit
  backend capability, with one accessible name per menu control and focus
  restored to the more trigger after menu/confirmation close. A failed action
  keeps state unchanged and reports the backend error; no UI state is guessed
  from an optimistic success.

## Planning and todos

**Spike required.** The 2.3.0 OpenAPI has no todo endpoint and the event union
has no todo event; only an `experimental.todo` config flag is known. Until a
spike proves a data source (#93 confirmed Hans currently exposes neither todo
nor one-shot timer events; tracked as all-the-rest/hans#95):

- Do not promise a live todo panel.
- If the agent emits a plan as a tool call or text, render it as a normal tool
  card or Markdown list.
- If a todo store exists, poll it behind the spike flag rather than inventing
  events.

The rest of this section describes the target once the spike succeeds.

- Render todos as a checklist with status: pending, in progress, completed,
  cancelled.
- Update from events or a scoped subscription; do not poll the whole workspace.
- A todo list belongs to a session, not to the global task board.

## Task board

The global `/tasks` route combines (shipped shape:
`docs/implementation/40-activity-scheduled.md`):

1. **Scheduled tasks** — server schedules (Hans automations; OpenCode
   `experimental.schedule.*` on the live host).
2. **Activity** — background jobs grouped by the states the backend supplies
   (running, waiting for approval by cross-reference to the approvals queue,
   done, failed), each expandable to its conversation link, parent link,
   times and — for running subagent tasks only — stop (session interrupt,
   distinct from pausing the agent and from cancelling a schedule) and
   redirect (queued follow-up into the task conversation). Completed rows
   are labelled unverified: no result is attached to a job row on any host.
3. **Todo summaries** — sessions with open todos (still spike-gated above).

### Activity drawer (proposed parity, OBS-055; #69/#72)

A Companion-header activity button opens a right-edge drawer (≈300 px wide on
desktop, full-height, its own overlay panel) with a header (title left, filter
button right). It does not replace the shipped `/tasks` Activity section; both
read the same underlying jobs/activity data through the backend port.

- Body scrolls as one list grouped under relative day headings (today,
  yesterday, weekday via `Intl`); grouping uses the timestamps the host reports.
- Each row: icon tile, one-line title, and a muted status line (state + relative
  time), single-line truncation. Day headings are non-focusable group labels.
- The filter button opens a menu with state checkboxes (in progress, needs
  attention, completed) plus an option to hide scheduled items. Checkboxes map
  only to backend states the port can supply; if a state has no host signal
  (for example a waiting/needs-attention state on a host without approvals
  cross-reference), the option is absent or disabled with the reason instead of
  returning an empty fake bucket.
- Opening a task replaces the list inside the same drawer (no page navigation):
  back-to-activity affordance top-left, replies, task options menu, title,
  status, a short summary and a progress section rendered as a timeline list.
  Only fields the backend actually supplies are rendered; a host with no
  timeline/replies/summary fields shows an honest unavailable/omitted section,
  never an invented timeline. The action set depends on host support (for
  example delete on completed tasks; run/pause where supported).
- The drawer closes on `Escape`, returns focus to the activity trigger, and has
  exactly one accessible name per icon control (spec 09). Narrow viewports make
  it full-width (spec 02).

## Scheduling

- Create: prompt/instructions, destination conversation, timing (once,
  interval, cron, or a named MCP push event where the host supports event
  triggers). Timezone accepts `UTC`, a fixed offset, or an IANA name such as
  `Europe/Vienna` (Hans resolves IANA zones DST-aware and validates that the
  zone exists host-side); notification rules and schedule editing have no
  host surface today and are deferred in
  `docs/implementation/40-activity-scheduled.md`, never faked.
- Pause and resume without deleting history; deleting is a separate,
  confirmed act.
- The UI must state clearly that scheduled tasks run on the server even when the
  browser is closed.
- A failed run keeps its error and does not silently retry forever.

### Scheduled page parity layout (proposed, OBS-059; #69/#72)

**Shipped contract stays first:** `/tasks` today combines scheduled tasks and
activity with `Schedule` (`prompt` + exactly one of once/every/cron/event,
optional timezone, end date, destination conversation), pause/resume/delete and
run history where the host supplies it (`docs/implementation/40-activity-scheduled.md`).
No schedule edit, notification rule or new-thread destination exists on either
host; those remain deferred, never faked.

Proposed parity layout for the scheduled section (or its own scheduled page
seat once #69 supplies navigation; keep the `/tasks` contract authoritative):

- **Table:** toolbar row with filter/sort button, search box and add button.
  Table has three columns — task (dominant width), next execution, schedule
  kind. Rows are full-width button areas opening a side detail panel over the
  right of the table.
- **Schedule kinds:** one-off, daily, weekly, custom interval, monitoring and
  event-based, each shown only where the host supports a mapping. Once/every/
  cron/event exist in the shipped contract; daily/weekdays/weekly/monthly map to
  cron or interval at creation. `OPEN:` mapping for a "monitoring" kind (no
  shipped host field observed) and event triggers are host-gated (`unsupported`
  on hosts without push-event support).
- **Filters/sort:** status as exclusive radios (all / active / paused /
  completed) and sorting (default / next execution / last updated / name).
  Completed is offered only when the host reports enough state to classify it;
  never derive a fake completion from a missing next-run field.
- **Create dialog:** centred modal, single column — instructions text box first
  and largest; repeat switch (on by default) with a repeat-plan selector menu
  (every interval, daily, weekdays, weekly, monthly, custom); time picker;
  end-of-repetition control; advanced disclosure expanding in place with
  timezone, a "start a new chat per run" switch, model and reasoning effort.
  Footer right-aligned (cancel, create). Create stays disabled until
  instructions exist, and remains disabled for any structurally invalid state.
  Fields a host cannot express render disabled with a visible reason or are
  omitted, never silently ignored or fabricated: destination conversation stays
  required (both hosts deliver into it), named timezone accepts only `UTC` or a
  fixed `±HH:MM` offset, new-chat-per-run/model/reasoning are deferred until the
  host contract carries them.
- **Task detail panel:** actions menu offers run now, share, pause and delete
  (delete separated, confirmed, and copy distinguishes pause ≠ delete). Run now
  is offered only where the host has a run endpoint; share only where a share
  backend exists; otherwise the action is absent or disabled with an explicit
  unavailable reason. Unavailability of any action is stated honestly and never
  simulated as success.

## Worktrees

- v1 runs in a single `WORKSPACE_DIR`; worktree management is a later surface
  because it needs a project/repository selection first.
- List worktrees (`worktree.list()`).
- Create (`worktree.create()`) for a task; show its directory and branch.
- Remove (`worktree.remove()`) requires confirmation and must refuse if
  uncommitted changes exist, unless the owner explicitly forces it.
- Parallel tasks should use separate worktrees to avoid file conflicts.

## Permissions

- Show pending permission requests prominently.
- Explain the action, resource and scope.
- Offer allow once, always allow, deny.
- "Always allow" writes a rule and shows the exact rule.
- Never auto-approve destructive shell commands by default.

### Plugin permissions (proposed parity, OBS-056; #71/#73)

- Permission choices for plugins/apps are a **stepped radio set per plugin**
  with a global default on the manage page: always ask; allow purely read-only
  tools without asking; allow low-risk tools automatically. Sensitive tools may
  still ask under the lower-risk option; the helper text must justify that
  scope. The observed account's default was the low-risk option; OpenChat's
  default is an explicit security decision (`OPEN:` default selection — never
  auto-approve destructive/sensitive actions; #73 owns the security label).
- No top-level per-tool switch toggles were observed. Tool inventory lives
  behind refresh-tools/edit on a plugin detail page; per-plugin permission is
  the visible boundary.
- Custom MCP creation requires a mandatory acknowledgement checkbox and keeps
  the create/submit action disabled until the whole form is valid. The dialog
  fields are specified in spec 07.
- **Preserve #73 boundaries:** plugin/app permissions remain separate from the
  permission-request queue and from custom-rules/instructions surfaces; they
  cross-link but never merge, and no permission grant silently approves a
  pending request or vice versa. The reference account exposed no separate
  custom-rules editor; #73's "custom rules" editor is a deviation that must be
  re-justified there or dropped, not claimed as observed parity.

## Custom instructions (proposed parity, OBS-057; #73)

- Custom instructions are per surface: chat, coding surface, and the always-on
  Companion agent. Each surface has its own editor; they are not one global
  block. The chat and coding editors follow the same save/cancel discipline
  (save disabled until text changes).
- The Companion agent editor is a full-page text editor inside settings: back
  affordance top-left, cancel and save top-right (save disabled until the text
  changes), one large labelled text area filling the pane width, and helper
  text stating that these instructions build on the agent's default
  instructions and that the agent may itself update its instruction from chats.
- Persisting instructions is gated by the backend port: where the host has no
  instruction surface, the editor shows an honest unavailable state instead of a
  save that does nothing. No separate "custom rules" editor was observed in the
  reference account; see the deviation note above and spec 07.

## Browser tools

- The `browse` MCP server can expose browser tools to agents.
- Show when a browser tool is running and which URL it is on.
- If the tool produces screenshots, show them in the tool card.
- The user can stop the run at any time.
- The browser session belongs to the owner; the UI must not expose it to other
  users (single-user anyway).

### Browser pane and control takeover (proposed parity, OBS-058; #75/#72)

- Opening the agent's browser from the Companion more menu shows a right split
  pane beside the conversation (the conversation column shrinks; pane takes the
  right share) with a slim pane header: agent-browser label left, open-full-view
  and close-panel icon buttons right. Full view replaces the layout entirely.
- Loading states show the Companion pet glyph with our own ellipsis/status text
  (for example starting, then connecting) before the dark remote viewport
  appears. No page content, remote pages or session state are invented while the
  host has not connected.
- While the agent drives, a floating control pill sits centred at the bottom
  edge over the viewport and states that the agent has control with a
  take-over-control button. After takeover the viewport gains a coloured frame,
  the pill changes to an owner-has-control wording, and the button becomes
  return-control.
- Control is **exclusive** and the pill + frame are always visible without
  scrolling; this pill/frame/exclusive-toggle contract is the parity
  requirement, not any particular remote-desktop technology. No live remote
  desktop stack is promised by the UI spec; the backend port supplies the
  viewport and control state (#75).
- The browser session belongs to the owner and stays single-user. If the host
  cannot provide a browser session/control channel, the pane shows an honest
  unavailable/`unsupported` state rather than a mocked viewport.

## Memory

Persistent, agent-managed memory across sessions. See
[`docs/decisions/0008-agent-memory.md`](../decisions/0008-agent-memory.md) and
[`docs/architecture/08-memory.md`](../architecture/08-memory.md).

- **Store:** `MEMORY_DATA_DIR` (default `/workspace/.memory`) holds `facts.jsonl`
  (one atomic fact per line, append-only), `INDEX.md` (the push layer) and
  `audit.jsonl` (every mutation). Directory `0700`, files `0600`. The BFF is the
  only writer; `memory-data` is read-write in the BFF only and the MCP server
  writes through it.
- **Record shape:** each fact has a kind (`preference`, `profile`, `project`,
  `decision`, `episode`, `snippet`), trust (`explicit`, `observed`, `inferred`),
  status (`active`, `superseded`, `expired`, `deleted`), provenance (including
  an optional fact-level `actor` stamped from the op actor at write/update),
  timestamps, an optional bounded `reason` on a superseding fact, an optional
  `scope` (`shared`/`own`) stamped server-side from the trusted caller, and a
  checksum — not just a string. Legacy rows without `actor`/`reason`/`scope`
  stay readable and keep their original checksum; a missing scope is unknown,
  never guessed, and is part of write-dedupe identity.
- **Batch MCP tools:** `mem_index`, `mem_find`, `mem_get`, `mem_write`,
  `mem_update`, `mem_delete`, `mem_prune`, `mem_stats`. All calls go through the
  BFF's `POST /internal/memory` with the shared internal token; thin client, no
  direct file writes, no read-the-whole-store tool. Search before write; reject
  secrets and instruction-like payloads.
- **Injected index:** on session creation the BFF pushes one bounded
  `memory.index` entry via `experimental.session.instructions.entry.put` (value
  = `INDEX.md`, ~400 tokens, 256 KiB hard cap, trimmed by rank); re-put on
  change. Own-scoped notes are excluded from this global index; the
  Companion-specific private injection is #69. Pull details on demand with
  `mem_find` / `mem_get` — `mem_find` still sees both scopes (#101 gap).
- **`/memory` owner override:** browse/edit/delete/export/audit in the app
  shell; the agent owns content, the owner has the last word. Plain text only,
  never rendered Markdown/HTML. One i18n string set in `en`/`de`.
- **Archive & provenance (`/memory`):** filterable by kind/trust/status
  (`expired` is derived from `expiresAt`, never stored), topic/tag and search
  over the loaded rows, plus an explicit full-archive server search
  (`GET /api/memory/search`) that scans the whole store within a bounded
  byte ceiling and reports truncation honestly; per-row actor from the
  fact-level `actor` (audit-tail exact-pair fallback for legacy rows;
  labelled only for vocabularies the backend actually emits, raw and bounded
  otherwise), source conversation, tags, expiry (`Never` when none) and the
  supersession chain in both directions, derived from the `supersedes`
  links, with the superseding fact's optional `reason` shown as plain text
  (localized fallback when absent). History is browsable, never silently
  rewritten: an owner edit supersedes, keeping the old row.
- **Shared memory, own notes, conversation context (#101 wave 1):** the page
  explains the three distinctions instead of guessing them. The BFF stamps
  `scope` from the trusted route: internal agent writes are `own`, owner-facing
  writes are `shared`; no request body or model argument can set it. Every row
  shows a localized badge only when the field is present (unknown renders
  nothing), and an All/Own/Shared filter works both on the loaded window and
  on the full-archive search. Own rows appear in the archive table and in a
  separate read-only "Own notes" section (two views of the same facts, not a
  second store). Own notes are not injected into the chat memory index; full
  Companion isolation of the agent tool, a delete-agent path and the
  Companion-owned automations overview are #69. Past chats are searchable
  context linked from the page, not stored memory. No record is kept of a fact
  being used outside chats, so the absence of a shared-externally marker does
  not mean a fact was never shared.
- **Shared-memory master switch (#74):** `GET/PUT /api/memory/settings` stores
  `{ sharedMemory: boolean }` per owner beside the fact store. Off empties the
  injected index and hides shared and unknown legacy rows from the agent's
  `find`/`get`; own notes stay available and the owner archive/export keeps
  every row. Toggling never rewrites facts; the UI states that it does not
  touch the agent's own notes either (deleting the agent or all data does).
- **Export archive:** windowed JSON of the loaded current rows (the newest
  20,000, including superseded and deleted rows) plus the 200-line audit
  tail, filename pinned by tests; secret-like text is redacted recursively
  in fact text/topic/tags/source/supersedes/expiry and audit
  actor/reason/ids and index lines (covering the fact-level `actor`/`reason`
  and `scope` too), and the exported checksum is recomputed over the redacted
  row. Audit entries keep ids only; scope is not duplicated there. Old rows
  without the optional fields still export.
- **Prune preview and owner apply (#102):** the owner can preview prune
  candidates with reasons (dry-run only), then apply through an inline
  confirmation; `POST /api/memory/prune` requires literal `confirm: true`,
  rejects unknown fields and stamps the owner actor. A browser-local weekly
  reminder asks for a preview until one is run; nothing is pruned
  automatically.
- **Lifecycle:** supersede instead of overwrite (old row kept and linked;
  changed updates may store a bounded, sanitized `reason` on the superseding
  fact; confirm-only updates ignore `reason`; actor stamped on written/updated
  records from the op actor, never from entry fields); TTL 90 days for
  `inferred`/`observed`, never for `explicit` unless one was supplied; only
  explicit confirmation renews — retrieval never does; agent-invoked or
  owner-confirmed prune with dry-run preview, reasons and a local weekly
  reminder; full audit.
- **L3 is staged, not discarded:** stage 0 BM25 over the fact store plus the
  injected index; stage 1 FTS5 over a redacted transcript export on owner
  sign-off; stage 2 embeddings only on an explicit owner decision. Store, audit,
  override and filters stay constant across stages.

### Memory-adjacent faces (proposed parity clarification, OBS-057; #49/#68)

UI copy and navigation must keep three distinct concepts apart:

1. **Generated memory summary document** (proposed, gated): a settings "manage"
   action opens a dialog that first shows a generating state and then a generated
   document with chapter headings (an overview plus topical chapters), a
   dig-deeper area of follow-up prompt buttons and a correction/reply box.
   This is a **summary surface** over memory, not a source of truth; content is
   generated per account, so where the host has no generation capability the
   dialog shows an honest unavailable state — no fabricated chapters or prompts.
2. **Owner-browsable `/memory` archive** (#49, shipped/owner override): the
   owner-editable truth for facts, with browse/edit/delete/export/audit and
   provenance as specified above. It stays unchanged; the summary document does
   not replace or silently mutate it (a correction belongs to the summary
   surface, not a direct archive rewrite).
3. **Attachment storage** (proposed settings page): uploaded files and images
   managed by category and size, with figures only from the backend. This is
   attachment storage, **not** agent memory, and copy must not conflate the two.

Full UI settings seats are in spec 07; architecture clarification is in
`docs/architecture/08-memory.md` §6.7.1.

## Open questions

- `OPEN:` Which schedule formats does OpenCode accept (interval, cron, once)?
- `OPEN:` Is there an API to cancel a running subagent independently?
- `OPEN:` How are background jobs surfaced in events?
