# Roadmap

Phases are vertical slices: each ends with something usable and testable.
Function comes first: the reference UI is the model for behavior and measured
defaults, not a pixel target. Visual polish is M6, after the functional
surfaces work.

Tracking: the milestones `v1.0` and `v2.0` on GitHub hold one issue per phase,
one per V2 capability and one release checklist each. Progress is visible at
<https://github.com/all-the-rest/openchat/milestones>.

## M0 — Clean-room analysis

**Goal:** an evidence-backed specification and a feasibility decision.

- Observe the authenticated reference UI (desktop + mobile).
- Fill the surface inventory, rendering matrix and design tokens.
- Derive `docs/spec/**`.
- Confirm the OpenCode integration spike (`@opencode/client`).
- Resolve the open questions in the spec.

**Exit:** no `OPEN:` blocks the first vertical slice; no reference assets in the
repo.

## M1 — Walking skeleton

**Status:** implemented (`apps/web`, `apps/server`, `packages/opencode`); see
[`implementation/01-m1-m2.md`](implementation/01-m1-m2.md).

- pnpm workspace, `apps/web`, `apps/server`, `packages/opencode`.
- Auth (`basic` first), same-origin proxy, `/healthz`.
- Session list, new chat, prompt, SSE stream, stop.
- `ChatBackend` fake + fixtures from day one; E2E runs with `BACKEND_MODE=fake`
  and no provider (ADR-0004).
- Plain text transcript with user/assistant messages.
- i18n scaffold (`en`, `de`) from the first component, with a lint gate that
  fails on hard-coded UI strings (ADR-0003) and a language switch persisted in
  `localStorage`.
- Playwright smoke: login → send → receive → stop.

**Exit:** a real prompt streams end to end against a local OpenCode server, the
same flow passes against the fake backend without any provider call, and no
component contains a literal user-visible string.

No visual polish in M1 beyond the measured defaults needed for a usable layout.

## M2 — Rendering core

