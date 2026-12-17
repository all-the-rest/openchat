# 08 — Apps: MCP servers, skills and the connector gap

Status: v2 (issue #15). Spec: FR-24, FR-45, `02-information-architecture.md`
(`/apps`), `07-settings-auth.md` (Connectors). Contracts:
`packages/contracts/src/apps.ts`, re-exported from `index.ts`.

`/apps` answers one question: which MCP servers and skills does this workspace
have, and is each one actually connected? The answer comes from the host, never
from a cached client guess, and a server that failed stays visible with its
error instead of disappearing.

## What ships

| Capability | State |
| --- | --- |
| MCP servers with live status | yes — `mcp.list`, five states |
| Skills with description and `autoinvoke` | yes — `skill.list` |
| Connect / disconnect one server | yes — `experimental.mcp.connect` / `disconnect` |
| Hide the surface when the host cannot answer | yes — `/api/info` carries `apps.available` |
| App hits in search link to `/apps` | yes |
| Tools per server, enable/mode, refresh+approve, running a tool | yes — Hans/fake detail routes; the pinned live client has none, so live renders no toggle |

### Why the live host has no tools section

`@opencode/client@2.3.0` exposes `mcp.list`, `mcp.resource.catalog`,
`skill.list` and `experimental.mcp.{add,remove,connect,disconnect,client.token}`
— there is no `tool` namespace at all (`grep -c '^    tool: {' dist/promise/client.d.ts`
→ 0; the file's single `tool` hit is the `session.tool.called` event name).
`contracts` records this: `SearchHit.appKind` allows `"tool"` but is
commented as reserved because the pinned client cannot list a server's tools.

Consequences, chosen deliberately:

- on a live host the page renders **no** tools toggle, no placeholder and
  no "coming soon" (the F2 capability map); a runtime `501` learned on
  Hans withdraws the toggle for the rest of the session;
- a search hit can still carry `appKind: "tool"` if a future host sends one;
  the UI renders the existing kind label and nothing else. Running a tool
  from a search hit or a composer `@`-mention is **not** wired (#71 scope
  decision): the reserved hit is a label only today, and the run surface
  lives in the server detail until the search/composer wave.

Backend wave note (OpenChat #70/#71): the Hans and fake adapters expose
create/test/reconnect/delete and per-tool list/refresh/approve/patch/run
behind contracts, port methods and BFF routes
(`docs/implementation/37-hans-backend.md`); the pinned live client still
has no tool API, so live answers `unsupported` there.

UI wave (#70, this page): the Add-server dialog creates a user server
(name/description/URL, none/bearer/header auth — the credential is sent
once to the BFF, stored host-side, and never rendered back), previews the
discovered tools read-only, and runs the probe test; a ready answer then
connects, a failed one keeps the row with a fixed-code message. Rows gain
Test/Reconnect for `failed`/`needs_auth`, Remove behind a confirmation for
user-managed rows only — `managedBy: "api"` as reported by the host. Hans
v0.9.2+ and the fake emit that field for API-created servers (hans#80), so
ownership survives a reload from the host alone there. The pinned live
adapter's list has no owner field, so live mode still keeps a
browser-persisted name mark (names only) across a reload until the live list
supplies an authoritative field (#67 removes that adapter); marks are never
consulted for Hans/fake rows. Operator rows (no field or a different value)
and the internal sidecar entries fail closed to host-owned: owner note, no
Remove. Hans and the fake also refuse operator-managed deletion with `409`;
the live adapter deletes by name without an owner check, where the
single-user model, the live-only mark and the confirmation dialog are the
mitigations. The page re-reads after every action.
Capability honesty follows the chat pin
precedent: the live host (`serverMode` from `/api/info`) keeps create/
delete but loses Test/Reconnect/tools preview, and any capability that
answers `unsupported` at call time (e.g. a non-admin Hans service user)
is un-offered for the rest of the session.

UI wave (#71, this page): every server row gains a **Tools** toggle
(`aria-expanded`/`aria-controls`, ScheduleRuns precedent) when the
capability map offers the inventory. The panel loads lazily on first
expand and stays cached per row; loading, failed-with-Retry and
genuinely-empty states are distinct, and a learned `501` withdraws the
toggle session-wide (focus parks on the row badge first). Each tool row
shows the name, the host description as clamped plain text, the
classification exactly as reported (`read`/`write`, otherwise the
localised "unknown" — never guessed or upgraded), an enable toggle and
the permission mode (`allow`/`ask`/`block`, the backend vocabulary
unrenamed) with its exact effective rule sentence, e.g. "write_file ·
write · asks before acting"; write rows carry the ask-by-default note
and read rows set to ask carry the still-gated note. No action is
optimistic: local state is replaced only by the host's refreshed detail
(refresh/approve) or policy row (patch) — which is also what keeps the
panel inside the shared 10-per-minute BFF action budget that the GET
tools route counts against. Disabled and pending tools offer no Run.
**Refresh** re-discovers and diffs against the held snapshot
(`toolDiff.ts`: added/changed/removed, changed including a new
pending-review flag, a description/classification/schema change, or a
fingerprint change); the diff renders as an inline review region (no
modal) beside the inventory, and every pending tool carries an explicit
owner approval (`approveMcpTools`, per tool or all pending). Approving
clears pending only — it never enables; the copy says so and the
toggle stays separate. **Run** generates its form from the tool's
input schema for the shapes the page can honestly enter (flat
string/number/boolean/string-enum properties); anything else — nested
objects, arrays, a host-truncated schema marker — gets an honest
"cannot be entered here" note and no fake form. Results render as
bounded plain text, errors by fixed code only. The run itself is
permission-gated host-side and the page never sends `approved`: an
`allow` tool executes, an `ask` tool is refused and the copy says
approval happens through the permissions area (#73), a `block` write
tool is refused with the blocked wording — the `409`s are told apart
by the tool's mode in the last host read, never by upstream text; any
refusal (or `404`) then re-reads the inventory and the wording follows
the refreshed row when that re-read succeeds, with the local mode only
as fallback. A failed re-read says so in the panel status with an
inline retry, and a tool that vanished host-side is named there. The
fake's deterministic
refresh fixture (`fake-mcp-refresh.ts`) makes the first `filesystem`
refresh add `list_directory`, change `write_file` (pending, disabled,
approved description retained) and drop `stat_file`; later refreshes
are plain re-reads.

Closing this needs an upstream API (a newer `@opencode/client`, its own spike,
and a re-pin). It is tracked on #15, not silently dropped.

Google connect (#87): the page gains a Google card above the server list —
five states (disconnected → connecting → connected with account + localized
scope labels → needs_auth reconnect → disconnected after revoke) driven by
the `googleStatus` port (Hans-owned OAuth, `hans#85`); an `unsupported`
backend renders no card at all. The BFF callback
(`GET /api/auth/google/callback`) forwards only `{code, state}` to Hans
behind a single-use `sha256(state)` cookie binding and redirects to fixed
`/apps` outcomes; tokens never touch the BFF or browser. The operator-owned
`gmail-mcp`/`calendar-mcp` sidecars render as host-owned rows (owner note,
no Remove) only when the Hans inventory reports them, and the two names are
reserved host-owned in the UI by name, independent of the owner field (even
`managedBy: "api"`). Full contract
and operator runbook: `docs/implementation/09-google.md`.

## Files

```
packages/contracts/src/apps.ts         AppStatus, AppServer, AppSkill,
                                       AppsResponse, AppsSurfaceInfo,
                                       McpServerTools/McpToolPolicy (#71)
                                       (re-exported from index.ts)
packages/opencode/src/index.ts         AppsSnapshot + three port methods
packages/opencode/src/live-apps.ts     mcp.list + skill.list, one round
packages/opencode/src/fake-apps.ts     the fake's inventory + transitions
packages/opencode/src/fake-mcp-inventory.ts  fake admin/tool state (#70/#71)
packages/opencode/src/fake-mcp-refresh.ts    deterministic refresh change
apps/server/src/apps-cache.ts          one 10 s snapshot for routes and /api/info
apps/server/src/apps.ts                /api/apps, connect, disconnect
apps/server/src/mcp-routes.ts          admin + per-tool BFF routes (#70/#71)
apps/server/src/google.ts              Google status/login-url/disconnect +
                                       callback proxy (#87, see 09-google.md)
apps/web/src/apps/*                    the /apps page, incl. ServerTools,
                                       ToolPolicyRow, ToolRunForm, ToolReview,
                                       toolDiff.ts, toolRunForm.ts (#71)
apps/web/src/api/client.ts             apps(), connectApp(), disconnectApp()
apps/web/src/api/mcpApps.ts            MCP admin + per-tool endpoints
```

## Data

```ts
type AppStatus = "connected" | "pending" | "disabled" | "failed" | "needs_auth"

interface AppServer {
  name: string            // host-side identifier; the action's key
  title?: string          // display name when the host has one
  status: AppStatus
  error?: string          // only failed / needs_auth; already bounded
  integrationID?: string
}

interface AppSkill { id: string; name: string; description?: string; autoinvoke?: boolean }

interface AppsResponse { available: boolean; servers: AppServer[]; skills: AppSkill[] }
interface AppsSurfaceInfo { available: boolean }   // InfoResponse.apps
```

`needs_auth` keeps the host's spelling; the UI localises it from one status
vocabulary (`apps/web/src/search/sources.ts`, `STATUS_LABEL`) so search and
`/apps` cannot drift apart.

## Host port

- `listApps()` reads `mcp.list` and `skill.list` with `Promise.allSettled`: one
  failing list must not hide the other. Only when **both** fail does the call
  throw, because only then is the capability unanswerable.
- A server error string is bounded to 300 characters plus an ellipsis (301 with
  it), and C0/C1 controls, DEL, zero-width marks, line separators, bidi
  overrides and a BOM are replaced before whitespace is collapsed. A stack
  trace never becomes a row, and a bidi override cannot rewrite one.
- A host row without a usable name or with a status outside the five known
  values is skipped: one malformed server must not turn the whole list into a
  502. Skills come from the same snapshot, so a failed source removes the
  server rows and the skill rows together.
- Skills are trimmed to `id`, `name`, `description`, `autoinvoke`. `path` and
  `content` stay upstream: they are workspace-local and can be large.
- `connectApp(name)` / `disconnectApp(name)` call
  `experimental.mcp.connect` / `disconnect` with the workspace directory. Any
  rejection becomes a fixed `BackendError`; the upstream message (which may
  carry a URL, a token or a path) is never forwarded.
- The fake keeps one inventory and derives its `apps` search hits from it, so a
  connect/disconnect shows up in search and in `/apps` in the same run. It can
  simulate a host without the surface (`appsAvailable: false`).

## BFF

| Route | Behaviour |
| --- | --- |
| `GET /api/apps` | `AppsResponse`, `Cache-Control: no-store`. `502 apps_unavailable` when the host cannot answer. |
| `POST /api/apps/:name/connect` | `204`, then the snapshot is invalidated so the next read is the host's new state. |
| `POST /api/apps/:name/disconnect` | same. |
| `GET /api/info` | `apps.available`, from the same cache; the probe never throws, so an unreachable host still boots. |

**One probe per window.** `AppsCache` holds the snapshot for 10 s (injectable
clock and TTL) and is shared by `/api/apps` and `/api/info`, so a page load does
not ask the host twice and a polling UI cannot hammer it. Two concurrent cold
readers share one in-flight probe instead of racing, and an action that lands
mid-probe prevents that stale answer from being cached. A completed answer —
including "this host has no such surface" — is cached; a *failure* is not, so a
transient outage does not pin a 502 for the whole window.

**Action guards**, in order:

1. throttle: 10 connect/disconnect calls per address in a 60 s fixed window,
   `429` with `Retry-After`. Every attempt counts, including an unknown name —
   the budget exists so the route cannot be used as an amplifier.
2. name shape: after decoding, 1–128 characters and no `/`, `\`, C0/C1 control
   character, `?` or `#`. Spaces and non-ASCII letters are allowed on purpose:
   a host may report `git hub` or `Über-Server`, and such a row has to stay
   actionable.
3. the name must be present in the current snapshot, compared exactly against
   the decoded name. **This is the authorization** — the "no wildcard proxy"
   rule in practice — and the only reason an arbitrary string cannot reach
   `experimental.mcp`; the shape check merely keeps a separator or a control
   character out of the URL and the upstream call.
4. the action's `BackendError` code decides the response, never the upstream
   text:

| Backend code | HTTP | Code | Reachable in a live deployment |
| --- | --- | --- | --- |
| `conflict` (server is `disabled` in the host config) | `409` | `apps_disabled` | no — fake and contract tests only |
| `not_found` (host dropped it between snapshot and action) | `404` | `apps_unknown_server` | no — the snapshot check answers the same 404 before the call; fake and contract tests cover this row |
| `invalid` | `400` | `apps_invalid_name` | no — the shape check answers `404 apps_unknown_server` before any backend call, the same code as an unknown name; `invalid` remains part of the backend vocabulary |
| `unsupported`, `unavailable`, anything else | `502` | `apps_unavailable` | **yes — the only live-reachable row** |

`liveAppAction` deliberately collapses *every* upstream rejection into
`BackendError("unavailable")`, because the upstream message may carry a URL, a
token or a workspace path. So a live host that refuses a connect, or has dropped
the server since the snapshot, answers `502 apps_unavailable`; the 409/404/400
bodies exist as the complete fixed vocabulary (and are exercised through the
fake), not as behaviour a live host can produce. No row ever forwards upstream
text.

## The `/apps` page

- The navigation entry appears only when `/api/info` says `apps.available`. A
  direct visit to `/apps` on a host without the surface redirects to `/`, the
  same rule `/code` follows for an unconfigured Code host.
- Two `section`s: **Servers** and **Skills**, with an **Add server** button
  in the header when the deployment can create servers.
  - `connected` / `pending` → Disconnect.
  - `failed` / `needs_auth` → Connect, plus Test and Reconnect where the
    host offers them; the notice after Test/Reconnect follows the probe
    answer (`ready`/`needs_auth`/failed), never a client guess.
  - `disabled` → no action for an operator row, with the note that the host
    configuration owns it; a user-added row may Connect/Test/Reconnect.
  - User-managed rows (`managedBy: "api"` from the host) also offer Remove
    behind the spec-09 confirmation. The host field is authoritative and
    survives a reload on Hans v0.9.2+ and the fake; live mode keeps the
    browser-persisted name mark until its list carries an owner field (#67).
    Marks are ignored for Hans/fake rows. Every other row — no owner field
    or a value other than `"api"` — shows "Configured by the host
    operator." and no Remove.
  - Every action's accessible name carries the server name; the button is
    disabled while its request runs.
- After an action the page re-reads `GET /api/apps` — the action endpoint
  answers `204`, then the page takes a fresh list, because the row must show
  what the host reports, not an optimistic guess.
- Failures are code-specific and never print upstream text: unknown server
  (gone from the config), disabled (host config), throttled (try again
  shortly), unavailable (the host did not answer).
- Skills show name, description and an `Auto` badge for `autoinvoke`; there is
  nothing to connect.
- Where the capability map offers it, each server row carries a **Tools**
  toggle (see UI wave #71 above): inventory with classification and
  enable state, per-tool enable toggle and permission mode with its
  exact rule, Refresh with the inline added/changed/removed review and
  owner approval, and a schema-generated run form for enabled tools.
  The toggle is absent on hosts that cannot list tools — never a
  placeholder row claiming an empty inventory.
- States: loading, failed with Retry, and independent empty states for servers
  and skills. An unavailable answer that appears after `/api/info` already said
  yes renders the unavailable notice instead of an empty page.

## Search

`app` hits used to be informational text. A hit now links to `/apps`, keeps its
kind (`server` / `skill`) and its localised status, and does not fetch anything
of its own.

## Security

- No upstream error text, URL, token or workspace path appears in any error
  body: every failure is a fixed message with a stable code. The server's
  `name` is the list's identifier — it ships in `GET /api/apps` and travels
  back in the action path by design.
- The name must exist in the snapshot, so the route cannot be turned into a
  generic MCP call proxy.
- Connect/disconnect are `POST` with a JSON body, so the existing cross-origin
  guard and content-type check apply before the route runs.
- All `/api/*` routes sit behind the session **or** Basic-auth guard
  (`AUTH_MODE`); there is no anonymous variant, and no admin proxy is involved
  (that is `ADMIN_PROXY` in spec 07, which is not implemented).

## Showing the absent surface

`FAKE_APPS=off` (fake backend only) makes the host answer as one without the app
surface: `/api/info` reports `apps.available: false` and `GET /api/apps`
answers `200 { available: false, servers: [], skills: [] }` — a deployment
fact, not a 502. A live host has no separate "unsupported" signal: when both
list calls reject, `/api/apps` answers `502 apps_unavailable` and `/api/info`
reports `apps.available: false` because its probe swallows the failure. So the
fake's switch is the only way to produce the honest `200` today, and a live
deployment without the surface looks like an outage until a host-side
capability flag exists. Reaching the hidden state in a browser needs a second
BFF started with `FAKE_APPS=off`; the E2E suite does not do that (see
End-to-end coverage).

## Known limitations

- **Ask-mode runs stop at the approval surface (#73).** The detail page
  submits runs without `approved`, so an `ask` tool is refused and the
  refusal copy points at the permissions area; completing such a run
  needs the #73 approval queue, not a claim of approval typed here.
- **No run from search hits or the composer.** `appKind: "tool"` hits
  remain reserved labels; running a tool is only offered in the server
  detail until a search/composer wave wires it.
- **The pinned live client cannot list tools at all**, so there the
  detail toggle is absent and the add-flow preview says so instead.
- **`available` follows the probe.** A host outage makes `/api/info` report
  `apps.available: false`, so the navigation entry disappears until the host
  answers again. That is the honest state (the page would otherwise show an
  error), but it means a transient tunnel drop hides the surface.
- **`disabled` is read-only.** Enabling a disabled server is host configuration
  (`opencode.json`); the app does not rewrite it.
- **No live push.** Status changes made in the TUI or by another client appear
  on the next read (page load, Retry, or after an action), bounded by the 10 s
  cache. The host does emit `mcp.status.changed`; wiring it into the event
  stream is a follow-up, not part of this slice.
- **One page per workspace.** `location.directory` is the BFF's
  `WORKSPACE_DIR`; there is no workspace switcher.
- **Actionable names are 1–128 characters and carry no `/`, `\`, control
  character, `?` or `#`.** Spaces and non-ASCII letters are fine: a listed
  `git hub` or `Über-Server` connects and disconnects like any other row, and
  tests pin both directions. A longer name is listed but cannot be toggled; the
  snapshot check still authorizes every call.

## Tests

- contracts: status tuple.
- `packages/opencode`: every MCP status mapped, `allSettled` partial failure,
  error truncation plus C1/bidi stripping, a malformed host row skipped instead
  of failing the list, skills without `path`/`content`, connect/disconnect
  calling the right method with the workspace, empty-name rejection, fake
  determinism and the connect → `connected` / disconnect → `pending`
  transitions, unavailable inventory throwing.
- `apps/server`: `/api/apps` shape and auth, cache (two calls in the window →
  one probe, one probe for two concurrent readers, a failed probe not cached),
  `available: false`, 502 without upstream text, connect/disconnect +
  invalidation, unknown name 404 from the snapshot check and from the shape
  check (each asserted with a backend spy proving the host is never called), a
  listed `git hub` / `Über-Server` acting with 204, `invalid` backend code 400,
  disabled 409, a POST on an unavailable surface 502, cross-origin POST 403,
  throttle 429 with `Retry-After` after ten refused names, `/api/info` sharing
  the probe.
- `apps/web`: five statuses and their actions, connect/disconnect with refetch,
  code-specific failures, skills with the Auto badge, empty states, loading,
  failed list with Retry, unavailable redirect, nav gating, search hit link,
  accessible action names.
- `apps/web` tools (#71): inventory render with known/unknown
  classification and the pending-review gate, toggle persisted from the
  host answer with focus restored after settle (no optimistic flip while
  held), refresh diff groups + approve-without-enable, mode change with
  the exact rule text, run forms for string/number/boolean/enum schemas,
  ask/block run refusals pinned to the backend 409 contract, plain-text
  results (host HTML never parsed), sanitised run errors, unsupported
  inventory learned away, live toggle absent, unsupported schema note.
- fake refresh (#71): the first `filesystem` refresh adds `list_directory`,
  changes `write_file` to pending/disabled with its approved description
  retained, drops `stat_file`; approval clears pending without enabling
  and a second refresh is stable.

## End-to-end coverage

`apps/web/e2e/apps.spec.ts` runs against the fake backend and proves, in a
browser:

- the sidebar's `nav-apps` entry opens `/apps`, the page lists all five fixture
  servers with the status text each one has (`connected`, `needs_auth`,
  `failed`, `disabled`, `pending`) and the two bounded error strings on the
  failing rows, `notes` has no action button and shows the disabled note, and the
  skills section shows both skills with the `Auto` badge on the autoinvoking one
  and no action;
- connect and disconnect follow the host: `github` goes `needs_auth` →
  `connected` (Connect turns into Disconnect) → `pending` after Disconnect. The
  change is asserted on the row, not as a global count, and it comes from the
  re-read after the 204 rather than from an optimistic client guess;
- a failing action keeps the row: a `502 apps_unavailable` for `postgres` renders
  "The host did not answer.", the row and its Connect button stay, and an
  upstream string carried in the error body never appears anywhere in the DOM;
- a deep link to `/apps` lands on the page inside the app shell, with the
  sidebar present and the entry marked `aria-current="page"`.

- the #71 detail flow, in two serial tests so each stays inside the shared
  10-per-minute action budget: expand `filesystem` → tools listed →
  toggle `read_file` off/on → Refresh shows the added/changed/removed
  review → approve all pending (still disabled) → enable `write_file`;
  then permission `read_file` to ask and back, run the read tool with its
  schema argument and see the plain result, set `write_file` to block
  and confirm its run is refused with no result.

The inventory is the fake's fixture (`packages/opencode/src/fake-apps.ts`): no
real MCP server is contacted and no credential is involved. That inventory is
process-wide while Playwright runs four workers, so the two tests that read or
change it run in `describe.serial`, and each test presents its own
`X-Forwarded-For` to stay inside the per-address action throttle.

**The hidden state is unit-tested only.** The E2E BFF starts once with
`FAKE_APPS=on` and the Vite dev server proxies to that one process, so a second
deployment with `FAKE_APPS=off` is not reachable from the same run. The
`available: false` behaviour — no navigation entry, the redirect away from
`/apps`, the unavailable notice — is pinned by unit tests only
(`apps/web/test/apps-page.test.tsx`, `apps/server/test/apps.test.ts`, and the
fake's own tests), not by a browser test. The same holds for loading, the failed
list and Retry, which the browser suite does not make wait on a stalled read.

## Not in scope

Completing `ask`-mode runs (the #73 approval queue), running tools from
search hits or composer mentions, OAuth for `needs_auth` servers (that stays in
OpenCode's own UI / the Code surface), editing server configuration, and
multiple workspaces.
