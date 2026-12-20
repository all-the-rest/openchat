# 37 — Hans backend adapter (phases 1–4)

**Status:** 2026-12-15. Implements phases 1–4 of issue #64:
`BACKEND_MODE=hans` selects `HansBackend` behind the existing `ChatBackend`
port, so the custom UI and BFF stay unchanged while the host swaps from OpenCode
to Hans. Phase 2 wires the Hans endpoints that landed for models and streaming
deltas (#52/#53), gates (#56) including gate turn-frame events, MCP
inventory/toggles (#58), jobs, worktrees and search (#59), and provider
status/key updates (#60). Phase 3 wires context/compaction (#54), fork and
session branch normalization (#55), queued prompts/inbox (#57), and the global
events consumer (#51, phase 4). Pin/archive (#55 → OpenChat #80) and
automation run history (#61 → OpenChat #77) are wired backend-side (contract
fields/method, port and BFF routes); their UI views are later waves. The same
backend-only pattern now covers MCP server CRUD/test (#62 → OpenChat #70),
per-tool MCP controls (#63 → OpenChat #71), per-agent instructions/rules and
handoffs (#64 → OpenChat #73) and session pause/resume (#65 → OpenChat #73):
contracts, port methods, Hans/fake/live adapters and BFF routes are wired,
and every UI view is a later wave. The deferred browser surface (#66) stays
an honest gap; Hans v0.10.0 added the fail-closed browser sandbox and the
headless browser tools, which #75 consumes once the UI slice is built.
The deployment pin is Hans **v0.16.0** (the base image of the derived
`openchat-hans` build, `compose.hans.yaml` default `HANS_IMAGE`), and it is
always raised to the latest release (owner
decision 2026-12-17) with a config-migration review. v0.16.0 is a minor
release on top of v0.15.0: provider identity, structured upstream errors and
review follow-ups, with no configuration changes. The v0.15.0 plugin API for
session mechanisms (the goal mechanism is its first shipped plugin) stays:
the client contract is unchanged (the `/goal` command, the `goal` SSE frame
and the `goal` field in `GET /api/sessions/:id`), the `plugins` config block
is optional, and legacy `session_goals` rows migrate on first start with a
configured key. No config or adapter change is required. The adapter drops event
types it has no contract for and nothing in the method map changes. Host surfaces this
adapter does not yet consume remain documented follow-ups at their sites
below. The central `_tag` taxonomy (hans#72) is consumed only where it
adds information beyond the HTTP status: a 403 tagged
`AutomationsDisabled` maps to `unsupported`, every other tag duplicates
the status. Inventory `managedBy` (hans#80) is consumed: the adapter maps
it and the UI uses it as its ownership signal. v0.10.0 brought IANA
timezones (hans#81),
the attachments control
plane, the sandboxed stdio MCP pool, retention and the browser
sandbox/tools; v0.11.0 adds fail-closed config hot-reload and per-step
context refresh (hans#97). None changes the adapter's current wire
behaviour. The readiness matrix below records the
current Hans evidence for each issue.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `BACKEND_MODE` | `fake` | `fake`, `live` or `hans` |
| `HANS_URL` | `http://127.0.0.1:8787` | Internal Hans HTTP base URL; absolute http(s), no embedded credentials |
| `HANS_USERNAME` | `hans` | Hans service user the BFF authenticates as |
| `HANS_PASSWORD` | empty | Basic-auth password for that service user, BFF-side only |
| `HANS_MODEL` | empty | Legacy model fallback/default preference (deprecated). Prefer empty so `listModels` and prompt validation use Hans' `GET /api/models` catalogue; when the catalogue has entries, validation accepts any catalogue model and `HANS_MODEL` never rejects other ids. Only when the catalogue is empty is a synthesized `HANS_MODEL` entry emitted and validated. |

The BFF holds one Hans service user's credential server-side. The Basic header
is built once at adapter construction; the password never enters a URL, an
event, an error message or a log line, and upstream error text is stripped of
control characters and any echoed credential. The sanitizer replaces the full
Authorization header value, the base64 token and the raw password (each filtered
non-empty) with `[redacted]`; it replaces raw secrets first, collapses
whitespace, then replaces whitespace-collapsed secret variants too. A
streaming-safe variant redacts the same raw, JSON-escaped and
whitespace-collapsed secret set without collapsing or trimming content
whitespace and strips control characters other than `\n`/`\t`; streamed delta
buffers hold back at least the longest secret length minus one raw characters
and flush on the final assistant frame, done/error/interrupt and run end. That
sanitizer is applied to HTTP error text, emitted deltas and tool
inputs/outputs/errors, `executionFailed` messages, bounded-depth subagent
passthrough, transcript parts, session titles and schedule fields. The secret
set also includes JSON-escaped variants, and tool arguments are deep-sanitized
before serialization. Backend-controlled identifier fields (server version,
agent/session/message/tool/part and schedule ids) are sanitized on the way
out too; internal routing maps keep raw ids, so an id containing a secret is
emitted redacted and fails closed instead of leaking. A `hans` boot
without `HANS_PASSWORD` warns because Hans answers 401.

Hans owns its workspace per service user
(`/data/sandboxes/<username>/workspace` in the deployed container). The
deployment uses **per-user workspaces only** and never sets
`sandbox.sharedFolders` (owner decision 2026-12-17): chat files are bound into
that tree at `/workspace/chats/<session>/files/...`, the same path the BFF
uses, and both containers reference the same host source. A session directory
is the agent's default working directory, not its only reachable path; the
UID/ACL alignment and Landlock traversal of that nested bind are live host
checks in the runbook ([`38-hans-deployment.md`](38-hans-deployment.md)), never
a `0777` shortcut. `WORKSPACE_DIR` is still the BFF's display directory and
chat-files root, but `directory` on session create is not forwarded: Hans'
session API has no directory field. `model` is forwarded
on `createSession` and on normal prompt turns (Hans validates it against its
catalogue and answers `400` for unknown ids). Hans reports `model` in session
payloads, but `SessionInfo` has no `model` contract field, so it is not
normalized.

## Timeouts and size caps

- Non-stream requests (JSON and error bodies included) have a total
  `requestTimeoutMs` deadline, default `30_000` ms, via
  `AbortSignal.timeout(...)`. A timeout maps to
  `BackendError("unavailable", "Hans backend timed out")`.
- Turn streams have no total deadline. Each run gets an `AbortController` passed
  as the fetch signal, and an idle `streamIdleTimeoutMs` deadline (default
  `300_000` ms, longer than Hans step durations) covers response headers and
  resets on every SSE chunk/frame. Expiry aborts the run and fails it with
  `BackendError("unavailable", "Hans backend timed out")`; `prompt()` always
  clears `activeRuns` in `finally`.
- Response readers count raw bytes and abort past the cap: 16 MiB per SSE frame
  and 32 MiB per JSON or error body. Overflow maps to
  `BackendError("unavailable", "…oversized…")` and applies to `requestJson`
  text and `errorFromResponse` bodies too.

## Method map

Every method either maps to a Hans endpoint, returns an explicit empty list or
`not_found` for a surface Hans has no endpoint for, or fails with
`BackendError("unsupported", …)` citing the tracking issue in
`all-the-rest/hans`; nothing silently invents transcript data.

| `ChatBackend` | Hans source | Notes |
| --- | --- | --- |
| `info` | `GET /api/health` | Returns `mode: "hans"`, Hans `version`, BFF workspace |
| `listSessions` | `GET /api/sessions` | Includes subagent children; `parentID` from `parentId`; `branchOf`/`branchBefore` from `branch*`/`fork*` when present (fork marker wins over parent); complete `usage` mapped when present; `pinned`/`archived`/`paused` mapped from the row booleans (non-boolean reads as false); timestamps are epoch ms; records agent per session (OpenChat #80, pause #73) |
| `createSession` | `POST /api/sessions` `{title?, agent?, model?}` | Unknown agent/model (400) becomes `invalid`; `directory` ignored; records agent per session |
| `renameSession` | `PATCH /api/sessions/:id` `{title}` | Sends only `{title}`; foreign/unknown id is `not_found`; records agent from the response row. Hans PATCH also accepts `model`/`pinned`/`archived`; pin/archive go through `setSessionFlags` below, `model` stays unmapped (no contract field) |
| `setSessionFlags` | `PATCH /api/sessions/:id` `{pinned?, archived?}` | Sends only the flags the caller set (both absent fails locally as `invalid`, no request); answers the normalized row; Hans 400 (unknown field/non-boolean) maps to `invalid`, unknown id to `not_found`; implemented on `HansPhase3Surface` (`hans-phase3.ts`) so `hans.ts` stays in budget, and agent tracking is untouched (a flags write cannot change the agent) (OpenChat #80) |
| `pauseSession` / `resumeSession` | `POST /api/sessions/:id/pause\|resume` `{}` | Empty-object body only (Hans rejects any field with a strict 400); both idempotent, answering the normalized row with `paused` from the row boolean; unknown id `not_found`, foreign session is Hans 403 → `unavailable` via the client (owner decided host-side); implemented on `HansPhase3Surface` (OpenChat #73 backend; Pause menu UI later) |
| `deleteSession` | `DELETE /api/sessions/:id` | 204 |
| `putInstruction` | not wired | `unsupported`: Hans has per-agent instructions and rules (hans#64), but `putInstruction(sessionID,key,value)` is per-session entries and does not map; per-agent instructions have their own port methods below (OpenChat #73, hans#64) |
| `listMessages` | `GET /api/sessions/:id` (`messages[]`) | Normalization below; records agent from the detail row; skips roles the transcript cannot render |
| `forkSession` | `POST /api/sessions/:id/fork` `{beforeMessageId}` | Boundary must be a positive integer message id (contract string validated into a number, else `invalid` without a request); maps 201 session row to `SessionInfo` with `branchOf`/`branchBefore` and no `parentID`; unknown/foreign parent 404 → `not_found`; unknown boundary/message 400 → `invalid`; records agent (falling back to the source session's tracked agent) |
| `prompt` | `POST /api/sessions/:id/messages` or `/command` | Per-turn SSE consumed in the background; `delivery:"queue"` behind a Hans-accepted active local run forwards `delivery:"queue"` to `/messages` and maps Hans' 202 `{id,status:"queued",position}` to `{messageID:id,queued:true}`; before acceptance it stays `conflict`; see below |
| `interrupt` | `POST /api/sessions/:id/interrupt` | Captures the active run, marks it interrupted before the POST, aborts the stream after success; a failed POST calls `clearInterrupted()` and rethrows the mapped error |
| `listModels` / `hostDefaultModel` | `GET /api/models` | Maps `{data:[{id,label,providerId,providerName,default,contextLimit?}], default}`; `listModels` refreshes a cached catalogue, prompt validation reuses it, a missing model triggers one forced refresh and an empty cached catalogue is treated as a miss; default row flagged; `HANS_MODEL` is only an empty-catalogue fallback/default preference and never rejects other catalogue models (variant remains `unsupported`, hans#53) |
| `listAgents` | `GET /api/agents` | Maps `{id,name:id,description}` and drops `prompt`, `tools`, `canSpawn` |
| `listProviders` | `GET /api/admin/providers/status` | Maps `models[]` rows to provider entries (`connected = configured`), one `key` method with an `apiKey` secret field, `connections: []`; 403 returns `[]`; OAuth stays `unsupported` (hans#60) |
| `connectProviderKey` | `PUT /api/admin/providers/:modelId/key` `{apiKey}` | `answer`/`label` are not in Hans' strict body; 403 becomes `unsupported` (hans#60), 409 env-managed stays `conflict`; OAuth remains `unsupported` |
| `listPermissions` / `replyPermission` | `GET /api/sessions/:id/permissions`; `POST /api/sessions/:id/permissions/:id/reply` | List maps `data[]` with sanitized `detail` to `action`, `resources: []`; decision `once`/`always` -> `allow`, `deny` -> `deny`; 404/409 map to `not_found`/`conflict`; turn `permission_asked`/`permission_replied` frames emit `permission.asked`/`permission.replied` with sanitized ids/tool/detail and a successful reply emits `permission.replied` locally (the frame and local paths share an at-most-once tracker, last 256 ids); `expired`/`cancelled` frames omit `decision` and carry `outcome` |
| `listForms` / `replyForm` | `POST /api/sessions/:id/forms/:id/reply` `{answers}` | List stays `[]` (Hans has no form list route); reply forwards `answers`; 404/409 map normally; turn `form_asked`/`form_replied` frames emit `form.created`/`form.replied` (mapped fields sanitized) and a successful reply emits `form.replied` locally (at most once per form id across frame and local paths) |
| `listApps` / `connectApp` / `disconnectApp` | `GET /api/mcp/servers`; `POST /api/mcp/servers/:name/connect\|disconnect` | Maps statuses (`ready`->connected, `starting`/`backing-off`->pending, `failed`, `disabled`, `permission`->disabled, `needs_auth`->needs_auth) and skills; tools/agents are dropped from the list rows (not in `AppServer`; per-tool detail has its own methods below); toggle 403 becomes `unsupported` (hans#58) |
| `createMcpServer` | `POST /api/mcp/servers` | Sends only validated contract fields (`name`, `description?`, `transport:"url"`, `url` (https anywhere, http to loopback/LAN only with link-local 169.254.0.0/16 + fe80::/10 excluded, mirroring Hans' cloud-metadata guard), `auth?` none/header/bearer — Hans has no OAuth create kind; the header name is an RFC 7230 token and the auth value rejects control characters, mirroring Hans); 201 maps to `CreatedMcpServer` (starts `disabled`, `managedBy:"api"`); every failure is genericized to a fixed message by status (400 `invalid` "Hans rejected the MCP server configuration", 409 `conflict` "An MCP server with this name already exists", other HTTP `unavailable`) because Hans wording could echo the submitted credential — only the admin-only 403 keeps its `unsupported` mapping citing the admin requirement (`hans-mcp-admin.ts`, OpenChat #70 backend + UI wave). Since Hans v0.9.2 inventory entries emit `managedBy:"api"` for UI-created servers (hans#80; operator rows omit the field); the OpenChat UI reads that host field directly for Hans/fake; the interim browser-persisted name mark is kept only for the pinned live list, which omits owner fields (`docs/implementation/08-apps.md`; #67 removes that adapter) |
| `testMcpServer` / `reconnectMcpServer` | `POST /api/mcp/servers/:name/test\|reconnect` | Answers `McpServerTestResult` (`ready`/`needs_auth`/`unavailable`; `error` keeps only Hans' fixed probe code words `authentication_failed`/`timeout`/`unavailable`, anything else becomes the fixed generic "Hans could not connect to the MCP server" because stored credentials are unknown to the adapter; sanitized tool names only, `toolCount` counts returned names; reconnect adds `disabled` when present); a failed probe is a result, never a throw; 403 → `unsupported`, unknown server 404 → `not_found` (OpenChat #70) |
| `deleteMcpServer` | `DELETE /api/mcp/servers/:name` | Operator-managed servers answer Hans 409 → `conflict`; unknown 404 → `not_found`; 403 → `unsupported` (OpenChat #70) |
| `listMcpTools` | `GET /api/mcp/servers/:name` | Detail maps field-by-field (`status`/`protocolVersion`/`eventsCapable`/`disabled`/`description` + sanitized tool rows: classification as reported, never upgraded; `inputSchema` deep-sanitized and replaced by the truncated marker past 16 KiB serialized); visibility is Hans' uniform 404 → `not_found` (`hans-mcp-tools.ts`, OpenChat #71 backend; drill-in UI later) |
| `refreshMcpTools` / `approveMcpTools` | `POST .../refresh`; `POST .../approve` `{tools[]}` xor `{all:true}` | Both answer the refreshed detail; changed/new tools come back `pending-review`, never silently enabled; mutations are admin-only (403 → `unsupported`) (OpenChat #71) |
| `setMcpToolPolicy` | `PATCH .../tools/:tool` `{enabled?, mode?}` | Non-empty patch enforced locally (`invalid`); enabling a pending tool is Hans 409 → `conflict`; answers the refreshed policy row (OpenChat #71) |
| `runMcpTool` | `POST .../tools/:tool/run` `{arguments, approved?}` | Success answers the sanitized result; disabled/pending/block and ask-without-approval stay Hans 409 → `conflict`, with the approval-required variant pinned to the adapter's fixed wording; 403 → `unsupported` (OpenChat #71) |
| `getAgentInstructions` / `putAgentInstructions` | `GET/PUT /api/agents/:id/instructions` `{instructions}` | Per-agent standing text (distinct from per-session `putInstruction`); the 8000-character cap is enforced locally before any request (`invalid` past it, blank clears) and by the BFF schema; unknown agent is Hans' fixed 400 → `invalid`; reads pass the redaction-only stream sanitizer (secrets replaced, multi-line layout preserved with CR/CRLF normalized to LF first, unlike the display sanitizer's flattening) and are capped at 8000 code points, the same codepoint count the write cap enforces (`hans-policy.ts`, OpenChat #73 backend; editor UI later) |
| `listRules` / `createRule` / `updateRule` / `deleteRule` | `GET/POST /api/rules`; `PATCH/DELETE /api/rules/:id` | Rules map to the contract (`actionPattern{tool?,server?,resource?}`, mode auto/explicit-only/ask/handoff, optional note, epoch-ms stamps); update is partial (`note:null` clears, absent keeps); foreign/unknown id 404 → `not_found` (owner decided host-side) (OpenChat #73) |
| `listSessionHandoffs` / `markHandoffHandled` | `GET /api/sessions/:id/handoffs`; `PATCH .../handoffs/:handoffId` `{status:"handled"}` | Handoff rows map with deep-sanitized `detail`; handled is the only mark the host accepts; unknown session/handoff follow Hans 404 → `not_found` (OpenChat #73) |
| `search` | `POST /api/search` `{query,limit,sources}` | Filters requested sources to `chats`/`workspace`, returns `available:["chats","workspace"]`, `failed:[]`; maps workspace and chat hits (all strings sanitized/truncated) (hans#59) |
| `sessionContext` | `GET /api/sessions/:id/context` | Reads `{usage, streaming,...}` once; 404 → `not_found`; `usage` maps only a complete `TokenUsage` (all five finite non-negative integer counters, not all zero), otherwise `null` (never invents zeroes for Hans' omitted fields); `streaming` is host boolean `streaming` (Hans `agent.is_busy`, non-boolean = false) OR adapter-local active run; additive `model`/`contextLimit`/`compaction` are ignored (no contract fields); `/context` has no agent field, so an untracked session triggers one single-session detail fetch (`GET /api/sessions/:id`) to cache its agent, and tracked sessions skip the probe (hans#54); Hans' session list itself still has no pagination (upstream issue candidate — the adapter caps normalized list rows at 1000) |
| `compact` | `POST /api/sessions/:id/compact` | Body maps `id` → `idempotencyKey` and forwards `reason`; `waitMs` is dropped because Hans compacts synchronously and returns the terminal outcome; 200/201 `{status:"compacted",id,summary}` → `{status:"ended",id,summary?}` (id/summary sanitized); 409 → `conflict`, 404 → `not_found`, 400 (including `nothing to compact`) → `invalid`; malformed success → `unavailable` (hans#54) |
| `listSchedules` | `GET /api/automations` | Prompt automations whose `automationSessionLinks` include the requested session (`sessionId` or `action.to.session`); returned `sessionID` is the requested session; concurrent list reads share one in-flight request until settled |
| `createSchedule` | `POST /api/automations` | `ends` resolved with `scheduleEndsMillis` into `trigger: {type:"at", at}` plus prompt action |
| `pauseSchedule` / `resumeSchedule` | `POST /api/automations/:id/pause\|resume` | Mapped automation; a 403 tagged `AutomationsDisabled` becomes `unsupported` (any other 403 stays `unavailable`) |
| `deleteSchedule` | `DELETE /api/automations/:id` | 200 `{ok:true}` |
| `listAutomationRuns` | `GET /api/automations/:id/runs?limit=` | Newest first; `limit` defaults to 20 and is clamped to 1–100 before sending (above-cap clamps, invalid never sent); maps each row (`id` stringified, sanitized/bounded strings, absent `output`/`error`/`messageID` previews stay `null`, rows without a usable `id`/`automationId` skipped); 403 tagged `AutomationsDisabled` → `unsupported` (other 403s stay `unavailable`), unknown automation → `not_found`; implemented on `HansPhase3Surface` with normalizers in `hans-schedules.ts` (OpenChat #77 backend; the history view is a later UI wave) |
| `listJobs` | `GET /api/jobs?limit=200` | Maps `shell`/`subagent`/`image` kinds and `running`/`finished`->completed/`failed`->error; `turn`/`automation` rows skipped (contract has no matching kind); `sessionId:null` becomes `""` |
| `listWorktrees` / `createWorktree` / `removeWorktree` | `GET/POST/DELETE /api/worktrees` | Hans relative paths become absolute contract `directory` and are converted back for delete; create forwards `branch`/`from` and rejects `name` as `unsupported` (hans#59); dirty 409 without `force` maps to `WorktreeDirtyError` |
| `listInbox` / `cancelQueued` | `GET /api/sessions/:id/inbox`; `DELETE /api/sessions/:id/inbox/:entryId` | List maps `data[]` (`id`,`text`,`model`,`createdAt`) to `InboxEntry` (`kind:"user"`, `delivery:"queue"`, sanitized bounded text/ids, model dropped, malformed rows skipped); cancel maps 200 `{cancelled:true}` to `void`, 404 → `not_found`; entry ids are the ids returned by queued prompts (hans#57) |
| `subscribe` | per-turn SSE + `GET /api/events` | Adapter fan-out of synthesized `EventEnvelope`s (including gate frames) plus the lazily-started global consumer (`hans-global-events.ts`): one stream for all subscribers, `?since=` replay, seq dedup, `resync_required` swallowed with seq reset, bounded backoff; only non-locally-synthesized types forward (table below) (hans#51) |

Pin/archive are wired backend-side (OpenChat #80): the contract carries
`pinned`/`archived` on `SessionInfo`, the port has `setSessionFlags`, and the
BFF answers `PATCH /api/sessions/:id` flag updates (a mixed title+flags body
is rejected). Session normalization maps the row booleans (anything
non-boolean reads as false). Hans' `GET /api/sessions?archived=` filter is
not forwarded — `listSessions` stays unfiltered; archived filtering is left
to the later UI wave, as are the Pinned section and title-menu actions.

MCP admin/tool and owner-policy surfaces are wired backend-side the same way
(OpenChat #70/#71/#73): contracts carry `paused` on `SessionInfo` plus the
create/test/tool-policy/instructions/rule/handoff types, the port has the
methods in the table above, and the BFF answers `POST /api/apps` (create,
201), `POST /api/apps/:name/test|reconnect`, `DELETE /api/apps/:name`,
`GET /api/apps/:name/tools`, `POST .../tools/refresh|approve`,
`PATCH .../tools/:tool`, `POST .../tools/:tool/run`,
`POST /api/sessions/:id/pause|resume`, `GET|PUT /api/agents/:id/instructions`,
rules CRUD under `/api/rules` (201 on create) and
`GET|PATCH /api/sessions/:id/handoffs[/:handoffID]`. Every mutation on
these surfaces — plus the `GET /api/apps/:name/tools` read — shares the
apps-action throttle (10 per 60 s per address, counted before any body is
read); plain reads (`/api/apps`, instructions/rules/handoff GETs) stay
unthrottled. Successful create/delete/reconnect invalidate the apps snapshot;
create is the one deliberate exception to the connect/disconnect
snapshot-authorisation because the server must not exist yet. Adapter errors
keep the global BFF status mapping (400/404/409/501/502) with fixed,
sanitized messages only — the create credential never comes back. The fake
backend mirrors the semantics in memory (operator-managed seeded rows refuse
deletion, created rows start disabled with a pending probe tool, refresh is
a deterministic re-read, runs echo their arguments behind the same policy
gates, paused sessions refuse prompts with `conflict`). The live adapter
implements only MCP create/delete through the pinned client's experimental
add/remove endpoints (remote config, OAuth explicitly disabled, bearer/header
mapped to headers, status re-read from the list); probe/reconnect, per-tool
surface, pause, instructions, rules and handoffs all answer `unsupported`
with the accurate reason because the pinned client/Host agents are
config-defined and expose no such APIs. Reset-to-pending-review and
approve-one routes are deliberately not ported: bulk approve covers one tool,
and reset has no consumer in the waves so far. All UI (Add dialog, tool
drill-in, instructions/rules editors, Pause menu) is later waves.

## Session transcripts

Hans message rows use integer ids and roles `user`, `assistant`, `tool`,
`ui`, `system`, `command` and `note`. Mapping is tolerant: unknown or malformed
rows are skipped, ids are stringified losslessly, timestamps are epoch ms, and
normalization is deterministic. All user-visible strings pass through the
sanitizer.

- `user`: always one text part (empty text included, matching live mode).
- `assistant`: non-empty content becomes a text part; every `tool_calls` entry
  becomes exactly one `ToolPart` with `id`/`callID` from the call id, `name`
  (fallback `tool`), `input = JSON.stringify(arguments)` and `startedAt` from
  the message. Parts start `running` when no result row exists.
- `tool`: pairs by `tool_call_id` to that `ToolPart` and fills completion time.
  An unmatched row is appended to the most recent assistant message as its own
  tool part using `name`; a tool row with no preceding assistant message is
  dropped because no message owns it.
- `system`: kept as a system text message. `ui`: non-empty content becomes an
  assistant text part as a v1 fallback for typed UI blocks; empty rows skip.
- `command`, `note` and unknown roles are skipped in transcripts.

### Tool error heuristic

Until Hans v0.9.2 the persisted `tool` row had no `ok` flag; only the live
`tool_result` frame did. `agent.rs` writes failed tool results as
`Error: {message}` (including the rate-limit failure), so the transcript
maps trimmed content starting with `Error: ` to `status: "error"` with
`error` only, and all other content to `status: "success"` with `output`
only. A successful tool whose literal output starts with `Error: ` would be
misclassified by this heuristic. Since v0.9.2 Hans persists the result flag
as `ok` on tool rows written by turns (hans#74; omitted for non-tool and
pre-existing rows). The transcript now prefers that flag and
keeps the `Error:` heuristic only as the fallback for legacy rows without it.
The live stream trusts the frame's `ok` boolean instead.

## Prompt turns and synthesized events

Clients trim prompt text. A leading `/name` (not `//`) routes to
`/api/sessions/:id/command` with the lowercased first token as `command` and
the trimmed remainder as `arguments`. `//text` strips one leading slash and is
sent as a normal `/messages` prompt.

- `delivery: "queue"` with no active local run starts immediately (the BFF
  prompt route's queue default keeps working). Queueing *behind* an active
  local run forwards the normal `/messages` body with `delivery: "queue"` (and
  the validated `model` when present) and maps Hans' 202
  `{id,status:"queued",position}` to `PromptResult {messageID:id,queued:true}`;
  a 409 queue-full answer stays `conflict`, and a malformed enqueue body is
  `unavailable`. Queue forwarding is gated on Hans acceptance: the adapter
  records a session as accepted on the run's first acceptance signal and
  clears that mark in the same `finally` that clears `activeRuns`, so a queue
  prompt during the pre-acceptance window stays `conflict` instead of racing a
  not-yet-busy host into an SSE response. Slash commands have no Hans queue
  flag, so queueing a command behind an active run stays `conflict`; non-queue
  prompts in an active session stay `conflict` without a request (hans#57).
- Agent handling: session reads (`listSessions`, `createSession`,
  `listMessages` detail, `forkSession` response and the slash-command detail
  read) track `sessionID -> agent`. `/context` carries no agent field, so
  `sessionContext` fetches the single session detail (`GET /api/sessions/:id`)
  once when the session is not yet tracked and caches the agent in the tracked
  map; tracked sessions skip the probe. If `prompt()` has an `agent` and the
  tracked agent differs, it throws
  `unsupported` ("Hans cannot switch the agent mid-session; start a new chat
  (hans#53)"); an equal agent or an untracked session proceeds. The untracked
  case remains a limitation for direct callers that never read the session or
  called `sessionContext`.
- Model handling: a model or `modelRef` must be in the Hans `/api/models`
  catalogue (fetched on demand; a missing id forces one refresh, and an empty
  cached catalogue is refetched as a miss); unknown ids are `invalid`. When the
  deprecated `HANS_MODEL` is set and the catalogue has entries, validation
  derives from the catalogue too (other catalogue ids proceed; `HANS_MODEL` is
  only a fallback/default preference). When the catalogue is empty, a
  synthesized `HANS_MODEL` entry is validated as before. A valid requested
  model is forwarded as `model` on normal `/messages` turns (slash commands
  have no model field). A prompt variant (including `modelRef.variant`) is
  `unsupported` with hans#53, because Hans has no variant capability rather
  than a bad request. A second prompt in an active session is `conflict`.
- A normal turn resolves `PromptResult.messageID` on the first SSE `user`
  frame, which also emits `session.execution.started`. A slash command stream
  has no `user` frame: it adopts the first `note` message id, or after `done`
  reads the session detail for the latest stored `command` row id (updating the
  tracked agent), falling back to a synthetic id so the call never hangs.
- Incremental provider deltas (`text_delta`, `reasoning_delta`) emit
  `session.text.delta` and `session.reasoning.delta` with a stable per-message
  `partID` (`<messageId>_text_0` / `<messageId>_reasoning_0`; ordinals are
  fragment order, not part indexes) and streaming-safe sanitized deltas. Raw
  fragments accumulate per `(messageId, kind)` with holdback so secrets split
  across frames are redacted, while content whitespace is preserved; buffers
  flush on the final `assistant` frame, done/error/interrupt and run end before
  suppression decisions. Hans still sends the final whole `assistant` frame
  after those deltas: its text is suppressed only when non-empty raw text
  fragments were seen for that message id (whitespace-only fragments count;
  empty raw fragments do not), while tool calls are still processed. If no
  deltas arrived (older/synthetic streams), an `assistant` frame still emits
  one `session.text.delta` with the whole message text.
- `tool_args_delta` fragments are accumulated per raw tool-call id; the final
  input is stream-safe sanitized (no whitespace collapse inside JSON strings):
  parsed JSON is deep-sanitized and re-serialized, otherwise the raw string is
  stream-sanitized. The final `tool_call`/assistant tool call uses the frame's
  full `arguments` when present, otherwise the accumulated fragments.
  `tool_call` and `tool_result` frames update the same tool part shape; results
  carry `endedAt` and `output` or `error` by `ok`.
- Gate frames `permission_asked`, `form_asked`, `permission_replied` and
  `form_replied` translate to `permission.asked`, `form.created`,
  `permission.replied` and `form.replied` with sanitized ids, tool, detail and
  form fields; the reaction is emitted before the turn continues. Replied
  events (`permission.replied`/`form.replied`) pass through the bounded
  at-most-once tracker shared with local replies, so frame plus local paths
  emit one event per request/form id (local reply remains the fallback when
  no frame arrives).
- A `subagent` frame updates the tracked `task` tool call when one is pending;
  otherwise it is forwarded as the extension envelope `session.subagent`, with
  string values deep-sanitized at bounded depth. `ui`, `step`, `goal` frames
  are ignored in v1; `note` adopts slash ids.
- An `error` frame after acceptance emits `session.execution.failed`
  (`retryable: false`) and suppresses completion success. Every terminal event
  is emitted exactly once. An interrupted turn emits `session.interrupted` (a
  `done` arriving while the interrupt POST is pending still sees the
  pre-marked flag). A normal end emits `session.message.completed` (when an
  assistant message is known) followed by `session.execution.succeeded`.
- Transport failures, stream end before acceptance and pre-acceptance `error`
  frames all reject the prompt with `unavailable`. If the run already started
  (for example an assistant frame arrived before `user`) it emits
  `session.execution.failed` (or `session.interrupted` when marked) before
  rejecting, in both `finish()` and `reject()`.

Only one turn per session runs through the adapter at a time (queued prompts
are held by Hans, not run locally). The global `GET /api/events` consumer
(hans#51) runs alongside per-turn synthesis — see the phase-4 section below for
the forwarding table and dedup rules; it never re-emits what `HansRun`, the
gate frames, or local gate replies already synthesize.

## Phase-2 mapping choices and limits

- Every Hans-controlled id and text field passes the sanitizer; sanitized ids
  fail closed if empty, while internal dedup/accumulation maps keep raw ids.
- Streaming deltas: the streaming-safe sanitizer redacts raw, JSON-escaped and
  whitespace-collapsed secret variants without collapsing layout whitespace and
  strips controls except `\n`/`\t`; `splitStream` holds back at least
  `maxSecretLength - 1` raw characters and stops at a partial secret, so a
  secret split across text, reasoning or double-spaced fragments never reaches
  an emitted delta. Final whole-assistant text is suppressed only after the
  buffered deltas for that raw message id were flushed and raw non-empty text
  was seen; whitespace-only fragments count and empty raw fragments do not.
  Tool args preserve whitespace inside JSON string values; parsed JSON is
  deep-sanitized, malformed raw input is stream-sanitized.
- Permissions: `detail` becomes sanitized `action` (string or JSON string of the
  bounded detail); `resources` is empty because Hans has no structured resource
  list; host-reported `createdAt`/`expiresAt` are carried as optional
  contract fields and mapped when finite positive (#110). Hans's
  `permission_asked` turn frame carries only `sessionId`/`requestId`/`tool`, so
  `permission.asked` uses a frame `detail` when present and otherwise falls
  back to the sanitized tool as `action`; the missing detail is not invented.
  `permission_replied` maps `allow` to contract `once` and `deny` to `deny`;
  Hans `expired`/`cancelled` close a gate without a user denial, so they omit
  `decision` and carry the sanitized Hans `outcome` while still clearing the
  card. Successful replies emit `permission.replied` locally too (decision is
  the requested `once`/`always`/`deny`). Frame and local paths share a bounded
  last-256-id tracker so each request id emits `permission.replied` at most
  once; the web records the denial notice once per request id and only for a
  real `decision: "deny"`, never for `expired`/`cancelled`.
- Forms: Hans has only `POST /api/sessions/:id/forms/:id/reply` and no form
  list route, so `listForms` stays `[]`. `form_asked` maps `formId` -> `id`,
  `question` -> `title`, field `id` -> `key`, `label` -> `title`,
  `text` -> `string`, `select` -> `string` with options, `multi` ->
  `multiselect` with options (option value and label both the sanitized Hans
  string), and `required` when true; unknown field types and fields without a
  contract slot are dropped. `form_replied` and successful replies emit
  `form.replied` at most once per form id through the same bounded tracker.
- MCP: `permission` server rows are kept as `disabled` because the contract has
  no permission state; `needs_auth` maps directly; statuses without a contract
  equivalent are skipped. Toggles are admin-only in Hans and map 403 to
  `unsupported` (hans#58).
- Jobs: kinds `turn` and `automation` are skipped rather than relabelled because
  `BackgroundJobKind` only allows `shell`/`subagent`/`image`; unknown statuses
  are skipped. Worktrees: `head`/`detached` have no contract fields; `name` on
  create is rejected as `unsupported` because Hans accepts only `branch`/`from`.
  Search: Hans has no `/apps` or web search; only requested chats/workspace
  sources are sent, and a chat hit's `title` is the sanitized session id because
  Hans returns no session title. `role`/`truncated` are dropped.
- Providers: each Hans model row maps to one provider entry keyed by model id;
  Hans has no connection records, so `connections` is `[]` and `connected`
  mirrors `configured`. Admin 403 on list returns `[]`; on key PUT it becomes
  `unsupported` (hans#60). OAuth methods are not advertised or implemented.

## Phase-3 mapping choices and limits

- Context usage: Hans' `consumer_usage` omits counters the provider did not
  report (absent stays absent, never invented zeroes) and may be `null`.
  Contract `TokenUsage` requires all five counters, so the adapter maps only a
  complete payload of finite non-negative integer counters (omitting all-zero
  reports) and otherwise returns `usage: null`; no zero is substituted. The
  BFF soft cap therefore treats incomplete usage as unknown. `streaming` is
  true when either the host reports boolean `streaming: true` (Hans
  `agent.is_busy`) or the adapter has an active local run; non-boolean host
  values count as false. `sessionId`/`model`/`contextLimit`/`compaction` are
  ignored because `SessionContext` has only `usage` and `streaming`.
  `/context` has no agent field, so when the session is not yet tracked the
  adapter does one best-effort `GET /api/sessions` lookup to cache its agent;
  the map makes later calls probe-free while the `/context` 404 semantics are
  unchanged.
- Compaction: Hans' body has a single idempotency field named
  `idempotencyKey`, so `CompactOptions.id` maps there and `reason` is forwarded
  (Hans validates it and currently records no reason itself). `waitMs` is
  omitted because Hans compacts synchronously and the response is already the
  terminal result; success maps `status:"compacted"` to contract
  `status:"ended"` with sanitized `id`/`summary`. `nothing to compact` is a
  Hans 400 and maps to `invalid`; busy 409 maps to `conflict`.
- Fork and sessions: Hans message ids are integers, so the contract's string
  `beforeMessageID` is validated as a positive safe integer and sent as
  `beforeMessageId`; invalid values fail locally as `invalid`. Session
  normalization prefers `branchOf`/`branchBefore` aliases (falling back to
  `forkOf`/`forkBeforeMessageId`) over `parentID`, maps complete `usage`
  when present, and maps `pinned`/`archived` from the row booleans
  (non-boolean reads as false) (#80).
- Inbox: Hans inbox rows are user prompts only (automation inbox entries are
  separate and not listed by this route), so every entry maps to `kind:"user"`,
  `delivery:"queue"`, with sanitized text bounded to 128 * 1024 UTF-16 code
  units (a character/code-unit bound, not a UTF-8 byte claim; oversized text
  is sliced to the cap minus one unit plus an ellipsis), ids bounded at 200
  characters (malformed/overlong ids skipped), and `model` dropped because
  `InboxEntry` has no field for it.
- MCP #63: Hans ships per-tool detail/approve/patch/reset/run routes
  (`docs/mcp-tools.md`). Since OpenChat #71 (backend wave) the contract and
  port carry the detail surface (`listMcpTools`/`refreshMcpTools`/
  `approveMcpTools`/`setMcpToolPolicy`/`runMcpTool`), so the adapter maps
  those routes field-by-field in `hans-mcp-tools.ts` instead of dropping
  the additive fields; `AppServer` list rows still carry no tools, and the
  reset route stays unported (no consumer yet). The drill-in UI is a later
  wave.
- Pin/archive (#80) and automation run history (#77): `setSessionFlags`
  PATCHes only the set flags and answers the normalized row; Hans' fixed 400
  (unknown field/non-boolean) maps to `invalid` and an empty flag set fails
  locally. `listAutomationRuns` sends Hans' `?limit=` clamped to 1–100
  (default 20) and maps rows with every string sanitized: `trigger`/`action`/
  `outcome` bounded to 40 characters, `output`/`error` previews bounded to
  2000 UTF-16 code units in total (ellipsis included) with whitespace
  collapsed by the sanitizer — diagnostic excerpts, not verbatim output,
  even though Hans seals previews at 32 KiB. Absent previews stay `null`;
  rows without a usable `id`/`automationId` (sanitized, ≤200 chars) are
  skipped. Both methods live on `HansPhase3Surface` (the `hans.ts` facade is
  at its file budget); the BFF routes are `PATCH /api/sessions/:id` (flags)
  and `GET /api/schedules/:id/runs`. The Pinned section/menu (#80 UI) and
  the run-history view (#77 UI) are later waves.
- Session pause/resume (#65), MCP create/test/reconnect/delete (#62) and
  per-agent instructions/rules/handoffs (#64) are wired backend-side since
  the OpenChat #70/#71/#73 wave (see the method map): pause answers the
  normalized row and a prompt against a paused session surfaces Hans' fixed
  409 as `conflict` with the pinned wording `session is paused`; per-agent
  instructions keep their own port methods because `putInstruction` is
  per-session entries and must not be overloaded. The browser/computer
  surface (#66) stays deferred by Hans design, docs only.

## Phase-4 mapping choices and limits (global events, hans#51)

`HansGlobalEventsConsumer` (`hans-global-events.ts`) is owned by `HansBackend`
and starts lazily on the first live `subscribe()` — construction fetches
nothing, so booting with Hans down cannot fail or hot-loop, and local per-turn
synthesis keeps working while the consumer retries in the background. One
stream serves every subscriber; `HansBackend.dispose()` aborts it and the
server shutdown path (`app.stop()` in `apps/server/src/app.ts`) calls it. The
first connect is live-only (no `since=`): events
published before the first subscribe are not replayed, and the web snapshot on
load covers that gap. Reconnects pass `?since=<lastSeq>` (safe-integer seqs
only — poisoned values like 1e21 or overflowed `evt_` ids never advance it);
frames with `seq <= lastSeq` are dropped (at-least-once replay dedup); `: ping` comments
and SSE `id:` lines are ignored by the shared SSE parser, and the idle timeout
is the client's stream idle deadline (Hans pings every 15 s), and the same
deadline bounds the header phase (a socket that never answers headers is
aborted and treated as a disconnect, mirroring the turn path). Backoff starts
at 250 ms, doubles to a 30 s cap with jitter (0.5–1.0× the base, capped), and
resets only after a sustained connection established within that attempt
(30 s uptime of that connection or 100 frames on it; the counters reset per
attempt, so an outage following a healthy connection doubles again instead
of pinning at the floor); the
wait is injectable via `globalEventsDelay` for tests. Transport and
401/403 failures stay internal — backoff only, never thrown into `subscribe()`
and never logged with credentials. Forwarded envelopes keep the HansEvents
`hans-N` counter ids; Hans' `evt_<seq>` is used only for `since` resume.
`resync_required` has no contract type and no web handler, so it is swallowed
and seq tracking resets to its seq. Swallowing does not reconnect the browser
EventSource — the BFF queue stays open — so recovery is via the next
snapshot/reload, as with any missed push.

### Global-events guarantees

- **Backpressure.** Each subscriber queue holds 256 events; overflow seals the
  queue (buffered events drain, then the iterator ends), the
  `FallbackObserver` resubscribes after its reconnect delay (dropping browser
  queues), and the browser reconnects and refetches its snapshot. Sealed
  queues are pruned from the fan-out when they drain or next emit, and the
  global dispatch yields every 64 frames so a healthy consumer drains inside
  one coalesced chunk instead of sealing.
- **Ordering.** Sequence order holds only within the global stream itself
  (`seq <= lastSeq` replays are deduped; unsequenced frames bypass dedup).
  There is no ordering guarantee against per-turn synthesized events — the two
  streams race into the same fan-out, so a consumer that needs consistency
  refetches the snapshot.
- **Resync.** `resync_required` is swallowed (no contract event) and seq
  tracking resets to its seq. The browser stream stays open, so the gap
  heals only on the next snapshot/reload; state may be stale until then.
- **Permanent auth failure.** 401/403 are treated as ordinary disconnects:
  the loop backs off and retries indefinitely with nothing surfaced to
  subscribers, the UI or the log (no log line is emitted). The failure is
  observable only as missing push events plus repeated `/api/events`
  attempts upstream; per-turn local events keep working.

| Hans type | Forwarded as | Data (sanitized, bounded) | Justification |
| --- | --- | --- | --- |
| `session.created` | `session.created` (`EVENT.sessionCreated`) | `{sessionID, agent?}` | No local emitter: `createSession`/`forkSession` return the row but emit nothing, so forwarding cannot duplicate; seq dedup covers replay |
| `session.deleted` | `session.deleted` (`EVENT.sessionDeleted`; no web consumer yet) | `{sessionID}` | `deleteSession` emits nothing locally |
| `session.updated` | `session.updated` (`EVENT.sessionUpdated`) only when `fields` intersects `{model,pinned,archived,paused}` | `{sessionID, fields, paused?, pinned?, archived?, model?}` (fields filtered, deduped, capped at 4; values only for forwarded fields, bounded) | The broadcast carries field names plus the changed values (hans#73): booleans pass only as booleans, `model` is sanitized and capped at 200, `title` is dropped because `renameSession` returns the full `SessionInfo` to its caller (external title-only changes surface on next list/reload). The web applies a pushed `paused` value to its session row instead of re-reading the list; hosts without values keep the re-read fallback |
| `session.compacted` | `session.compaction.ended` | `{sessionID, compactionId}` | `compact()` emits nothing; Hans publishes only for a newly stored compaction; no summary/reason rides the payload, so none is invented |
| `queue.enqueued` | `session.inbox.enqueued` | `{sessionID, messageID: entryId, kind:"user", delivery:"queue", created?}` | The adapter emits no inbox events; Hans payloads carry no text, so entries announce ids only (web renders its pending placeholder, reload fills text) |
| `queue.delivered` | `session.inbox.delivered` | `{sessionID, messageID: entryId}` | Clears the web inbox marker; the per-turn user frame covers transcript content separately |
| `queue.cancelled` | `session.inbox.cancelled` | `{sessionID, messageID: entryId}` | `cancelQueued` emits nothing locally |
| `automation.delivered` | `automation.delivered` (`EVENT.automationDelivered`) | `{sessionID, automationId}` | Automation lifecycle push; no local synthesis exists |
| `automation.run.finished` | `automation.run.finished` (`EVENT.automationRunFinished`) | `{automationId, run?, outcome?, trigger?, action?, durationMs?}` | Automation lifecycle push (ids/metadata only); full detail is available from the run-history API wired for OpenChat #77 (view UI later) |
| `resync_required` | — swallowed, seq reset | — | No contract resync type/web handler; see above |
| `message.added`, `run.started/finished/failed/interrupted` | dropped | — | Synthesized per turn by `HansRun` (execution/text/tool events from turn SSE); global payloads carry no delta content |
| `permission.asked/replied`, `form.asked/replied` | dropped | — | Synthesized from gate turn frames and local replies behind the bounded at-most-once gate tracker (frame + local paths) |
| `handoff.requested` | dropped | — | No contract type; the denial reaches the transcript as turn text |

## HTTP error mapping

| Hans response / failure | `BackendError` |
| --- | --- |
| fetch rejection, timeout, invalid JSON, 5xx, 401, 403, 429 | `unavailable` (auth failures use fixed wording; timeouts use `Hans backend timed out`; 429 mentions rate limit) |
| oversized JSON or error body | `unavailable` with "oversized" |
| 404 | `not_found` |
| 400 | `invalid` with sanitized Hans message (capped at 300 characters after sanitizing; error bodies are read under a 64 KiB cap) |
| 409 | `conflict` (dirty worktree remove becomes `WorktreeDirtyError`) |
| automations 403 tagged `AutomationsDisabled` | `unsupported` (any other 403 stays `unavailable`) |
| admin providers GET 403 (`listProviders`) | `[]` (surface hidden) |
| admin providers key PUT 403 / MCP toggle, create/test/reconnect/delete and per-tool mutation/run 403 | `unsupported` (admin service user required) |

## Phase 2/3/4 readiness matrix (hans#51–#66)

Truthful state against the local `/projects/hans` tree read on 2026-12-15
(hashless because the integration tree advances between commits; pause/resume,
MCP admin, per-tool controls and the #66 deferral are present), with Hans file
evidence. "Landed in Hans, not wired" means Hans has the route/store/tests and
the adapter deliberately stubs or defers it because the contract has no method
or field; the stub message does not claim Hans lacks the endpoint.

| Hans issue | Hans evidence | Adapter status | Notes / unwired remainder |
| --- | --- | --- | --- |
| #51 global SSE events | `src/events.rs`, `src/events_http.rs`, `src/http.rs` `/api/events`, `docs/events.md`; `tests/decide_events.rs`, `tests/wave0_http.rs` | Wired (phase 4) | `hans-global-events.ts`: lazy single consumer on first `subscribe`, `?since=` reconnect, seq dedup, `resync_required` swallowed with seq reset, 250 ms→30 s backoff with jitter resetting only after a sustained connection established within that attempt (30 s/100 frames, counters reset per attempt), header-phase deadline, sanitized allowlisted forwarding only (session created/deleted, filtered session.updated, compacted→compaction.ended, queue→inbox, automation delivered/run-finished); run/message/permission/form types dropped as locally synthesized; no contract resync type, browsable consumers for deleted/updated/automation extensions pending |
| #52 streaming deltas | `src/agent_stream.rs`, `src/provider_stream.rs`, `src/provider.rs`; `tests/streaming_models.rs` | Wired | `hans-deltas.ts`, `hans-sanitize.ts`, `hans-run.ts`; streaming-safe holdback redacts split secrets without collapsing whitespace; final whole-assistant text suppressed only when streamed text was accounted for; tool args stream-safe |
| #53 models catalogue/selection | `src/models.rs`, `src/models_http.rs`, `src/session_http.rs`, `src/http.rs`; `tests/streaming_models.rs`, `tests/wave0_http.rs` | Wired | `hans-models.ts`, `hans.ts`, `hans-turn.ts`; cache invalidates on miss and empty result; `HANS_MODEL` is legacy empty-catalogue fallback/default preference only; variants unsupported; session `model` not in `SessionInfo` |
| #54 usage/context/compaction | `src/compact_http.rs`, `src/compaction_store.rs`, `src/agent_helpers.rs`, `src/provider.rs`; `tests/compact_context.rs` | Wired | `hans-phase3.ts`, `hans-normalize.ts`, `hans.ts`; `sessionContext` reads `/context` (complete `TokenUsage` only, else `null`; host `streaming` OR local active run), one single-session detail fetch caches an untracked session's agent; `compact` maps `id`→`idempotencyKey`, forwards `reason`, drops `waitMs`, maps synchronous `compacted` to `ended`; additive `/context` fields ignored (no contract fields) |
| #55 fork/pin/archive | `src/fork_store.rs`, `src/session_http.rs`, `src/models_http.rs`, `src/http.rs`; `tests/fork_pin.rs` | Wired (fork; pin/archive backend) | `forkSession` posts integer `beforeMessageId` and maps `branchOf`/`branchBefore` (`hans.ts`, `hans-normalize.ts`); session normalization maps branch aliases, complete usage, and `pinned`/`archived` row booleans. Pin/archive wired for OpenChat #80: contract fields + `setSessionFlags` port (`hans-phase3.ts` PATCHes only the set flags, answers the normalized row) + BFF `PATCH /api/sessions/:id`; the `?archived=` list filter is not forwarded and the Pinned-section/menu UI is a later wave |
| #56 permission/question gates | `src/gates.rs`, `src/gate_store.rs`, `src/gate_http.rs`, `src/http.rs`, `docs/tool-gates.md`; `tests/gates.rs` | Wired | `hans-gates.ts`, `hans-gate-frames.ts`, `hans-gate-replies.ts`, `hans-phase2.ts`; `listPermissions`/`replyPermission`/`replyForm`; turn `permission_asked`/`permission_replied`/`form_asked`/`form_replied` frames map to normalized sanitized events; frame and local reply paths share a bounded last-256-id tracker so `permission.replied`/`form.replied` fire at most once per id (local remains fallback without a frame); `expired`/`cancelled` omit `decision` and carry `outcome`, and the web shows a denial notice once per request id only for a real deny; `listForms` stays `[]` because current Hans has no form list route; `resources:[]` and action fallback documented |
| #57 queued prompts/inbox | `src/queue_store.rs`, `src/queue_http.rs`, `src/agent_helpers.rs`, `src/agent.rs`, `docs/events.md`; `tests/queue_prompts.rs` | Wired | `hans-phase3.ts`, `hans-turn.ts`; queue-behind-active forwards `delivery:"queue"` only after Hans accepted the active run and maps 202 to `{messageID,queued:true}` (pre-acceptance/queue-full 409 stay `conflict`); `listInbox`/`cancelQueued` map the real routes with sanitized/bounded entries (model dropped); slash commands cannot queue |
| #58 MCP inventory/toggles | `src/mcp_http.rs`, `src/mcp.rs`, `src/mcp_events.rs`, `src/mcp_schema.rs`, `src/http.rs`; `tests/mcp_inventory.rs` | Wired | `hans-mcp.ts`, `hans-phase2.ts`; toggle 403 -> `unsupported`; `AppServer` has no tools/agents fields (skills mapped if present; additive per-tool fields dropped); `needs_auth` mapped |
| #59 jobs/worktrees/search | `src/jobs_http.rs`, `src/jobs.rs`, `src/workspaces_http.rs`, `src/search_http.rs`, `src/http.rs`; `tests/workspaces.rs` | Wired | `hans-jobs.ts`, `hans-worktrees.ts`, `hans-search.ts`, `hans-phase2.ts`; limited to contract shapes (no `turn`/`automation` job kind, no worktree name, `chats`/`workspace` search only) |
| #60 provider status/admin keys | `src/admin_providers.rs`, `src/provider_status.rs`, `src/provider_config.rs`, `src/provider_opencode.rs`, `docs/providers.md`; `tests/admin_providers.rs` | Wired | `hans-providers.ts`, `hans-phase2.ts`; list 403 -> `[]`, key PUT 403 -> `unsupported`; OAuth and key DELETE remain unsupported/not in contract |
| #61 automation run history | `src/automation_history.rs`, `src/automation_store.rs`, `src/automation_http.rs` (`GET /api/automations/:id/runs`), `docs/events.md`; `tests/automation_history.rs`, `tests/automations_http.rs` | Wired backend (view UI later wave) | `listAutomationRuns` port + `hans-phase3.ts`/`hans-schedules.ts` mapping (limit clamped 1–100 default 20, sanitized/bounded rows, absent previews `null`) + BFF `GET /api/schedules/:id/runs` for OpenChat #77; the run-history view itself is a later UI wave |
| #62 user MCP server CRUD/test | `src/mcp_admin.rs`, `src/mcp_config_write.rs`, `src/http.rs`, `docs/mcp-admin.md`; `tests/mcp_admin.rs` | Wired backend (Add dialog UI later wave) | `createMcpServer`/`testMcpServer`/`reconnectMcpServer`/`deleteMcpServer` port + `hans-mcp-admin.ts` mapping (403 admin → `unsupported`, duplicate/operator-managed 409 → `conflict`, validation 400 → `invalid`) + BFF `/api/apps` create/test/reconnect/delete for OpenChat #70; fake mirrors in memory (operator rows refuse delete), live create/delete use the pinned client's experimental add/remove and test/reconnect answer `unsupported` |
| #63 per-tool MCP controls | `src/mcp_policy_http.rs`, `src/mcp_policy_store.rs`, `src/mcp_policy_gate.rs`, `src/mcp_http.rs`, `src/http.rs`, `docs/mcp-tools.md`; `tests/mcp_tools.rs` | Wired backend (drill-in UI later wave) | `listMcpTools`/`refreshMcpTools`/`approveMcpTools`/`setMcpToolPolicy`/`runMcpTool` port + `hans-mcp-tools.ts` field-by-field mapping (classification as reported, schema bounded at 16 KiB, approval-required pinned wording) + BFF tool routes for OpenChat #71; reset and approve-one stay unported (bulk approve covers one tool; no reset consumer yet); live answers `unsupported` (no pinned-client tool API) |
| #64 custom instructions/rules | `src/policy_store.rs`, `src/policy_http.rs` (`GET/PUT /api/agents/:agentId/instructions`, `/api/rules`), `src/gates.rs`, `docs/policy.md`; `tests/custom_policy.rs` | Wired backend (editors UI later wave) | Per-agent `getAgentInstructions`/`putAgentInstructions` (8000-char cap enforced locally and at the BFF) and rules CRUD + handoffs port + `hans-policy.ts` mapping + BFF `/api/agents/:id/instructions`, `/api/rules`, session handoffs for OpenChat #73; per-session `putInstruction` stays `unsupported` on Hans (different concept); live answers `unsupported` (OpenCode agents are config-defined) |
| #65 session pause/resume gate | `src/pause_http.rs`, `src/session_http.rs` (`paused`/`pausedAt` payload fields), `docs/session-pause.md`; `tests/session_pause.rs` | Wired backend (Pause menu UI later wave) | `SessionInfo.paused` + `pauseSession`/`resumeSession` port + `hans-phase3.ts` empty-body calls + BFF `POST /api/sessions/:id/pause|resume` for OpenChat #73; paused prompts surface Hans' 409 as `conflict` (`session is paused`); fake mirrors the refusal, live answers `unsupported` |
| #66 browser/computer surface | `docs/browser-surface.md` documents deferral; no browser tool or endpoint in code; issue open | Deferred by Hans design; not available | No adapter or artifact-host change |

## Tests

`packages/opencode/test/hans.test.ts` and `hans-prompt.test.ts` cover URL
validation, Basic auth without password leakage, error mapping, sessions and
messages, tool pairing, prompt SSE translation, error/interrupt terminals,
queue-when-idle starts and queue-while-active/model/variant/concurrency
rejections, and slash routing. `hans-global-events.test.ts` covers lazy start
(no fetch before subscribe, one stream for many subscribers), sanitized
forwarding, `since=` reconnect, seq dedup, `resync_required` swallow/reset,
dropped locally-synthesized types, Hans-down backoff with local subscribe
still working, dispose abort, and poisoned-input regressions (5000-entry
`fields` flood forwards deduped; 400-digit `evt_` id and `seq` 1e21 never
advance `since`). `hans-global-events-hardening.test.ts` covers the
>256-frame burst drain, sustained-connection backoff (frames and uptime),
jitter, and the global header deadline; `hans-sse.test.ts` covers tiny-chunk
and many-frame chunking; `hans-list-caps.test.ts` covers the normalizer
entry caps and upstream error bounds. `hans-hardening.test.ts` covers request and
stream idle timeouts, chunk deadline reset, response size caps, credential
redaction in errors, events, transcripts and schedules, and the
deep-sanitize bounds (4096-code-point values, 512-code-point object keys,
never splitting a surrogate pair; `hans-sanitize.test.ts`).
`hans-regressions.test.ts` covers agent tracking, the cheap session probe,
schedule link filtering, schedule read coalescing, once-only terminal events
for started-unaccepted runs, the interrupt race/rollback, and variant rejection.
`hans-surface.test.ts` covers agents, schedule surfaces, remaining unsupported
methods and subscriber fan-out. `hans-phase2.test.ts` covers the model
catalogue/refresh/validation/empty-catalogue fallback, provider deltas
(including reasoning and tool-arg accumulation) and whole-assistant fallback;
`hans-phase2-stream.test.ts` covers layout-whitespace preservation,
whitespace-only/empty fragments, split-secret redaction across text and
reasoning (including double-spaced passwords) and stream-safe tool arguments;
`hans-models-cache.test.ts` covers cached-empty recovery, refresh-on-miss for a
newly added model, and `HANS_MODEL` with a non-empty catalogue accepting other
catalogue ids while rejecting unknown ids; `hans-phase2-gates.test.ts` covers
permissions/forms, MCP inventory/toggles, sanitized gate turn-frame
translation and local replied events; `hans-gate-replies.test.ts` covers
at-most-once frame/local replied events, `expired`/`cancelled`/deny frame
encoding and the bounded tracker; `hans-phase2-data.test.ts` covers jobs,
worktrees, search, provider status/key updates, dirty-worktree mapping and
cross-surface sanitization. `hans-phase3.test.ts` covers `/context` usage
mapping (complete/null/incomplete/all-zero/404), host/local streaming OR
combinations, one-time untracked agent probe and no-probe caching, compaction
request/outcome/conflict/error mapping, fork integer-boundary and branch-marker
mapping, inbox sanitization/code-unit bound/cancel and session
branch/usage/pin-archive normalization; `session-flags-automation-runs.test.ts`
covers fake/live/hans pin-archive flags and automation run history
(#80/#77: PATCH bodies, limit clamping, preview bounds/redaction, error
precedence); `hans-phase3-queue.test.ts` covers
pre-acceptance and queue-behind-active forwarding, 202 mapping, malformed
queue replies, queue-full conflicts, slash-command and non-queue conflicts.
`hans-tear.test.ts`
holds tear properties over malformed/variant payloads: deterministic
normalizers, non-`BackendError` isolation, context/inbox/compaction contract
invariants, session branch/usage invariants and the invariant that every
`tool_calls` entry maps to exactly one stable `ToolPart` with preserved ids.
`apps/server/test/env-hans.test.ts` covers Hans env parsing and warnings.
`hans-mcp-admin.test.ts` covers the #62/#63 Hans mappings: create field
forwarding without credential echo, fixed-message create failures (a Hans
400 echoing the submitted bearer keyword yields neither the fixture nor
"Bearer"), admin 403 → `unsupported`, test/reconnect result recounting with
free-text probe errors replaced by the fixed generic wording, dot-segment
names rejected before any request, operator-managed delete conflict, detail
field-picking with the 16 KiB schema bound and the 256-tool cap, refresh/
approve/patch bodies, pending-enable conflict and run gating (approval
wording pinned case-insensitively, block wins, result deep-sanitized with
strings bounded at 4096 characters).
`hans-policy-pause.test.ts` covers #65/#64 on Hans: pause/resume `{}` bodies
and refreshed `paused` rows, missing-field default, paused-prompt 409 →
`conflict` with pinned wording, per-agent instructions (8000 code-point cap enforced
locally with no request past it and on reads back, astral text intact with
no split surrogate, multi-line text round-tripping through the redaction-only
stream sanitizer), rules CRUD bodies
(`note: null` clears, an explicit `note: ""` round-trips as `""`), handoffs
with deep-sanitized detail, empty/dot-segment ids rejected before any
request on every interpolated path (pause/resume included), and
rules/handoffs reads capped at 1000 entries. `fake-live-mcp-policy.test.ts`
covers the fake round-trips (created server lifecycle, operator-managed
refusal, policy-gated runs, paused prompt refusal, instructions cap, rules,
seeded handoffs, rule lists in allocation order on timestamp ties);
`live-mcp-policy.test.ts` covers the live adapter
(experimental add/remove wiring with OAuth disabled, generic failures,
dot-segment names rejected before any client call; every method without a
pinned-client equivalent answering `unsupported` with its reason).
`packages/contracts/src/contracts.test.ts` covers the new schemas (server
names/auth combinations incl. RFC 7230 header-token names and
control-free auth values,
name/value, approve xor, run bodies, pattern rules and caps).
`apps/server/test/mcp-policy-routes.test.ts` and `policy-routes.test.ts`
cover the BFF surface: 201 creates without credential echo, schema 400s,
409/404 mapping, the shared mutation throttle, tool gating over HTTP,
pause/resume plus the paused-prompt 409, instructions/rules/handoff routes.
`apps/web/test/permission-card.test.tsx` covers request-id denial dedup,
expired/cancelled card clearing without a denial notice and the
`isPermissionDenial` predicate.
