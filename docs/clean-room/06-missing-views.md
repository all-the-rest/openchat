# 06 — Views OpenChat Should Have but Does Not (Gap Analysis)

**Status:** 2026-12-15. Comparison of three inventories:

- **Soll (target):** `docs/spec/02` route table and section rules,
  `docs/spec/04` (add menu), `docs/spec/07` (settings sections), the surface
  inventory in `02-surface-inventory.md`, the Android route vocabulary
  (OBS-060/061).
- **Ist (built):** the route switch in `apps/web/src/App.tsx` and the page
  components it mounts, verified by reading the code on 2026-12-15.
- **Evidence:** OBS-010 … OBS-042 (E1/E2/E3, desktop + 390×844 mobile +
  breakpoint sweep), OBS-060 … OBS-062 (E4 manifest metadata). Layout
  numbers below are quoted only where an OBS entry measured them; anything
  else is marked `open` and must not be built from this document alone
  (00-method: a requirement needs E2/E3).

Classification:

- **GAP** — our own spec requires the view, OpenChat does not render it.
  Distilled into buildable requirements in `docs/spec/15-missing-views.md`.
- **DEFERRED** — target view, consciously postponed (spec 01/02); recorded
  here so the absence reads as a decision, not an oversight.
- **DESCOPED** — the reference has the view; spec 01 excludes it for a
  single-user self-hosted product. No requirement.
- **OPEN-LAYOUT** — the view exists (or its route does) but its layout was
  never observed; a probe is needed before specifying measurements.

## 1. Views with no route at all

### 1.1 Project list and project detail — `/projects`, `/projects/:projectId` (DEFERRED, layout OPEN)

- **Soll:** spec 02 routes table; sidebar section "Projects, expandable to
  their chats" (OBS-011, E1/E2).
- **Ist:** no route, no page, no sidebar section. `SessionSidebar` renders
  one flat chat list (with subagent children grouped under parents) and a
  local title filter.
- **Why deferred:** OpenCode 2.3 exposes no project-creation API and v1 runs
  in a single workspace directory (spec 02). The route must not be faked.
- **Layout (observed part, OBS-011):** a collapsible sidebar section below
  "Pinned"; the project row expands inline and its chats appear indented
  beneath it; section remembered collapsed/expanded. Section label style:
  14 px/18 px, weight 500, muted grey, at the sidebar's 16 px inset; rows
  35 px high, radius 8, gap 8, padding 6×10, labels 14 px/20 px.
- **Layout (unobserved):** the detail page (instructions, files, chats per
  spec 02) — OBS-025 is `open`. No measurements exist; do not invent any.

### 1.2 Library — `/library` (GAP as named view; OPEN-LAYOUT)

- **Soll:** spec 02 route "`/library` — generated images, files and
  artifacts"; reference sidebar entry (OBS-011); APK path `/library`
  (OBS-060).
- **Ist:** the function lives at `/artifacts` (document list + image
  gallery + per-id viewer) plus a per-chat file block in the thread
  (`ChatFiles`, inline between header and transcript). There is no
  `/library` route and no unified media/files/apps list.
- **Layout:** gallery grid inside `/artifacts` is our own design; the
  reference library page itself was never probed (inventory: `open`).
  Only the sidebar row (OBS-011) is measured. Any `/library` alias route
  needs an observer probe first if it is to be more than a redirect.

### 1.3 Image gallery own view — `/images`, `/image-gen` (GAP, OPEN-LAYOUT)

- **Soll:** APK paths (OBS-060); FR-27 (generate images, show in a
  gallery); inventory row "Image generation and image display" (OBS-021,
  `open`).
- **Ist:** `ImageGallery` is embedded in the `/artifacts` page ("gallery"
  heading); generated images appear as artifacts. No `/images` route, no
  generation view, no image editing.
- **Layout:** unobserved in the reference. Our gallery anatomy (thumbnail
  grid → viewer route) is the de-facto design; a dedicated view needs
  OBS-021 before it becomes a requirement.

### 1.4 Settings sub-views — `/settings/models`, `/settings/agents`, `/settings/connectors`, `/settings/appearance`, `/settings/data` (GAP)

- **Soll:** spec 02 routes table; spec 07 sections Models / Agents /
  Connectors / Appearance / Data / Server; reference settings shell
  (OBS-037, E1/E2).
