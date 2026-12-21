# 01 — System Architecture

## Context

```
┌──────────┐      HTTPS       ┌──────────────┐      HTTP/SSE      ┌──────────────┐
│ Browser  │ ───────────────▶ │  BFF + Web   │ ─────────────────▶ │     Hans     │
│ (React)  │ ◀─────────────── │  (Bun/Hono)  │ ◀───────────────── │   (chat)     │
└──────────┘   same-origin    └──────────────┘   localhost only   └──────┬───────┘
                                                                          │
                                              ┌───────────────────────────┼───────────────────────┐
                                              ▼                           ▼                       ▼
                                        Model providers              MCP servers           Workspace / git
                                        (self-hosted/API)          (browse, rea, …)        (files, worktrees)
```

The browser never talks to the host backend directly. The BFF owns
authentication and selects the active `ChatBackend` (Hans or the
deterministic fake) on the same origin. The optional Code surface is a
separate OpenCode UI host and is not part of the chat backend.

## BFF surface

The BFF is **not** a generic reverse proxy. It exposes a fixed, allowlisted API
and forwards only those calls to the configured backend:

- sessions, messages, prompt, interrupt, fork/revert, compact
- prompt queue (inbox list/update/cancel)
- model/agent lists and selection
- permissions and forms
- events (SSE)
- artifacts (metadata, signed URL, storage via OpenCode)
- image generation and web search (feature-gated)
- multi-source search: web providers, workspace files, chat history, apps (V2)
- schedules and background jobs (feature-gated)
- export/import
- MCP status and read-only tool listing; add/connect only behind the admin
  surface
- STT proxying for dictation, `/api/transcribe` (V2)

Never exposed through the BFF, even behind authentication:

```
/api/fs/*          /api/shell*       /api/pty*
/api/config*       /api/credential*  /api/debug/*
/api/plugin*       /api/pair         /auth/connect/*
/api/experimental/fs/write
```

These routes can read or write the host, start processes, mint credentials or
reveal secrets. The Code surface is the deliberate exception: it is a separate
authenticated origin with its own ticket flow, not a wildcard BFF proxy. A
config-only admin route (`/admin/opencode/*`, `ADMIN_PROXY=on`) remains as a
fallback with a narrower allowlist: read config, update config, list/connect
MCP. It never forwards plugin, credential, pair, fs, shell or pty routes.

Every session is created with an explicit `location.directory` taken from
`WORKSPACE_DIR`; the browser never chooses a filesystem path.

## Components

| Component | Responsibility |
| --- | --- |
| `apps/web` | React UI, rendering registry, composer, transcript, settings, surface switch |
| `apps/server` | Bun/Hono BFF: auth, session cookie, same-origin proxy, static files, STT proxy |
| `apps/code-host` | Authenticated proxy that embeds the original OpenCode web UI |
| `apps/artifact-host` | Separate origin for sandboxed agent artifacts |
| `packages/opencode` | Typed `ChatBackend` adapters: `HansBackend` over Hans HTTP, the deterministic fake, fixtures |
| `packages/contracts` | Shared types, event normalization, error shapes |

## Integration options

Historical decision record. The chat backend now runs on Hans (option A's
OpenCode path was removed in #67); the Code surface still embeds OpenCode's
own UI.

| Option | Description | Pros | Cons | Verdict |
| --- | --- | --- | --- | --- |
| **A. BFF + OpenCode server** | `opencode serve` as a separate process; BFF uses `@opencode/client` | Code surface can embed the official UI; process isolation; simple upgrades; CORS solved by proxy; can run on a VPS | Two processes; localhost hop | **Default for v1** |
| **B. Embedded SDK** | `@opencode/sdk` hosts OpenCode inside the Bun BFF | Single process; no network hop; plugin transforms; tight integration | No official web UI, so no Code surface; experimental surface; lifecycle/cleanup; harder upgrades | **Spike, adapter behind the same port** |
| **C. Fork OpenCode web UI** | Extend the official UI | Fast start; native features | Coupled to upstream; hard to make ChatGPT-like; auth/UX constraints | Rejected |
| **D. Static client** | Browser talks directly to OpenCode (like `opencode-pwa`) | No backend | CORS, auth, secret exposure, no same-origin, no artifact host | Rejected for this product |

## Recommended path

1. Build v1 on **A**.
2. Define a `ChatBackend` port in `packages/opencode` with adapters for
   Hans (`HansBackend`) and the in-process `FakeBackend`; the embedded SDK
   remains a spike.
3. Ship A. Keep B as an experimental mode for single-process deployments once
   the SDK surface is stable enough.
4. Re-evaluate after the first working chat if the localhost hop or the second
   process becomes a real problem.

## Data flows

### Prompt and stream

1. Browser posts to `/api/chat/:sessionId/prompt` (same origin, session cookie).
2. BFF validates auth, CSRF and payload, then calls OpenCode
   `session.prompt`.
3. BFF subscribes through `event.subscribe()` and forwards normalized events
   over SSE (`/api/events`).
4. Browser folds deltas into the transcript.
5. On completion, the browser reconciles with `message.list({ sessionID })`.

### Permission

1. OpenCode emits `permission.asked`.
2. BFF forwards it; the UI blocks the affected tool card.
3. User chooses allow/deny.
4. BFF calls `permission.reply`; OpenCode resumes.

### Artifact

1. OpenCode writes an artifact (provider, entry, URL).
2. UI requests `/api/artifacts/:id` from the BFF.
3. BFF returns metadata and a signed artifact URL on the artifact origin.
4. The artifact origin serves the content with a restrictive CSP; the UI embeds
   it in a sandboxed iframe without `allow-same-origin`.

## Repository layout

```
apps/
  web/                 React + Vite
  server/              Node + Hono BFF
  artifact-host/       static artifact origin
  code-host/           authenticated OpenCode UI proxy (V2)
packages/
  contracts/           shared types and event normalization
  opencode/            backend adapters
  ui/                  design system
docs/
  clean-room/          observation (builder cannot read)
  spec/                specification (builder reads)
  architecture/        decisions
  matrix/              feasibility
  decisions/           ADRs
features/              product scope and acceptance
```

## Failure modes

| Failure | Behavior |
| --- | --- |
| OpenCode down | BFF returns 503; UI shows a reconnect banner; drafts preserved |
| Event stream drops | Client reconnects with backoff; resyncs messages |
| Provider error | Structured error card; retry available |
| BFF restart | Session cookie survives; UI reloads state from OpenCode |
| Artifact origin down | Artifact panel shows an error; chat continues |
| Disk full | Uploads rejected; clear error; no partial state |

## Observability

- Structured logs (JSON) with request ID, route, status, latency.
- No prompt or attachment content in logs by default.
- Metrics: request rate, error rate, stream duration, first-token latency.
- Health endpoint: `/healthz` checks BFF and OpenCode.
- Optional OpenTelemetry later.