**Status:** implemented and documented (2026-11-17). The exit evidence — code,
tests, screenshots, safety properties and what is not covered — is in
[`implementation/01-m1-m2.md`](implementation/01-m1-m2.md#m2-exit-evidence); the
first visual pass is in [`implementation/02-ui-review.md`](implementation/02-ui-review.md).

- Renderer registry and message part model.
- Markdown/GFM, code highlighting, tables, math, Mermaid.
- Reasoning block, tool cards, error cards.
- Auto-scroll, jump-to-latest, copy.
- Fixture-based visual tests.

**Exit:** a rich assistant message renders correctly and safely.

## M3 — Composer and controls

- Attachments (text, image, PDF), drag/drop/paste, limits.
- Model and agent pickers.
- Permission cards (allow once/always/deny).
- Retry, edit, branch, compaction notices.
- Theme tokens and the light/dark switch.

**Exit:** a tool-using agent can run with explicit approvals from the UI.

## M4 — Artifacts and media

- Artifact host on a separate origin and sandboxed iframe.
- Artifact list, viewer, download (read-only in v1).
- Image generation and gallery.
- File/PDF previews.
- Sandbox security tests (cookie theft, fetch, top navigation, self-navigation
  egress).

**Exit:** an agent-generated static HTML artifact renders safely; a generated
image persists.

## M5 — Agents and tasks

- Todos and planning view.
- Subagent parent/child view.
- Scheduled tasks (`/tasks`), pause/resume.
- Worktrees for parallel tasks.
- Browser MCP status and live tool cards.
- Web search citations and source cards.

**Exit:** an agent plans, creates a task, runs it, and the UI shows the whole
lifecycle.

## M6 — Polish

- Command palette, global search.
- PWA shell, offline banner.
- Full accessibility pass (axe, keyboard, screen reader).
- Export/import, usage panel.
- Responsive and mobile polish.
- Issue #8 second slice (a11y/mobile): dependency-free focus order, keyboard
  map, coarse-pointer composer/header and reduced-motion guard — see
  [`implementation/36-a11y-mobile.md`](implementation/36-a11y-mobile.md). The
  axe pass and OBS-038 remain open.

**Exit:** WCAG 2.2 AA pass with no serious findings; mobile core flow works.

## M7 — Deployment

- Docker Compose, Caddy, artifact origin, backups.
- Session auth mode, secrets, rate limits.
- Monitoring and runbook.
- Upgrade and rollback test.
- Successor duties for `opencode-web-gate`: local tunnel mode, shared OpenCode
  service, agent tool runtime, resource guards, update policy, atomic deploy
  ([parity inventory](research/opencode-web-gate-parity.md), issue #20).

**Exit:** a fresh host can be deployed from the docs and restored from backup.

## 2.5 — Agent memory and model fallback

**Goal:** persistent, agent-managed memory across sessions — an atomic,
provenance-carrying fact store (L2), a bounded injected index, pull-on-demand
retrieval and an owner override, with L3 retrieval as a staged growth path.
Tracked as issue #49; decided in
[`decisions/0008-agent-memory.md`](decisions/0008-agent-memory.md).

- **Alignment (slice 0, blocking)** — ADR-0008, the Memory section in spec 06,
  this milestone line and the issue #49 rewrite; nothing builds until the
  builder's read set agrees on the design.
- **Verification (slice 1)** — spikes for the injection API, export shape and
  per-agent permission enforcement; results recorded in the issue.
- **Store + tools (slice 2)** — `facts.jsonl`/`INDEX.md`/`audit.jsonl`, the
  single-writer BFF route and fresh-volume bootstrap, batch `mem_*` MCP tools,
  clean-room write filters, audit and seed entry.
- **Injection (slice 3)** — push the bounded `memory.index` entry on session
  create (plus host-created child sessions), re-put on change; fake-backend
  entries.
- **`/memory` (slice 4)** — browse/edit/delete/export/audit override, `en`/`de`
  i18n, plain-text rendering.
- **Lifecycle (slice 5)** — supersession, TTL, confirmation-only renewal,
  prune dry-runs, backups and ops notes.
- **Curator (stage, not base)** — option D committed as the next stage toward
  the quality bar, gated on the remaining verification hypotheses.
- **L3 stage 1 (staged)** — FTS5 over a redacted transcript export with merged
  ranking, on owner sign-off; embeddings (stage 2) only on an explicit owner
  decision.
- **Model fallback (issue #54)** — chat-chain wiring of the one-retry policy: a
  retryable first-attempt failure before any text switches once to the next
  free-or-capped model with one i18n notice; no history rewrite. See
  [`implementation/35-fallback-wiring.md`](implementation/35-fallback-wiring.md).

**Exit:** every slice's gates pass on green CI — `pnpm run gates:fast`
(lint, typecheck, test, build, `ratchet check --tier fast`) and the E2E smoke —
with the store secret-free, the push layer bounded and the review-gated fallback
named.

## v1 additions (owner, 2026-11-17)

Five capabilities were added to v1 after M0 and are tracked as issues:

| Issue | Feature | Phase |
| --- | --- | --- |
| #21 | File upload and download for agent-produced files | M3 (transport) + M4 (file cards) |
| #22 | Office documents: DOCX create/fill, XLSX, PDF conversion | M4 |
| #23 | Python toolchain (python-docx, openpyxl, pypdf, markitdown, pillow) in dev and the production image | M3 setup, M7 image |
| #24 | PWA: installable shell, offline state, generated icon set | M6 |
| #25 | Per-chat working files directory with quotas and path safety | M3 |

They do not reorder the phases; M1 and M2 stay the current slice. The Python
toolchain is the only one that changes the deployment image (M7), so its size
budget is part of the deployment checklist.

## Deferred / V2

V1 is the chat core only. These are specified but not built in v1:

- ~~**Code surface**~~ — removed 2026-12-21 (was the Chat | Code switch and
  the original OpenCode web UI; spec 13, ADR-0005).
- **Dictation** — device recording and local STT (FR-34…36).
- **Interactive artifacts** — user input, calculation, present mode, artifact →
  chat bridge (FR-37…40). V1 may ship a read-only artifact viewer, but the
  interactive layer is V2.
- **Multi-source search** — chats, workspace, web providers and apps in one
  query (FR-44…45).
- The reference "Work" surface (excluded by the owner 2026-11-17; chat only).
- Canvas/document editor.
- Maps, rich cards, video.
- Realtime voice mode.
- Multiplayer.
- Multi-user.
- **Rune UI** — the web UI migration to [Rune](https://github.com/anomalyco/rune)
  is deferred, with no MCP server. Issue #165 stays open as a deferred backlog
  item; it is not part of the 3.2 release and does not block it.