- **Ist:** one `/settings` page with five stacked sections: language (+theme
  toggle), defaults (model select, agent select), fallback policy, host
  default (read-only), server status (version, host reachable, dictation,
  documents). Verified against `SettingsPage.tsx` (133 lines).
  - Models sub-view: **missing** — no provider/model list with context,
    capabilities, cost, or a "set default" beyond the defaults select.
  - Agents sub-view: **missing** — no agent list with mode/model or
    read-only permission rules.
  - Connectors: functionally covered by the separate `/apps` page (MCP
    servers, tools, skills, connect/disconnect), not by a settings
    sub-view; spec 07's "Open OpenCode settings" affordance is not on the
    settings page.
  - Appearance: theme + language exist; the **reduced-motion toggle**
    (spec 07) is missing — motion follows the OS setting only.
  - Data: per-chat Markdown export exists (session menu); export-all /
    delete-all / storage locations / backup hints are **missing**.
  - Server: present (status rows).
- **Layout (OBS-037, desktop):** settings is a full-page surface with its
  own 340 px sidebar (same 35 px rows as the chat sidebar; the active row
  carries the rounded selected background) and a 768 px content column.
  Content page anatomy: 24 px H1 at 28.8 px line height, one-line muted
  description, grouped rows separated by 1 px rules; row label 16 px,
  description 14 px muted, value right-aligned with an edit affordance;
  destructive action as a 36 px red pill (red text on a light red
  background, no border). Sidebar groups (capability classes, not copy):
  profile/account, app (general, appearance, notifications, voice,
  personalisation, keyboard), data & privacy.
- **Layout (mobile, our rule — not observed):** per spec 02 the sidebar
  is an overlay drawer below 1024 px (in the reference web UI: below
  768 px, OBS-035) and the content column is one
  column with 16 px insets below 640 px; the settings sub-nav must remain
  reachable as a list, never as a hidden gesture. Destructive pill actions
  keep ≥44 px touch height on coarse pointers (spec 09) even though the
  desktop measurement is 36 px.

### 1.5 Scheduled-tasks prompt view — `/scheduled` (GAP in form; layout OBS-042)

