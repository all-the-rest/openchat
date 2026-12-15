# 37 — Hans backend adapter (phase 1)

**Status:** 2026-12-15. Implements phase 1 of issue #64: `BACKEND_MODE=hans`
selects `HansBackend` behind the existing `ChatBackend` port, so the custom UI
and BFF stay unchanged while the host swaps from OpenCode to Hans.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `BACKEND_MODE` | `fake` | `fake`, `live` or `hans` |
| `HANS_URL` | `http://127.0.0.1:8787` | Internal Hans HTTP base URL; absolute http(s), no embedded credentials |
| `HANS_USERNAME` | `hans` | Hans service user the BFF authenticates as |
| `HANS_PASSWORD` | empty | Basic-auth password for that service user, BFF-side only |
| `HANS_MODEL` | empty | Model id mirrored from `hans.json` `provider.model` until Hans #53 |

The BFF holds one Hans service user's credential server-side. The Basic header
is built once at adapter construction; the password never enters a URL, an
event, an error message or a log line, and upstream error text is stripped of
control characters and any echoed credential. The sanitizer replaces the full
Authorization header value, the base64 token and the raw password (each filtered
non-empty) with `[redacted]`; it replaces raw secrets first, collapses
whitespace, then replaces whitespace-collapsed secret variants too. That
sanitizer is applied to HTTP error text, emitted deltas and tool
inputs/outputs/errors, `executionFailed` messages, bounded-depth subagent
passthrough, transcript parts, session titles and schedule fields. The secret
set also includes JSON-escaped variants, and tool arguments are deep-sanitized
before serialization. Backend-controlled identifier fields (server version,
agent/session/message/tool/part and schedule ids) are sanitized on the way
out too; internal routing maps keep raw ids, so an id containing a secret is
emitted redacted and fails closed instead of leaking. A `hans` boot
without `HANS_PASSWORD` warns because Hans answers 401.

