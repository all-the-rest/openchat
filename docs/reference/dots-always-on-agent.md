# Always-On Agent ("Dots") — Live Observation, 2026-12-15

Redacted, paraphrased observation of observable behaviour only. No chat or task
titles, no plugin or pet names/descriptions, no message content, no storage
figures, no markup, class names, assets or copied UI copy are recorded here.
Raw captures, if any, stay in `references/raw/` (gitignored); none were saved
for this pass. Screenshots were viewed inline only.

## OBS-051 — Entry point and the long-lived conversation

- The primary navigation lists, directly below the new-chat entry, one entry
  for the persistent always-on agent; it shows a small pet glyph and the
  agent's display name, and carries the selected background while active.
  Below it sit the space, plugins and "more" entries; the profile footer is at
  the bottom.
- Activating it opens a dedicated route for that one agent
  (a two-part opaque identifier in the path; the identifier itself is not
  recorded).
- Header: centred profile trigger (pet glyph + name). On the right, four
  icon buttons of equal size: start a call, open activity, open a
  customisation dialog, and a "more" menu. The conversation body and a
  composer (attach-plus, message box, dictate, send; send disabled while the
  box is empty) follow the existing chat anatomy.
- The "more" menu offers: open the agent's browser pane; pause; and an
  "advanced" submenu with restart and delete. These were seen, not activated,
  except the browser pane (OBS-058).

