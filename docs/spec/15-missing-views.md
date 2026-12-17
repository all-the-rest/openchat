# 15 — Missing Views (Soll/Ist Gaps)

**Status:** 2026-12-15. Distilled from the clean-room gap analysis
(`docs/clean-room/06-missing-views.md`).
**Tracker:** MV-01 → #78, MV-02 → #79, MV-03+MV-04 → #80, MV-05 → #81,
MV-06 → #82, MV-07 → #83, MV-08 → comment on #72, MV-09 → #84.
Mobile-polish gaps (safe-area, 44 px targets, 360 px/keyboard tests) → #85;
PWA share target + shortcuts → #86; Web Push → #76 (implemented: the
service worker's `push`/`notificationclick` handlers and the
`/settings/notifications` sub-view are documented in
`docs/implementation/54-web-push.md`).
This file is the builder-facing
contract: every requirement below is a view our own spec (02/04/07) or the
route table already promises but the app does not render today. Evidence
column cites observation IDs; layout values are measurements, not
stylesheet excerpts. Views that are deferred or descoped are listed at the
end as explicit non-requirements — do not build them from the reference.

General rules for every view in this file (spec 02/09):

- Every route defines loading skeleton, empty state with one primary
  action, error state with retry, and offline behaviour.
- Touch targets ≥44×44 px on coarse pointers; no hover-dependent action.
- All user-visible strings via i18n (`en`, `de`); suggested key names are
  given per requirement — final keys follow spec 12 conventions.
- Focus is restored to the trigger when an overlay closes; overlays never
  trap focus permanently.
- No account-derived personalisation by default (OBS-019).

## MV-01 — Settings sub-views

**Routes:** `/settings/models`, `/settings/agents`, `/settings/appearance`,
`/settings/data`, `/settings/connectors` (spec 02). Evidence: OBS-037
(shell), spec 07 (sections).

**Layout (desktop ≥1024 px, OBS-037):** full-page surface; own sub-navigation
column on the left (340 px in the reference; ours reuses the app sidebar
width token), content column capped at 768 px. Content page anatomy: one
`h1` (24 px/28.8 px), one-line muted description, grouped rows separated by
1 px rules; row label 16 px, description 14 px muted, value right-aligned
with its edit affordance; destructive actions are pills separated from the
rest. Active sub-view row carries the selected background; exactly one row
is selected at a time.

**Layout (mobile <1024 px):** sub-navigation becomes a list view (one
column, 16 px insets); choosing a section navigates to its page with a back
affordance to the settings list. Below 640 px section pages are a single
column; destructive pills keep ≥44 px height on coarse pointers.

**Content per sub-view:**

- Models: provider/model list from OpenCode with context window,
  capabilities (reasoning, image input, PDF input) and cost where reported;
  "set as default for new chats"; configuration path shown, credentials are
  never edited here (spec 07).
- Agents: agent list with mode and model; default agent choice; effective
  permission rules read-only.
- Appearance: theme (system/light/dark), language (en/de), reduced-motion
  toggle (explicit on/off/auto-off-by-OS). The toggle is missing today and
  is part of this requirement.
- Data: export (all sessions as one archive and per-session, reusing the
  existing Markdown export), delete-all-data with the MV-06 confirmation
  pattern, storage locations and backup hints. No telemetry by default.
- Connectors: status list linking to / reusing the `/apps` surface (MCP
  servers, tools per server, connect/disconnect where the API supports
  it); "OpenCode settings" entry only when `ADMIN_PROXY=on` (spec 07).

**States:** loading skeleton per section; empty state when OpenCode reports
no models/agents ("configure on the host" text + path); host-unreachable
error with retry (existing server-status pattern).

**Acceptance:** each route renders its section at 390 px and 1280 px with no
horizontal scroll; deep-linking to `/settings/models` while unauthenticated
lands back there after login; reduced-motion toggle off/on/auto changes the
computed transition durations in the E2E harness; every new string exists
in `en` and `de`.

## MV-02 — Composer add-menu panel and mobile attachments sheet

**Route/view:** overlay inside the composer (landing + chat). Evidence:
OBS-036 (panel), spec 04 (add menu, mobile sheet).

**Layout (desktop):** panel anchored above the composer, right-aligned to
it; width matches the composer column (max 768 px), max height 378 px,
radius 20, 1 px subtle border, 8 px padding, inner scroll area; rows 36 px
high, radius 16 (token `radius-md` per spec 08), padding 6×8, 14 px label + muted one-line description;
groups separated; panel scrolls independently and never moves the composer.
First row ("Add files") is the highlighted/default target.

**Layout (mobile <640 px):** bottom sheet, full width, own heading,
drag/close affordance; rows ≥44 px on coarse pointers; optional camera
entry via the file input's capture behaviour where the browser supports it.

**Rows:** first row always opens the file picker (picker, drag/drop and
paste keep working). Further rows only for shipped capabilities (web
search, image generation, deep research) and only when the active
agent/model supports them; a row is never a dead placeholder (spec 04).
Selecting a tool row inserts a hint/enables a mode — it never fakes a call.