Hans owns its workspace per service user. `WORKSPACE_DIR` is still the BFF's
display directory and chat-files root, but `directory` on session create and
`model` are not forwarded: Hans' session API has neither field.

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
| `listSessions` | `GET /api/sessions` | Includes subagent children; `parentID` from `parentId`; timestamps are epoch ms; records agent per session |
| `createSession` | `POST /api/sessions` `{title?, agent?}` | Unknown agent (400) becomes `invalid`; `directory`/`model` ignored; records agent per session |
| `renameSession` | `PATCH /api/sessions/:id` `{title}` | Foreign/unknown id is `not_found` |
| `deleteSession` | `DELETE /api/sessions/:id` | 204 |
| `putInstruction` | none | `unsupported` (no per-session instruction surface) |
| `listMessages` | `GET /api/sessions/:id` (`messages[]`) | Normalization below; records agent from the detail row; skips roles the transcript cannot render |
| `forkSession` | none | `unsupported` (Hans #55) |
| `prompt` | `POST /api/sessions/:id/messages` or `/command` | Per-turn SSE consumed in the background; see below |
| `interrupt` | `POST /api/sessions/:id/interrupt` | Captures the active run, marks it interrupted before the POST, aborts the stream after success; a failed POST calls `clearInterrupted()` and rethrows the mapped error |
| `listModels` / `hostDefaultModel` | none | Synthesizes the single `HANS_MODEL` entry; empty when unset (Hans #53) |
| `listAgents` | `GET /api/agents` | Maps `{id,name:id,description}` and drops `prompt`, `tools`, `canSpawn` |
| `listProviders` | none | Empty list; provider onboarding is `unsupported` (Hans #60) |
| `listPermissions` / `replyPermission` | none | Empty list; reply is `not_found` (Hans #56) |
| `listForms` / `replyForm` | none | Empty list; reply is `not_found` (Hans #56) |
| `listApps` / `connectApp` / `disconnectApp` | none | `unsupported` (Hans #58); `/api/apps` reports unavailable |
| `search` | none | `unsupported` (Hans #59) |
| `sessionContext` | `GET /api/sessions` | Cheap list probe finds the id (else `not_found`), updates the tracked agent, returns `usage: null` (Hans #54) and `streaming` from adapter-local `activeRuns`; no session detail read |
| `compact` | none | `unsupported` (Hans #54) |
| `listSchedules` | `GET /api/automations` | Prompt automations whose `automationSessionLinks` include the requested session (`sessionId` or `action.to.session`); returned `sessionID` is the requested session; concurrent list reads share one in-flight request until settled |
| `createSchedule` | `POST /api/automations` | `ends` resolved with `scheduleEndsMillis` into `trigger: {type:"at", at}` plus prompt action |
| `pauseSchedule` / `resumeSchedule` | `POST /api/automations/:id/pause\|resume` | Mapped automation; 403 "automations are disabled" becomes `unsupported` |
| `deleteSchedule` | `DELETE /api/automations/:id` | 200 `{ok:true}` |
| `listJobs` | none | `unsupported` (Hans #59) |
| `listWorktrees` / `createWorktree` / `removeWorktree` | none | `unsupported` (Hans #59) |
| `listInbox` / `cancelQueued` | none | Empty list; cancel is `not_found` (Hans #57) |
| `subscribe` | per-turn SSE | Adapter fan-out of synthesized `EventEnvelope`s; no global stream yet (Hans #51) |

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

Hans' persisted `tool` row has no `ok` flag; only the live `tool_result` frame
does. `agent.rs` writes failed tool results as `Error: {message}` (including
the rate-limit failure), so the transcript maps trimmed content starting with
`Error: ` to `status: "error"` with `error` only, and all other content to
`status: "success"` with `output` only. A successful tool whose literal output
starts with `Error: ` would be misclassified until Hans persists the flag.
The live stream trusts the frame's `ok` boolean instead.

## Prompt turns and synthesized events

Clients trim prompt text. A leading `/name` (not `//`) routes to
`/api/sessions/:id/command` with the lowercased first token as `command` and
the trimmed remainder as `arguments`. `//text` strips one leading slash and is
sent as a normal `/messages` prompt.

- `delivery: "queue"` with no active run starts immediately (an empty queue's
  queued outcome), which keeps the BFF prompt route's queue default working.
  Queueing *behind* an active run is `conflict` until Hans ships a prompt
  inbox (Hans #57).
- Agent handling: session reads (`listSessions`, `createSession`,
  `listMessages` detail, the `sessionContext` list probe and the slash-command
  detail read) track `sessionID -> agent`. If `prompt()` has an `agent` and the
  tracked agent differs, it throws `unsupported` ("Hans cannot switch the agent
  mid-session; start a new chat (hans#53)"); an equal agent or an untracked
  session proceeds. The untracked case is a limitation: the BFF's session list
  populates the map before a normal prompt, but a direct caller that never read
  the session cannot be checked.
- A model or `modelRef` must match the configured `HANS_MODEL`; a model
  selection without a configured model or with a mismatched model is `invalid`
  (request validation against the synthesized model catalogue, Hans #53). A
  prompt variant (including `modelRef.variant`) is `unsupported` with hans#53,
  because Hans has no variant capability rather than a bad request. A second
  prompt in an active session is `conflict`.
- A normal turn resolves `PromptResult.messageID` on the first SSE `user`
  frame, which also emits `session.execution.started`. A slash command stream
  has no `user` frame: it adopts the first `note` message id, or after `done`
  reads the session detail for the latest stored `command` row id (updating the
  tracked agent), falling back to a synthetic id so the call never hangs.
- `assistant` frames emit one `session.text.delta` with the whole message text
  (Hans has no token deltas yet, Hans #52) and `session.tool.updated` for each
  call. `tool_call` and `tool_result` frames update the same tool part shape;
  results carry `endedAt` and `output` or `error` by `ok`.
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

Only one turn per session runs through the adapter at a time; there is no
global event stream, polling loop or history re-sync yet (Hans #51).

## HTTP error mapping

| Hans response / failure | `BackendError` |
| --- | --- |
| fetch rejection, timeout, invalid JSON, 5xx, 401, 403, 429 | `unavailable` (auth failures use fixed wording; timeouts use `Hans backend timed out`; 429 mentions rate limit) |
| oversized JSON or error body | `unavailable` with "oversized" |
| 404 | `not_found` |
| 400 | `invalid` with sanitized Hans message |
| 409 | `conflict` |
| automations 403 (disabled) | `unsupported` |

## Tests

`packages/opencode/test/hans.test.ts` and `hans-prompt.test.ts` cover URL
validation, Basic auth without password leakage, error mapping, sessions and
messages, tool pairing, prompt SSE translation, error/interrupt terminals,
queue-when-idle starts and queue-while-active/model/variant/concurrency
rejections, and slash routing. `hans-hardening.test.ts` covers request and
stream idle timeouts, chunk deadline reset, response size caps, and credential
redaction in errors, events, transcripts and schedules.
`hans-regressions.test.ts` covers agent tracking, the cheap session probe,
schedule link filtering, schedule read coalescing, once-only terminal events
for started-unaccepted runs, the interrupt race/rollback, and variant rejection.
`hans-surface.test.ts` covers agents, model synthesis, schedules, unsupported
methods and subscriber fan-out. `hans-tear.test.ts` holds tear properties over
malformed/variant payloads: deterministic normalizers, non-`BackendError`
isolation and the invariant that every `tool_calls` entry maps to exactly one
stable `ToolPart` with preserved ids. `apps/server/test/env-hans.test.ts`
covers Hans env parsing and warnings.