Affected spec: `02-information-architecture.md` (entry, route, header),
`06-agents-tasks.md` (pause/restart/delete semantics live in #73).

## OBS-052 — Profile popover

- The header profile trigger opens a compact popover: a pet tile with a small
  edit affordance overlay, the agent name as a button, a relative
  "last active" time, a call button, a chat-channel button (disabled in this
  account), and a row naming the agent's browser/computer.
- Activating the pet tile or the name opens the same customisation dialog as
  the header customise button (OBS-053); there is one customisation surface,
  reached from several triggers.

Affected spec: `02` (profile), `09-accessibility.md` (popover naming).

## OBS-053 — Pet / appearance customisation dialog (detail)

Question it answers: what exactly is the "pet" component, and what is the
minimum OpenChat equivalent?/parity surface?

- Dialog titled (paraphrased) "customise your agent", with a close button and
  a save button that appears in the header only after a selection changes; it
  stayed disabled during the observation because no change was committed.
- Layout: a large centred live preview at the top (rendered inside a framed,
  non-interactive preview region with no focusable control), the agent's
  nickname in a text box below it, then two sections.
- Section 1 (presets): a "create a character" action (disabled in this
  account) followed by a grid of preset pet tiles (5 columns, rounded tiles).
  Selecting a tile immediately updates the large preview and marks the tile;
  the nickname box is unaffected.
- Section 2 (own pets): a "create pet" action followed by a grid of the
  owner's own pet tiles; the currently active pet carries a distinct border.
- Closing without saving discards a changed selection: on re-open, the
  previously active own pet is selected again. Unsaved preview changes are
  therefore ephemeral — a behaviour worth pinning in our tests.
- "Create pet" does **not** open a form. It seeds the conversation composer
  with a pre-written creation prompt (paraphrased: describe a pet matching
  what is known about the owner). The seeded text was cleared unsent during
  observation; nothing was generated, sent or saved. For OpenChat parity the
  equivalent is a composer-seeded, owner-editable prompt — never an automatic
  send, and the seed text must be our own i18n string, not a copy.
- Pet rendering is an animated sprite-style character shown at small size in
  the sidebar/header and large in the preview. OpenChat must ship its own
  artwork; the observable contract is only: tile, preview, selected state,
  nickname.

Affected spec: `02` (entry/profile), `04-composer.md` (seeded prompt),
`08-design-tokens.md` (tile/preview geometry), `12-i18n.md` (all strings).

## OBS-054 — Pet management in settings

- Settings has a dedicated "Pets" page: an upload action, a "create with the
  assistant" action, and a radio group of pet options. Preset pets are plain
  radios; the owner's own pets additionally carry a per-pet actions button.
- The per-pet actions menu (own pets only) offers, paraphrased: edit in the
  assistant, edit manually, download the sprite sheet, share, delete.
- "Edit manually" opens a small dialog with two fields only — pet name and an
  optional description with a 500-character counter — plus cancel/save/close.
  No image editing happens there; the sprite is managed elsewhere. Nothing was
  saved during observation.
- The same page is therefore the management home for custom pets (upload,
  create, edit metadata, export sprite sheet, remove), while the dialog in
  OBS-053 is the *selection* surface. OpenChat needs both roles kept distinct.

Affected spec: `07-settings-auth.md` (pets page), `06` (create flow).

## OBS-055 — Activity drawer and task detail

- A right-hand drawer (roughly 300 px) headed "Activity" lists the agent's
  tasks, grouped under relative day headings (today, yesterday, weekday
  names). Each row: an icon tile, a one-line title, and a muted status line
  (state plus relative time). The list held several dozen entries in this
  account; counts are account data and are not recorded.
- A filter button opens a menu with state checkboxes (paraphrased: in
  progress; needs attention; completed) plus an option to hide scheduled
  items from the list.
- Opening a completed task shows, inside the same drawer: back-to-activity,
  replies, and task options (for a completed task the only option seen was
  delete; it was not activated); the title, its status, a short summary, and
  a "progress" section rendered as a timeline list.
- Header icon buttons are icon-only with accessible names; the drawer must
  keep exactly one accessible name per control in our version.

Affected spec: `06-agents-tasks.md` (activity drawer, states, timeline).

## OBS-056 — Plugins catalogue, custom MCP dialog, manage list, permissions

- A plugins page has: a heading, a search box whose results update while
  typing, an "add" menu, two tabs (plugins / skills), a manage link, an
  owner filter, and category rails of cards. Cards offer install, or a
  more-actions menu when already connected. A "personal" area lists the
  owner's own cloud plugins. (No catalogue names are recorded.)
- The add menu offers (paraphrased): create a plugin; upload a plugin
  archive; add a custom MCP server. The last opens a dialog containing:
  an icon picker, a name field, an optional description, a connection group
  with a two-way switch between a server URL and a tunnel, a URL text box, an
  authentication choice (defaulting to an OAuth-style option; the other
  options could not be read programmatically and are not guessed here), a
  disabled advanced-auth button, a learn-more link, a mandatory
  acknowledgement checkbox (paraphrased: "I have understood and want to
  continue"), a guide link, cancel, and a create-as-plugin submit that stays
  disabled until the form is valid. The dialog was cancelled; no server was
  created and no credential was entered.
- "Manage" leads to a settings page listing installed plugins (searchable),
  a default-permission control, and one row per plugin. The default
  permission menu is a stepped radio set (paraphrased): always ask; allow
  purely read-only tools without asking; allow low-risk tools automatically
  (the observed default). Sensitive tools may still ask under the last option.
- A plugin detail page shows: details link, uninstall, a permission control
  (same stepped set, justified in helper text), edit (twice — header and
  body), refresh-tools, and delete-app actions. The page had no switch-style
  per-tool toggles at the top level; tool inventory therefore lives behind
  refresh/edit, and the permission choice is per plugin, with a global
  default above it.
- Settings also contains a passwords page (a refresh action only, in this
  account) and a connections page (a set-up action) — pure administration
  surfaces with no dot-specific behaviour observed.

Affected spec: `07-settings-auth.md`, `02` (`/apps`), `06` (permissions).

## OBS-057 — Settings: personalisation, memory summary, storage, browser, cloud computer

- Personalisation page sections observed: a memory/reminder section with a
  master switch, links to custom instructions and to saved memories, a
  "manage" action, and a writing-style switch; a reference-photo section
  (add full-body and portrait photos, several style sliders/buttons); a
  custom-instructions section with one edit entry **per surface** (chat,
  coding surface, and the always-on agent); and miscellaneous switches.
- The always-on agent's custom-instructions editor is a full-page editor:
  back, cancel, save (disabled until the text changes), one large text area,
  and helper text stating (paraphrased) that these instructions build on the
  agent's default instructions and that the agent may itself update its
  instruction from chats. No separate "custom rules" editor was found in this
  account; see #73 refinement. Do not invent a rules surface the reference
  does not show here — if OpenChat needs one, the spec slice must say so as an
  explicit deviation, not as parity.
- The memory "manage" action opens a dialog titled (paraphrased) "summary of
  memories". It first shows a generating state, then a generated document:
  chapter headings (an overview plus topical chapters) and a "dig deeper"
  area with follow-up prompt buttons, ending in a correction/reply box. The
  content is account-personalised generated text; only the anatomy (generated
  summary document with chapters, follow-up prompts, correction input) is
  recorded. This is a *summary* surface, distinct from a browsable memory
  archive — OpenChat's #49 archive remains the owner-editable truth.
- A storage page manages uploaded files and images by category and size
  (figures are account data; not recorded). This is attachment storage, not
  agent memory; keep the two concepts separate in our UI copy.
- A browser page holds one switch: solve CAPTCHAs (paraphrased).
- A cloud-computer page holds: a clear-all action, a website-sharing dropdown,
  an email-verification-code dropdown, and per-website permission overrides
  with an add-website action. These are the cloud browser's grant surfaces;
  the in-chat browser pane (OBS-058) is the inspection surface.

Affected spec: `07` (personalisation, storage, browser, computer),
`06` (memory summary vs archive), `architecture/08-memory.md`.

## OBS-058 — Agent browser pane and control takeover

- Opening the browser (header more-menu) shows a split pane on the right with
  a header (agent's-browser label, open-full-view and close-panel buttons).
  Full view replaces the layout; loading states show the pet glyph with
  ellipsis text (paraphrased: "browser is starting", then "establishing
  connection") before a dark viewport appears.
- While the agent drives, a floating pill states (paraphrased) that the agent
  has control, with a "take over control" button. After takeover the viewport
  gains a coloured frame, the pill changes to an owner-has-control wording,
  and the button becomes "return control". Control was returned and the pane
  closed during observation; no site was visited deliberately and no page
  content is recorded beyond the fact that the remote browser is a real
  browser window with tab strip and address bar.
- The takeover state is exclusive and always visible — the parity contract for
  #75 is the pill + frame + exclusive toggle, not any particular remote
  desktop technology.

Affected spec: `06` (browser tools), `07` (browser/computer grants).

## OBS-059 — Scheduled page and composer attach menu

- The sidebar "more" menu contains, among other entries, a scheduling entry
  that opens a page headed (paraphrased) "Plan". It is a table: task,
  next execution, schedule kind. Schedule kinds seen (paraphrased): one-off,
  daily, weekly, custom interval, monitoring, event-based. A filter/sort
  button opens sub-menus: status as exclusive radios (all / active / paused /
  completed) and sorting (default / next execution / last updated / name).
  A search box and an add button sit above the table.
- The create dialog ("schedule a task") contains: an instructions text box, a
  repeat switch (on by default), a repeat-plan selector whose menu offers
  interval-style choices (paraphrased: every interval, daily, weekdays,
  weekly, monthly, custom), a time picker, an end-of-repetition control, and
  an "advanced" disclosure containing timezone, a "start a new chat per run"
  switch, model, and reasoning effort. Create stays disabled until
  instructions exist. The dialog was cancelled; nothing was scheduled.
- A task's detail is a side panel; its actions menu offers (paraphrased):
  run now, share, pause, delete (in a separated group). Run/share/pause/delete
  were seen, not activated.
- The dot conversation's composer "+" (attach) menu offers two groups: add
  photos/files, and the account's installed plugins, each attachable to the
  next message. This is the per-message plugin invocation surface (cf. #71).

Affected spec: `06` (scheduled table, create form, detail actions),
`04-composer.md` (attach menu), `02` (more-menu entries).

## Layout summary (desktop widths observed, 2026-12-15)

Measurements are from the observed desktop viewport only; no mobile layout
was recorded in this pass, so narrow-width behaviour below is a spec-slice
decision, not evidence.

- **App shell:** fixed left sidebar; the agent entry is the second row (directly under new chat), rendered as a full-width pill row (glyph left, name, status dot pattern) and is the only row carrying the persistent selected background while active. Main column holds the conversation at the usual chat content width, composer pinned at the bottom.
- **Agent conversation header:** a thin top bar across the main column. Centre: the profile trigger (small pet glyph + name, text-truncated). Right cluster: four equal icon buttons (≈36 × 36 px observed) in a row — call, activity, customise, more — with consistent gaps; no text labels.
- **Profile popover:** anchored under the centred header trigger, card-sized, stacking vertically: pet tile (with a small pencil edit badge overlaid on the tile), name button and relative last-active line, a row of channel/call buttons, then a browser/computer row. One primary action per row; disabled actions render dimmed rather than hidden.
- **Pet customisation dialog:** centred modal over a dimmed scrim. Top row: title left, save right (save appears only after a selection change). Body is a single centred column: a large preview area (pet rendered large, centred, non-interactive) above a centred nickname text box; below, section heading + a 5-column grid of rounded-square pet tiles with consistent gaps; each selected tile is marked (border/ring) without layout shift. The grid scrolls inside the modal on overflow; the header stays put.
- **Pet settings page:** settings layout — a left settings navigation list and a wide main pane. Main pane: page actions on top (upload, create), then a single-column radio list of pet options; own-pet rows carry a trailing actions button at the row's right edge. Manual-edit dialog is a small centred modal with two stacked labelled fields and a right-aligned cancel/save footer.
- **Activity drawer:** right-edge overlay panel ≈300 px wide, full height, with its own header (title left, filter button right). Body scrolls as one grouped list: muted day-group headings, then rows of fixed height rhythm (icon tile left, one-line title, muted status line under it, single-line truncation). Opening a task replaces the list inside the same drawer (back affordance top-left), keeping the panel width and position — no page navigation.
- **Plugins page:** main column with heading row (title, search box growing to available width, add button), tab row below, then horizontally scrolling category rails of fixed-width cards (artwork area, name, one-line description, install/more-actions button). Manage page: heading row with a browse-catalogue button and installed-search box, a default-permission row, then full-width list rows (icon, name, description). Plugin detail stacks its actions (permission, edit, refresh-tools, destructive actions separated at the bottom).
- **Custom MCP dialog:** centred modal, single-column form: icon picker and name/description stacked, a segmented two-option switch (server URL / tunnel) above the URL field, authentication selector full-width, helper links inline, acknowledgement checkbox directly above a right-aligned footer (cancel, then create). Advanced-auth control sits under the selector and is disabled until authentication is chosen accordingly.
- **Scheduled page:** full-width main pane (wider than the chat column). Toolbar row: filter/sort button, search box, add button. Table with three columns (task — dominant width, next execution, schedule kind); rows are full-width button areas opening a side detail panel over the right of the table. Create dialog: centred modal, single column (instructions box first and largest, then repeat switch + plan selector inline, time and end controls, advanced disclosure expanding in place to reveal timezone/model/reasoning rows); footer right-aligned (cancel, create disabled until valid).
- **Personalisation / memory summary:** settings two-pane layout as above. Custom-instructions editor replaces the main pane (back top-left, cancel/save top-right, one large text area filling the pane width). Memory-summary dialog: centred modal with its own scroll region; chapter headings hierarchy (document title, chapter headings, follow-up prompt buttons as a wrapped row near the end, correction box pinned after the content). Storage page: category rows with size/count at the right. Cloud-computer page: stacked disclosure rows (clear-all, two dropdown rows, per-site override list with add action).
- **Agent browser pane:** right-hand split pane beside the conversation (conversation column shrinks, pane takes the right share) with a slim pane header (label left, full-view and close icon buttons right). Full view replaces the main area entirely. The remote viewport is letterboxed dark; loading state centres the pet glyph with ellipsis text. The control pill floats centred at the bottom edge of the viewport, overlapping it, and the taken-over state adds a coloured frame around the viewport edge — both must remain visible without scrolling.
- **Composer attach menu:** popover anchored above the composer "+" button, opening upward: an attach section (photos/files) and a plugins section listing installed plugins as selectable rows; selecting one attaches it to the next message rather than sending immediately.

Narrow viewports (spec-slice decisions, not observed): sidebar becomes the existing overlay drawer with the agent entry pinned under new chat; the activity drawer and browser pane go full-width; the pet grid drops columns before shrinking tiles; the scheduled table stacks (task + next execution first, kind as muted sub-line); modals become full-width sheets. These follow the existing spec 02/08 responsive rules and must be pinned by Playwright at 390 px in the builder slices.

## Cross-cutting notes for the spec slice (#68)

- Two customisation homes exist side by side and must not be merged: the
  in-conversation customise dialog (selection: pet + nickname, OBS-053) and
  the settings pets page (management: upload/create/edit/export, OBS-054).
- Custom instructions are per-surface (OBS-057); OpenChat's equivalent seat
  is the agent-specific instruction proposed in #73 — the reference shows no
  separate rules editor in this account, so #73's "custom rules" must be
  re-justified or dropped by the spec slice.
- Permissions are stepped and plugin-scoped with a global default (OBS-056);
  per-tool toggles were not observed at the top level.
- Memory has three distinct faces: the generated summary document (OBS-057),
  the browsable archive (our #49, unchanged), and attachment storage
  (OBS-057) — UI copy must keep all three apart.
- Every mutating control encountered was left untouched: dialogs cancelled,
  pet creation prompt cleared unsent, browser control returned, nothing
  scheduled, installed, connected or deleted.
