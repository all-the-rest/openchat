# 39 — Approvals: queue, custom instructions/rules, pause

Status: waves F4 on issue #73 (Refs, not Closes — see Deferrals).
Spec: `06-agents-tasks.md` (Permissions), `07-settings-auth.md` (Agents).
Contracts: `packages/contracts/src/permissions.ts`,
`packages/contracts/src/policy.ts`.

## Surface map (verified before building)

| Surface | Port | BFF | Hans | Fake | Live |
| --- | --- | --- | --- | --- | --- |
| Pending permissions | `listPermissions(sessionID)` — **per session only** | `GET /api/sessions/:id/permissions` | `GET /api/sessions/:id/permissions` (`{id,tool,detail,createdAt,expiresAt}`); adapter maps `createdAt`/`expiresAt` when present (finite positive epoch ms), omits them otherwise, `resources: []`, `detail` → sanitized `action` (#110) | seeded via `FakePermissions.ask` / `POST /api/__fake/permission` | `permission.list({sessionID})`; `action` = host message, `resources` present |
| Reply | `replyPermission(sessionID, requestID, decision)`, decision `once`/`always`/`deny` | `POST /api/sessions/:id/permissions/:requestID` (schema-enum) | `allow`/`deny`; `always` now also sends `allowAsRule: true` | removes request, emits `permission.replied`; `always` creates the mirror rule (below) | `deny` → `reject`, `once`/`always` passthrough (host-native standing semantics) |
| Instructions | `get/putAgentInstructions(agentID)` | `GET/PUT /api/agents/:id/instructions`, 8000-char schema cap | `/api/agents/:id/instructions`, code-point cap enforced adapter-side | in-memory map, blank clears | `unsupported` (501) |
| Rules | `listRules/createRule/updateRule/deleteRule` | `/api/rules` CRUD, shared action throttle on writes | `/api/rules`; modes `auto`/`explicit-only`/`ask`/`handoff` | in-memory, `rule_fake_<n>` ids | `unsupported` (501) |
| Handoffs | `listSessionHandoffs(sessionID)`, `markHandoffHandled` | `GET /api/sessions/:id/handoffs`, `PATCH … {status:"handled"}` | session-scoped list/mark | `seedHandoff` probe | `unsupported` (501) |
| Pause | `pauseSession/resumeSession` → refreshed `SessionInfo` | `POST /api/sessions/:id/pause|resume`, throttled, idempotent | persists `paused_at`, interrupts **only that session's own turn**; new turns answer fixed 409; **no child/subagent session is interrupted and no automation schedule is touched** (`pause_http.rs`) | flips `paused` flag only (no run to interrupt) | `unsupported` (501) |

No global permission list and no rule citation exist in the contract, so the
queue invents neither. Request age and expiry (#110) are surfaced only when
the host reports them: the contract carries optional `createdAt`/`expiresAt`,
the adapter maps finite positive epoch values and omits everything else, and
the request row shows the relative age and either the remaining time or an
expired note — otherwise that line is absent. No timestamp is inferred or
defaulted. “Checked against rule X” remains absent.

## Seats

- **Queue: `/approvals`** (sidebar entry `nav-approvals`, after Memory).
  The port has no cross-session list, so the BFF aggregates:
  `GET /api/permissions` reads the most recently updated ≤50 chats with
  4 session workers (each reads one chat's permissions+handoffs pair in
  parallel — up to 8 host calls in flight, stated in the contract) under
  an overall 8 s budget whose clock starts at entry including the
  session-list call (a list that outlasts the budget still settles
  host-bounded, with no reads after the deadline), answers `PendingApprovalsResponse {requests,
  handoffs, sessionsChecked, sessionsFailed, truncated,
  handoffsSupported}`. `sessionsChecked` counts only chats whose
  permissions read succeeded; failures and chats unfinished at the
  deadline count in `sessionsFailed` and surface a partial-failure
  notice, and the empty state then never claims nothing is waiting.
  `handoffsSupported` is false only when every completed handoff read
  answered `unsupported` with no success or transient failure (the live
  host); unknown support during an outage stays true under the partial
  notice. `truncated` is shown in the UI when the cap hid older chats.
  Polling: one shared module-level store (single 30 s timer, refcounted;
  a reload requested during an in-flight poll queues exactly one more
  fetch) feeds both the page and the sidebar badge — decisions update
  the badge through the same re-read (no new websocket). Answers are
  deep-normalized (malformed rows dropped, resources coerced; a
  top-level malformed answer is an error, never an empty queue).
  Decisions reuse the chat card's exact API (`api.replyPermission`) and
  error mapping; every decision re-reads the queue, announces its
  outcome on an always-mounted status region, parks focus there while
  it runs, and lands focus on the next row/heading (or back on the
  pressed button when the decision fails, with the 429 retry wait
  named). Request rows render the backend's tool/action/resources
  verbatim as plain text — a draft request is never reworded as a send
  approval — and the owning chat as a link (untitled fallback localised).
  A failed poll with data on screen shows a stale indication instead of
  silently freezing; the badge always shows the known count (a floor
  during partial failures) with its sentence on a separate always-mounted
  polite live span.
- **Badge**: count of pending *requests* on the `nav-approvals` entry
  (visible number `aria-hidden`, screen-reader text `approvals.badge`
  “N requests waiting for approval”). Interim seat: the agent-entry badge
  waits for the #69 agent entry/profile. Queue decision buttons carry
  tool+session accessible names; the in-chat card's buttons stay generic
  by design — the card sits inside the originating chat with the tool and
  action immediately above each button group, so the context is already
  unambiguous there (multi-request cards keep DOM order).
- **Hand off**: there is no handoff *decision* in any reply vocabulary
  (`once`/`always`/`deny`; Hans `allow`/`deny`). Handoff is rule-driven:
  a `handoff` rule denies the tool (not executed) and creates a handoff
  item for the owner. The queue therefore has a “Handed off to you”
  section (pending handoffs from the same aggregation, mark-handled via
  the existing PATCH, re-read after) with a text link to the rules editor
  — no fake per-request “Hand off” button.
- **Standing rules are reply-coupled and wired.** Hans `gate_http.rs`
  accepts `allowAsRule` with `decision: "allow"` and derives an `auto`
  rule from the stored request (tool/server + exact resource, 256-char
  cap, never for the `code` tool); `gates.rs` then auto-allows matching
  future actions (`auto` → `GateDecision::Allow`). The Hans adapter now
  sends `allowAsRule` exactly for contract decision `always`; the fake
  mirrors it (creates the `auto` rule from tool + first resource).
  Disclosure is pre-click in both the queue and the chat card: where the
  request fields prove derivation impossible (`code` tool, or a present
  resource that is empty/over 256 chars) the specific caveat says
  `always` acts as `once`; otherwise the corrected generic note says
  the host derives the pattern from the exact request (tool/server/
  resource), that impossible derivation (code, empty/over-long
  resource, host failure) leaves `always` as a one-time allow, and that
  the created pattern is reviewable afterwards in Settings → Agents →
  Custom rules. Hans rows carry `resources: []`, so no per-request certainty is
  claimed there — the generic note covers them. Live `always` keeps its
  host-native semantics.
- **Custom instructions + rules: Settings → Agents → Personalization**
  (permanent seat since #78; F7 moved both editors from the interim
  flat-page seat into `/settings/agents` unchanged — see doc 42).
  Agent selector from
  `listAgents` (Retry reloads the catalogue; an empty catalogue shows
  its empty state, never perpetual loading); textarea with the 8000
  code-point counter, dirty-gated Save/Cancel, over-limit tied to the
  textarea (`aria-invalid` + `aria-describedby`, alert on crossing),
  focus returning to the textarea on save/cancel settle, re-read after
  save with a saved-but-stale distinction when the re-read fails, and
  the 429 retry wait named. Rules editor: pattern fields (tool marked
  required; server requires tool; resource/note trimmed before send;
  caps per contract), field-tied validation with focus to the first
  invalid field, mode select in the exact backend vocabulary with
  Hans-verified hints, an `auto` pattern preview plus an any-resource
  scope warning (empty resource = any resource), inline delete
  confirmation with focus moved in/out per the F2 pattern (edit cancel
  returns to the row's Edit button; removal falls back to the next
  row's Delete or the section heading), add/edit via the same form,
  re-read after every write with saved-but-stale reporting and the 429
  retry wait named, text link to `/apps` tool permissions. A learned
  `501` withdraws the form (live host). `/settings/agents#custom-rules`
  scrolls the rules section into view on mount; the legacy
  `/settings#custom-rules` redirects there (hash preserved, #78).
- **Pause/Resume: chat menu**, non-destructive group (before the
  archive/delete separator), mirroring the pin capability pattern
  (`serverMode !== "live"`, plus learned-501 withdrawal). Pause opens an
  inline confirmation whose body states the verified Hans semantics;
  resume is direct. A `Paused` badge sits next to the chat title while
  paused, and the composer area shows the paused hint (sends are refused
  with the fixed 409, mapped to paused-specific copy with the draft
  preserved). Cancel returns focus to the Pause item that opened the
  panel; a successful pause/resume returns focus to the menu trigger; a
  learned `501` closes the confirm panel at once with its reason, and a
  `429` names the retry wait. Freshness: `session.updated` broadcasts
  already reach this page through the existing event stream, so a
  `paused` field for the open chat re-reads the session list (no new
  websocket); same-tab writes land through the provider row directly.
  Pause is distinct from Stop (composer interrupt, unchanged) and from
  schedule pause on `/tasks` — schedules keep running (pinned in e2e).
- **F3 ask copy**: `apps.toolRun.needsApproval` now reads “Nothing was
  run.” plus an “Open Approvals” link to `/approvals`; the stale “not
  part of this page yet” wording is gone from source and catalogues.

## Deferrals (issue #73 stays open for these)

- Agent-entry badge, agent profile seats, delete-agent flow: blocked on
  the #69 always-on agent entry/profile after the #68 spec slice. No
  fake profile or delete flow is rendered.
- Approval-queue integration into the Activity view: blocked on #72.
- Proceeded-under-rule (auto-allowed) outcome visibility: not surfaced
  anywhere today; the Activity timeline (#72) owns those outcomes.
- Proposed-instructions-in-chat confirmation: no backend proposal surface
  exists in the port/contracts (instructions are a plain get/put), so
  nothing is invented; the editor is the only seat until a proposal
  surface lands.
- Rule citation: not supplied by the contract (see Surface map); none is
  invented. Request age/expiry (#110) is no longer deferred: host-reported
  timestamps are mapped and shown when present.

## Security

- No request body carries anything beyond the backend's decision enum;
  errors render by fixed code only, never upstream text.
- Queue/handoff text is host-sanitized at the adapter boundary and
  rendered as React text (never HTML), bounded for handoff details.
- Every decision and mark-handled re-reads the queue; deny executes
  nothing (Hans denies the gated tool call; the fake only deletes the
  request).
- Aggregation is read-only, unthrottled like other GETs, capped at 50
  chats × concurrency 4; the cap is reported, not hidden.

## Files

```
packages/contracts/src/permissions.ts   PendingApprovalsResponse (+rows)
apps/server/src/completion-routes.ts    GET /api/permissions aggregation
packages/opencode/src/hans-phase2.ts    allowAsRule on `always`
packages/opencode/src/fake.ts           always → mirror auto rule
packages/opencode/src/fake-permissions.ts reply() answers the removed row
apps/web/src/api/policy.ts              queue/instructions/rules/handoff/pause endpoints
apps/web/src/approvals/*                queue page + shared polling store
apps/web/src/settings/*                 instructions editor, rules editor+form+draft helpers
apps/web/src/chat/standingRule.ts       pre-click always-disclosure helper
apps/web/src/chat/SessionSidebar.tsx    nav entry + badge
apps/web/src/chat/ApprovalsNavLink.tsx  badge link with always-mounted live span
apps/web/src/chat/ChatMenu(.tsx|Panels) pause/resume item + confirm panel
apps/web/src/chat/useChatPause.tsx      pause wiring, composer hint, paused freshness
apps/web/src/chat/useMenuActions.ts     confirm runner + pause focus/lifecycle hook
apps/web/src/pages/ChatPage.tsx         pause wiring + Paused badge
apps/web/src/settings/AgentsSettings.tsx Personalization seat (#78; was pages/SettingsPage.tsx)
apps/web/src/apps/ToolRunForm.tsx       needsApproval → /approvals link
```

## Tests

Ratchet: the test-count baseline rises 2476 → 2503 (F4) → 2536 (fix
round) → 2544 (mini-fix, +8 declared cases) → 2546 (pathname mini-fix,
+2 declared cases) from new cases only; the file-length
count stays at the HEAD value (extracted helpers in new files:
`useMenuActions.ts`, `useChatPause.tsx`, `ApprovalsNavLink.tsx`,
`standingRule.ts`, `RuleForm.tsx`/`ruleDraft.ts`).

Backend: aggregation (bounds, truncation flag, per-session failure
counted in `sessionsFailed` with other chats' rows kept, deadline
counts unfinished chats failed, `handoffsSupported` live=false vs
transient-failure=true), `GET /api/permissions` anonymous-401 row, Hans
`always` sends `allowAsRule`, fake `always` creates the mirror rule
while `once`/`deny` create none, live rows capped like Hans bounds.
Web unit: queue render + decisions (deny executes nothing claimed) with
tool/session decision names, code caveat + corrected generic note in
queue and card, partial-failure notice replacing the nothing-waiting
claim, malformed top-level/row normalization, untitled fallback,
decision focus (success→next/heading, failure→pressed button) and 429
copy, in-flight reload queueing, shared-store badge live span,
instructions load/save/dirty/cap-tied-error/unsupported, catalogue
retry + empty state, saved-but-stale re-reads and 429s, rules CRUD incl.
mode select, auto preview/scope warning, required/field-tied
validation with focus, trim-before-send, delete/edit focus returns,
saved-but-stale and 429s, settings deep-link scroll, pause confirm copy
+ resume + invoker/trigger focus + learned-501 panel closure + 429s,
paused composer hint, paused-send banner with draft preserved, and
`session.updated` paused freshness. E2E (fake, serial): seeded request
lists in the queue, deny removes it; instructions persist across a
settings reload; rule create appears; pause → badge, an attached
schedule still reads Active on `/tasks`, resume → cleared; queue page
at 390px has no horizontal overflow.