**Behaviour:** closes on Escape, outside tap/click, and after an action.
Escape, an action, the sheet backdrop and the sheet close button return
focus to the plus button; an outside tap/click closes displaced-only
(focus stays where the user put it — it is not stolen back to the plus
button). Attachment chips stay above the field (existing behaviour).

**Acceptance:** panel opens at 390 px (sheet) and 1280 px (popover) with
identical row set; Escape and backdrop close with focus restored; a row for
an unconfigured capability is absent, not disabled-without-reason; file
picker still opens from the first row and from drag/drop/paste.

## MV-03 — Sidebar Pinned section

**View:** collapsible sidebar section above the chat list. Evidence:
OBS-011 (section anatomy), spec 02 (sidebar sections, session menu pin).

**Layout:** section label 14 px/18 px weight 500 muted at the sidebar's
16 px inset; rows 35 px high, radius 8, padding 6×10, 14 px/20 px labels;
single-line truncated titles; section collapsed state persists (local).
The section renders only when at least one session is pinned — an empty
"Pinned" heading is not shown. Pin/unpin lives in the session title menu
(MV-04); subagent children stay grouped under parents as today.

**Acceptance:** pinning from the title menu places the session in the
section on both viewports; unpinning removes it; collapse state survives
reload; ordering within the section is by last activity; no horizontal
overflow in the 340 px drawer at 390 px (max-width 85vw already applies).

## MV-04 — Session title-menu completeness (pin, archive)

**View:** session title menu in the chat header. Evidence: OBS-029 (menu
anatomy), OBS-030 (delete confirmation), spec 02 (v1 items).

**Layout:** menu 240 px wide, radius 16, padding 10; rows 36 px high
(radius 12, padding 6×10, 14 px). Items in v1: rename (existing inline
form), pin/unpin (MV-03), archive, export (existing), delete (existing).
Destructive items (delete; archive-with-confirmation) are visually set
apart at the end of the list — the reference mixes them in, we do not
(spec 02, OBS-029 note).

**Confirmation (archive and delete):** modal naming the session, stating
irreversibility in plain words, explicit initially-unchecked acknowledgement
where the action is destructive, Cancel + destructive confirm; focus moves
into the dialog and returns to the menu trigger (OBS-030, spec 09).

**Archive semantics:** archived sessions leave the sidebar list and remain
reachable via search with an "archived" marker; unarchive from search
results. `OPEN:` depends on OpenCode session-archive API support — if the
API cannot archive, MV-04 ships pin only and the archive item stays absent
(no fake states, spec 04 rule).

**Acceptance:** keyboard-only pass (open menu → pin → verify in sidebar →
archive → confirm → verify absence from list, presence in search) at
390 px; destructive item is distinguishable by text/icon, not colour alone.

## MV-05 — Landing suggestions

**View:** block below the landing composer. Evidence: OBS-019 (0–3 items,
variants), OBS-035 (mobile full-width rows), spec 02 (static/local only).

**Layout:** desktop — up to three 52 px chips (radius 16, 16 px, single
line, truncated) in the 768 px column. Mobile <640 px — full-width rows
(16 px insets, 52 px high), leading icon + 16 px muted label. Zero items
is a valid state and renders nothing (no empty box, no layout shift beyond
the block's own height).

**Content:** up to three most recent local session titles (top-level,
non-archived, empty titles skipped, duplicates removed), or nothing;
a static localised list is an allowed alternative source. Never derived
from account memory or stored personal data (OBS-019 consequence, spec 02).
Wave F9 ships the recent-local source only (see
`docs/implementation/44-landing-suggestions.md`); activating an item fills
the composer draft and never sends.

**Acceptance:** landing at 390 px shows rows or nothing, never overflowing
chips; tapping a suggestion fills the composer draft (does not send);
suggestion strings exist in `en` and `de`; fresh-profile state shows the
empty variant without error.

## MV-06 — Not-found view

**Route:** catch-all (`*`). Evidence: spec 02 empty/error-state rule; no
reference layout exists (product-owned view).

**Layout:** centred narrow column (max 768 px, 16 px insets on mobile):
single `h1`, one-line explanation, one primary action ("new chat" → `/`),
secondary link to search. No sidebar content change; the shell stays
mounted.

**Acceptance:** unknown deep link renders the view (not a redirect) at
390 px and desktop; the primary action lands on `/`; screen-reader page
title announces the not-found state.

Wave F10 ships this view (`docs/implementation/45-not-found.md`): the
catch-all sits inside the protected shell (shell mounted, no redirect),
the nested `/settings/*` catch-all keeps redirecting to the settings
overview, and an unauthenticated unknown deep link round-trips through
login back to the view at its original URL. The explanation echoes the
requested pathname only (React text, bounded length).

## MV-07 — Library route and images view

**Routes:** `/library` (alias surface), `/images`. Evidence: `/library`
is in the spec 02 route table; `/images` is an OpenChat-named own view
(reference route vocabulary OBS-060, FR-27); reference layouts `open`
(OBS-021/022) — anatomy below is OpenChat's own, built from the existing
artifacts data.

**Layout:** `/library` renders the unified list (artifacts/documents,
image gallery section, per-chat files reachable by navigation) in the
768 px content column; `/images` renders the image gallery as its own page
(thumbnails grid, tap → existing artifact viewer route). Both are one
column with 16 px insets below 640 px; thumbnails keep a stable aspect
ratio so late-loading images never shift the list.

**States:** loading skeleton (grid placeholders), empty state with one
primary action ("open a chat" → `/`), error with retry, offline notice
(shell cached, API errors structured — chat content is never cached).

**Acceptance:** `/library` and `/images` deep links work unauthenticated →
login → return; gallery renders at 390 px with no horizontal scroll;
viewer opens from a thumbnail and back restores scroll position.

**Blocked sub-part:** an image-*generation* view (`/image-gen` in the
reference vocabulary) is `OPEN` until an image provider is configured
(spec 01 open question). No placeholder page.

Wave F11 ships `/library` and `/images` (`docs/implementation/46-library-images.md`):
one artifacts read partitioned by the sniffed MIME kind (documents = HTML/PDF,
images = trusted signed images, files = the rest), the embedded gallery
component reused as the `/images` seat, `/artifacts` redirecting to `/library`
(the viewer route is unchanged), and per-page container scroll restoration
(session storage) so the viewer round trip lands back at the same position.
The `/images` empty state's primary action goes to `/library` (its parent
seat), whose own empty primary goes to `/`; an image-generation view remains
blocked above.

