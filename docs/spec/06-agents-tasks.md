# 06 — Agents and Tasks

## Agents

- List agents from `agent.list()`.
- Show name, description, mode (primary/subagent) and model.
- Select a primary agent per session.
- Subagents are started by the primary agent through the subagent tool; the UI
  shows parent/child sessions and their status.
- The UI never silently changes the agent.

## Planning and todos

**Spike required.** The 2.3.0 OpenAPI has no todo endpoint and the event union
has no todo event; only an `experimental.todo` config flag is known. Until a
spike proves a data source:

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

## Scheduling

- Create: prompt/instructions, destination conversation, timing (once,
  interval, cron, or a named MCP push event where the host supports event
  triggers). Timezone accepts `UTC` or a fixed offset (named zones are not
  accepted; Hans rejects them host-side); notification rules and schedule
  editing have no host surface today and are deferred in
  `docs/implementation/40-activity-scheduled.md`, never faked.
- Pause and resume without deleting history; deleting is a separate,
  confirmed act.
- The UI must state clearly that scheduled tasks run on the server even when the
  browser is closed.
- A failed run keeps its error and does not silently retry forever.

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

## Browser tools

- The `browse` MCP server can expose browser tools to agents.
- Show when a browser tool is running and which URL it is on.
- If the tool produces screenshots, show them in the tool card.
- The user can stop the run at any time.
- The browser session belongs to the owner; the UI must not expose it to other
  users (single-user anyway).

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
  status (`active`, `superseded`, `expired`, `deleted`), provenance, timestamps
  and a checksum — not just a string.
- **Batch MCP tools:** `mem_index`, `mem_find`, `mem_get`, `mem_write`,
  `mem_update`, `mem_delete`, `mem_prune`, `mem_stats`. All calls go through the
  BFF's `POST /internal/memory` with the shared internal token; thin client, no
  direct file writes, no read-the-whole-store tool. Search before write; reject
  secrets and instruction-like payloads.
- **Injected index:** on session creation the BFF pushes one bounded
  `memory.index` entry via `experimental.session.instructions.entry.put` (value
  = `INDEX.md`, ~400 tokens, 256 KiB hard cap, trimmed by rank); re-put on
  change. Pull details on demand with `mem_find` / `mem_get`.
- **`/memory` owner override:** browse/edit/delete/export/audit in the app
  shell; the agent owns content, the owner has the last word. Plain text only,
  never rendered Markdown/HTML. One i18n string set in `en`/`de`.
- **Archive & provenance (`/memory`):** filterable by kind/trust/status
  (`expired` is derived from `expiresAt`, never stored), topic/tag and search
  over the loaded rows; per-row actor where the audit trail recorded one
  (labelled only for vocabularies the backend actually emits, raw and bounded
  otherwise), source conversation, tags, expiry (`Never` when none) and the
  supersession chain in both directions, derived from the `supersedes` links.
  No supersession reason is stored. History is browsable, never silently
  rewritten: an owner edit supersedes, keeping the old row.
- **Shared memory, own notes, conversation context:** the page explains the
  three distinctions instead of guessing them. The backend marks no fact as
  the always-on agent's own note (that agent and its delete path are pending
  elsewhere), so all facts stay one list with per-row actors; removing the
  agent's own notes entirely happens by deleting the agent, not here. Past
  chats are searchable context linked from the page, not stored memory. No
  record is kept of a fact being used outside chats, so the absence of a
  shared-externally marker does not mean a fact was never shared.
- **Export archive:** windowed JSON of the loaded current rows (the newest
  20,000, including superseded and deleted rows) plus the 200-line audit
  tail, filename pinned by tests; secret-like text is redacted recursively
  in fact text/topic/tags/source/supersedes/expiry and audit
  actor/reason/ids and index lines, and the exported checksum is recomputed
  over the redacted row.
- **Prune preview:** the owner can preview prune candidates with reasons
  (dry-run only); applying a prune stays the agent-invoked internal op. The
  weekly prune reminder in the lifecycle below is not shipped.
- **Lifecycle:** supersede instead of overwrite (old row kept and linked; no
  reason is stored); TTL 90 days for `inferred`/`observed`, never for
  `explicit` unless one was supplied; only explicit confirmation renews —
  retrieval never does; agent-invoked prune (the weekly dry-run reminder is
  not shipped; a dry-run preview exists on `/memory`); full audit.
- **L3 is staged, not discarded:** stage 0 BM25 over the fact store plus the
  injected index; stage 1 FTS5 over a redacted transcript export on owner
  sign-off; stage 2 embeddings only on an explicit owner decision. Store, audit,
  override and filters stay constant across stages.

## Open questions

- `OPEN:` Which schedule formats does OpenCode accept (interval, cron, once)?
- `OPEN:` Is there an API to cancel a running subagent independently?
- `OPEN:` How are background jobs surfaced in events?