- **Soll:** reference "Plan" surface (OBS-042, E1/E2): H1, one-line
  description, filter chip, a chat-style composer ("plan a task" + add /
  dictate / send), task rows (icon, title button, muted "schedule · next
  run" line, hover actions pause/edit/more), and a collapsible
  "Recommended" list of one-line suggestion rows each with a plus action.
  Rows are 1 px-ruled list rows (not cards) in the chat-width content
  column. Creation is by natural-language prompt, not a form.
- **Ist:** `/tasks` ships schedules + background jobs with a structured
  form (prompt, session, schedule kind, datetime/duration, end condition).
  No prompt-composer creation, no filter chip, no recommendations.
- **Layout notes for a future prompt view:** content column capped like
  the thread (768 px, OBS-016); our rows must name the task once (the
  reference repeats the title in three accessible names per row — do not
  copy that, OBS-042); hover-only actions must become permanently visible
  on coarse pointers; recommendations stay static/empty, never
  account-derived (OBS-019 rule).

### 1.6 Not-found view (GAP)

- **Soll:** spec 02 "Every route defines: loading skeleton, empty state
  with one primary action, error state with retry …, offline state".
- **Ist:** unknown paths redirect silently to `/` (catch-all in
  `App.tsx`); there is no not-found view. Load/error/empty states exist
  per page (e.g. artifacts, sidebar) but are not uniform.
- **Layout:** target pattern only (no reference measurement exists):
  centred narrow column, heading, one-line explanation, one primary
  action back to the landing surface; reachable by screen reader as the
  page's single `h1`. This is a product-owned view, not a reference view.

## 2. Missing sub-views inside existing views

### 2.1 Sidebar sections: Pinned and Projects (GAP / DEFERRED)

- **Soll (OBS-011):** top-to-bottom — brand row (account menu, search,
  collapse), primary actions (New chat, Plan, Library, Plugins, Discover),
  collapsible sections **Pinned**, **Projects**, **Recent**, profile
  footer (avatar, display name, plan line). Only "New chat" carries a
  persistent selected background on the landing surface; sections remember
  their state; only one row carries the persistent selected background at
  a time; the sidebar scrolls independently of the thread.
- **Ist:** brand row without account menu/collapse (name + user text),
  New chat, flat navigation (Tasks, Search, Memory, gated Apps/
  Worktrees/Artifacts), one "Chats" section with a local filter and
  subagent children. No Pinned section (model favourites in the model
  picker are a different feature), no Projects section, no profile footer,
  no plan line (n/a, single user).
- **Layout (OBS-011):** section labels 14 px/18 px weight 500 muted at
  x16; rows 35 px high, 328 px wide at x6, radius 8, gap 8, padding 6×10,
  14 px/20 px labels; recent chats single-line, ellipsis-truncated, active
  chat highlighted with a trailing run-status indicator. Mobile:
  the whole sidebar is an overlay drawer below 1024 px in OpenChat
  (reference web: below 768 px, OBS-035 — spec 02 keeps our 1024 px rule),
  340 px wide, `max-width: 85vw`.

### 2.2 Landing suggestion rows (GAP)

- **Soll (OBS-019/035):** below the composer, 0–3 suggestions. Desktop:
  52 px chips, radius 16, 16 px, one leading icon/emoji, single line
  truncated. Mobile (<640 px): full-width rows (observed 358×52 at 390 px
  → 16 px insets), icon + label, 16 px muted text. The set varies (0–3)
  and is account-derived in the reference.
- **Ist:** `LandingPage` renders heading + composer only; no suggestion
  element in any state.
- **Our rule (spec 02):** static suggestions, a recent local chat, or
  nothing — never derived from stored personal data unless the owner
  enables it. Absence is a valid state and must not leave a gap.

### 2.3 Composer add-menu panel and mobile attachments sheet (GAP)

- **Soll (spec 04, OBS-036):** the plus button expands an inline panel
  above the composer: 768×378 px at desktop, radius 20, 1 px border,
  8 px padding, an inner 360 px scroll area, 36 px rows (radius 12,
  padding 6×8) with a 14 px label and a muted 12–14 px description,
  separators between groups, first row highlighted; the panel scrolls
  internally and does not move the composer. Capability rows observed, in
  order: attach photos/files from the device; attach from a file library;
  create image; web search; start a chat inside a project; deep-research
  mode; sketch/draw; calendar connector; template/skill creator;
  presentation creator. On mobile the same actions open a bottom sheet
  (spec 04).
- **Ist:** the attachment button opens the OS file picker directly
  (`AttachmentChips` file input, `accept` list). No panel, no sheet, no
  tool rows, no camera capture attribute. Spec 04's rule "no row is a
  dead placeholder; a section is absent when the backend cannot serve it"
  has nothing to attach to yet.
- **Layout (mobile):** bottom sheet, full-width, drag handle, rows
  ≥44 px on coarse pointers (spec 09 overrides the 36 px desktop row
  height); sheet closes on Escape/backdrop/action and restores focus to
  the plus button.

### 2.4 Session title-menu items (GAP, except rename/delete/export)

- **Soll (OBS-029):** 240 px menu, radius 16, padding 10, 36 px rows
  (220×36, radius 12, padding 6×10, 14 px): rename, pin, plugins submenu,
  lock chat, show files in chat, archive, delete, move to project.
  Destructive actions sit in the same list in the reference; deletion
  opens a confirmation modal (OBS-030).
- **Ist:** `ChatMenu` ships rename (inline form), delete (confirm),
  export, and compact. Pin and archive are named in spec 02's v1 list but
  **not implemented** (the component comment says so); plugins submenu,
  lock chat and move-to-project are absent (lock/move are n/a/deferred
  with projects); "show files" exists instead as the always-present
  inline `ChatFiles` block (§2.5).
- **Our layout rules (spec 02/OBS-030):** destructive actions separated
  and marked; confirmation names the chat, states irreversibility, and
  requires an explicit, initially unchecked choice (the reference
  pre-checks an option — do not copy that).

### 2.5 Right rail / session panel (GAP; measurements OPEN)

- **Soll:** spec 02 shell diagram — optional right rail (artifact /
  canvas / files) beside the 768 px thread on desktop; on tablet a
  full-height sheet over the thread; on mobile a separate route or
  full-screen sheet. Inventory marks the right rail `open` (OBS-040 covers
  only the inline interactive element).
- **Ist:** no rail. Chat files render as a compact inline block between
  header and transcript, visible only when the chat owns a file;
  artifacts open as the separate `/artifacts/:id` route.
- **Layout:** target anatomy only — a panel column right of the thread
  (desktop ≥1024 px), a sheet (640–1023 px), a full-screen route/sheet
  (<640 px), each with its own heading and close affordance, focus
  trapped while open and restored on close. Pixel measurements are
  `open` (OBS-020); this document deliberately invents none.

### 2.6 Temporary chat (DEFERRED — conditional)

- **Soll (OBS-013):** a pill button without an icon in the shell above the
  landing H1; the session is not written to history.
- **Ist:** no control rendered. Spec 02 makes it conditional: build only
  if the storage layer can enforce non-persistence; otherwise hide rather
  than fake it. The OpenCode session store currently persists everything,
  so the honest state is "hidden".
- **Layout if built (OBS-013):** pill button above the centred H1 (24 px/
  28.8 px), visually subordinate to the composer; active state must be
  unmistakable (the user must never believe they are in a saved chat).

## 3. Reference views deliberately not built (DESCOPED)

Recorded so "missing" is never misread as "forgotten". Layouts were not
observed (or only at E4-path level) and **no requirement** follows.

| View | Reference evidence | Why not in OpenChat |
| --- | --- | --- |
| Voice conversation (full-screen call, `/voice`, voice-call activities, assist role) | Green voice button (OBS-012); `DotsVoiceCallActivity`/`OrbitVoiceCallActivity`/`AssistantActivity` + voice-interaction service (OBS-060/061) | Realtime duplex voice is out of scope (spec 01); dictation (FR-34…36) is the voice feature. A call-screen layout needs its own probe if ever scoped. |
| Public share pages (`/share/…`, `/s/…`) | E4 paths; web share action disabled while streaming (OBS-015) | No public sharing in v1 (spec 01). Export (Markdown) is the sharing substitute. |
| GPT store / catalogue detail (`/g/…`, `/b/…`, `/discovery-hub`, `/plugins`) | Sidebar rows (OBS-011); E4 paths | Nothing to sell or install in a single-user self-hosted product; `/apps` lists this workspace's own MCP servers/skills. |
| Codex remote pairing + bubble (`/codex/pair`, `/codex/remote/thread/…`, bubble activity) | E4 paths/activities only | `/code` embeds this server's OpenCode UI (blocked on narrow screens by design); a mobile-first remote-thread view is a new product view, not a reference layout we have observed. OBS: `open`. |
| Consumer verticals: health, wallet/Dots, finances, football, shopping, college-plan, spaces/presentations, sites | E4 paths + permission surface (OBS-060/061) | No single-user need; the ~90-permission surface (health, SMS, contacts, NFC, location, billing) is explicitly not a model. The one transferable pattern — explain-before-permission rationale screens — is recorded as R-MOB-12 in the research note. |
| Account/billing/family settings (plan, parental controls, trusted contacts, pets) | OBS-037 tree | Not applicable (spec 07 "Explicitly not in scope"). |
| Auth deep-link landings (QR login, OTP, continue-registration) | E4 activities/paths | Single-password session login; no email identity to verify. |

## 4. Summary matrix

| # | View | Class | Layout evidence |
| --- | --- | --- | --- |
| 1.1 | Projects list/detail | DEFERRED + OPEN-LAYOUT | Sidebar anatomy OBS-011; detail open |
| 1.2 | Library (`/library`) | GAP (as named view) + OPEN-LAYOUT | Sidebar row only |
| 1.3 | Images own view (`/images`, `/image-gen`) | GAP + OPEN-LAYOUT | None (OBS-021 open) |
| 1.4 | Settings sub-views (models/agents/appearance/data, connectors-in-settings) | GAP | Shell measured OBS-037 (desktop); mobile rule from OBS-035/spec 02 |
| 1.5 | Scheduled prompt view (`/scheduled`) | GAP (form differs) | Anatomy OBS-042 |
| 1.6 | Not-found view | GAP (own-spec rule) | Target pattern (no reference) |
| 2.1 | Sidebar Pinned/Projects sections | GAP / DEFERRED | Measured OBS-011 |
| 2.2 | Landing suggestions | GAP | Measured OBS-019/035 (mobile rows) |
| 2.3 | Composer add-menu panel / attachments sheet | GAP | Measured OBS-036 (desktop); mobile sheet = spec 04 rule |
| 2.4 | Title-menu pin/archive (+submenu/lock/move) | GAP (pin/archive) | Measured OBS-029/030 |
| 2.5 | Right rail / session panel | GAP + OPEN-LAYOUT | Spec 02 anatomy only (OBS-020 open) |
| 2.6 | Temporary chat | DEFERRED-conditional | Button OBS-013 |
| 3 | Voice call, public share, GPT store, Codex bubble, verticals, account settings, auth landings | DESCOPED | E4-path or not observed; no requirements |

Distilled, buildable requirements for the GAP rows: `docs/spec/15-missing-views.md`.