## MV-08 — Prompt-based schedule creation (addition to `/tasks`)

**View:** creation composer on `/tasks`. Evidence: OBS-042 (reference
anatomy), spec 06 (task record shape).

**Layout:** below the existing filter, a chat-style composer (multiline
field + send; add/dictate affordances follow the main composer rules) in
the 768 px column; task rows below it as 1 px-ruled list rows: icon, title
button, muted "schedule · next run" line, and pause/edit/more actions —
always visible on coarse pointers (never hover-only). A collapsible
"Recommended" block of static one-line suggestions, each with an add
action, rendered only when static content exists.

**Semantics:** the prompt is parsed server-side; the resulting schedule is
shown for confirmation before it is saved (no silent schedule creation from
prose). The existing structured form stays available (progressive
disclosure), it is not replaced blindly.

**Blocked sub-part:** `OPEN` until the OpenCode scheduling API confirms it
accepts natural-language schedule text; otherwise this MV ships only the
filter chip + row anatomy upgrade and the composer stays a form.

**Acceptance:** at 390 px the composer is reachable above the keyboard;
row actions are ≥44 px and named once per
task for screen readers; recommendations are static strings in `en`/`de`.

## MV-09 — Session side panel (files/artifact rail)

**View:** toggleable panel in the chat view. Evidence: spec 02 shell
(rail/sheet/routes per breakpoint); reference panel measurements `open`
(OBS-020) — spacing reuses existing tokens, no reference values are claimed.

**Layout:** desktop ≥1024 px — right-hand panel column beside the
768 px thread, own heading ("Files in this chat" reusing the existing
`ChatFiles` content), close button. Tablet 640–1023 px — full-height sheet
over the thread. Mobile <640 px — full-screen sheet (route-like) with back
affordance. Today the same content is an inline block between header and
transcript; MV-09 moves it behind the toggle so the transcript keeps its
height on small screens, keeping the inline block only as the ≥1024 px
default-open state if profiling shows it costs nothing.

**Behaviour:** focus moves into the panel on open, is contained while
open, and returns to the toggle on close (Escape/backdrop/close);
quoting the spec 09 overlay rules. Delete-file confirmation keeps the
existing pattern.

**Acceptance:** panel opens/closes by keyboard and touch at 390 px;
transcript scroll position is preserved; no horizontal overflow with the
panel open at 360 px.

Wave F12 ships this panel (`docs/implementation/47-session-side-panel.md`):
the existing `ChatFiles` content behind a header toggle that renders only
when the chat owns files (count badge from the same read), as a pushing
right rail at ≥1024 px, a modal full-height sheet at 640–1023 px and a
full-screen modal with back affordance below 640 px. Focus lands on the
panel heading on open; sheets trap Tab and restore to the toggle; the
non-modal rail closes only via toggle/close/Escape-from-inside; deleting
the last file closes the panel and lands focus on the chat heading. The
inline block is not kept as a default-open desktop state (no profiling
evidence for it).

## Non-requirements (explicitly do not build)

- **Projects** (`/projects*`): deferred until OpenCode exposes a project
  API (spec 02).
- **Temporary chat:** conditional on storage-layer enforcement (spec 02);
  hidden today by design.
- **Voice conversation / call screens, public share pages, GPT/catalogue
  store pages, Codex pairing/bubble, consumer verticals, account/billing/
  family settings, auth deep-link landings:** descoped in spec 01/07.
  Their absence is a decision (spec 01/07), not backlog.
- **`OPEN` layouts:** library page anatomy in the reference, project
  detail, image-generation page, Codex remote-thread view, right-rail
  pixel measurements. Each needs an observer probe (OBS-020…026) before
  it can become a requirement here.
