# 02 — Information Architecture

**Status:** structure confirmed by the desktop and mobile passes
(OBS-010 … OBS-037); routes that depend on unobserved surfaces stay marked
`open` in the surface inventory.

## Routes

| Route | Purpose |
| --- | --- |
| `/` | New chat / landing |
| `/c/:sessionId` | Chat thread |
| `/c/:sessionId/:messageId` | Deep link to a message |
| `/agent/:agentId` | Companion (persistent always-on agent) long-lived conversation (proposed parity, #68/#69). `:agentId` is an opaque identifier, never a display name. Rendered only when the backend reports the persistent-agent surface as available; an `unsupported` answer hides the entry and refuses a fake conversation (same gating precedent as `/apps`, no dead route) |
| `/code` | Code surface: the original OpenCode web UI (proposed) |
| `/search` | Global chat search |
| `/search?scope=all` | Multi-source search: chats, workspace, web, apps (proposed) |
| `/apps` | Connected apps, MCP servers, tools and skills (proposed) |
| `/projects` | Project list |
| `/projects/:projectId` | Project detail: instructions, files, chats |
| `/tasks` | Scheduled and background tasks |
| `/library` | Generated images, files and artifacts (unified list; MV-07) |
| `/images` | Image gallery as its own page (MV-07) |
| `/artifacts` | Legacy alias: redirects (replace) to `/library` (MV-07); the viewer stays at `/artifacts/:id` |
| `/settings` | Settings root |
| `/settings/models` | Model and provider view |
| `/settings/agents` | Agents and permissions |
| `/settings/connectors` | MCP servers and apps |
| `/settings/personalisation` | Per-surface custom instructions, memory summary entry, storage, browser and computer grants (proposed parity, #68; each control gated by its host capability) |
| `/settings/pets` | Companion pet management home: upload, create, own-pet metadata/export/share/delete (proposed parity, #68; distinct from the in-conversation selection dialog) |
| `/settings/appearance` | Theme, language, accessibility |
| `/settings/data` | Export, delete, retention |
| `/share` | Web Share Target action (#86): composes the GET `title`/`text`/`url` params into a landing draft and redirects (replace) to `/`; never auto-sends, never navigates to a shared URL. Inside the protected shell, so an unauthenticated share returns through login with the query intact |
| `/login` | Login form |
| `*` (any unmatched in-shell path) | Not-found view at the requested URL (MV-06); never a silent redirect to `/`. Unknown `/settings/*` sub-paths are the exception: they redirect to the settings overview |

Artifacts are not an app route. The app shows metadata and embeds a signed URL
on the separate artifact origin (`/a/<id>?exp=…&sig=…`); it never serves artifact
HTML from the app origin. The library route lists artifacts and generated media.
The app's own viewer route remains `/artifacts/:id`; a bare `/artifacts` visit
redirects to `/library` (MV-07, #83), and `/images` is the gallery seat of the
same list.

Projects are **deferred** from v1: OpenCode 2.3 exposes no project-creation API
and v1 runs in a single `WORKSPACE_DIR`. The task board, scheduled tasks,
artifacts, media and the library are in v1 (M4/M5). The routes above are the
target, not all of them the first slice.

## Shell

### Desktop (≥ 1024 px)

```
┌──────────────┬──────────────────────────────────────────────┬─────────────┐
│ Sidebar      │ Header: title · model · agent · share         │ Right rail  │
│              ├──────────────────────────────────────────────┤ (optional)  │
│ + New chat   │ Thread                                       │ Artifact    │
│ Search       │                                              │ Canvas      │
│ Library      │                                              │ Files       │
│ Projects     │                                              │             │
│ Tasks        │                                              │             │
│ History      ├──────────────────────────────────────────────┤             │
│              │ Composer                                     │             │
│ Profile      │                                              │             │
└──────────────┴──────────────────────────────────────────────┴─────────────┘
```

### Tablet (640–1023 px)

- Sidebar collapses to an overlay drawer.
- Right rail becomes a full-height sheet over the thread.
- Composer stays pinned to the bottom.

### Mobile (< 640 px)

- One column. Header shows back, title and overflow.
- Sidebar and right rail are separate routes or full-screen sheets.
- Composer uses a compact toolbar; attachments open a sheet.

## Sidebar sections

Observed order (OBS-011):

1. Brand row with account menu, search and sidebar collapse.
2. New chat.
3. Plan (tasks and scheduled work).
4. Library.
5. Plugins.
6. Discover.
7. Pinned chats.
8. Projects, expandable to their chats.
9. Recent chats, single line, truncated.
10. Profile footer with display name and plan/status line.

Rules:

- Sections are collapsible and remember their state.
- Only one row carries a persistent selected background at a time.
- Projects expand inline; their chats are indented under the project.
- Recent chats show a trailing status indicator while a run is active.
- The sidebar scrolls independently of the thread.
- **Companion entry (proposed parity, OBS-051):** directly below New chat and
  above the existing sections sits one persistent-agent row with a small pet
  glyph, the agent's display name and, when the backend supplies it, the
  active/paused/waiting status indicator. It carries the persistent selected
  background while its conversation is open (and is the only row that may do
  so). It appears only when the backend reports the persistent-agent surface
  as available; otherwise it is absent, never a dead row. `OPEN:` exact merge
  of the observed reference nav item sets; our order keeps the shipped
  sidebar entries and pins this row directly under New chat.

## Companion (always-on agent) surface (proposed parity, OBS-051 … OBS-059)

**Terminology:** **Companion** is our provisional product term for the
persistent, always-on agent surface. It is distinct from the per-session agent
picker (spec 06 "Agents"): the Companion owns one long-lived conversation
across visits; a session agent is selected per chat. No reference brand,
label, asset, prompt or copy is used. The owner-facing display name is the
agent's own name, stored and renamed by the backend; the sidebar, header and
Activity/profile references all read that one name.

**Spec-pinned copy (own strings, i18n `en`/`de`):** `Companion` /
`Begleiter` is the surface name used when the host supplies no display name
and in settings/entry labels; the backend-supplied name wins in the sidebar,
header and profile. New keys follow the flat `en` message-key union (spec 12)
and live in the Companion catalogue module; no JSX literal repeats them. The
implementing slice ships at least:

| Key | `en` | `de` |
| --- | --- | --- |
| `companion.name` | Companion | Begleiter |
| `companion.entry.label` | Open Companion | Begleiter öffnen |
| `companion.customise.title` | Customise companion | Begleiter anpassen |
| `companion.pets.title` | Companion pets | Begleiter-Haustiere |
| `companion.pets.create` | New pet | Neues Haustier |
| `companion.pets.createPrompt` | Create a new pet for my Companion based on my preferences and routines. | Erstelle ein neues Haustier für meinen Begleiter, basierend auf meinen Vorlieben und Gewohnheiten. |
| `companion.pets.editTitle` | Edit pet | Haustier bearbeiten |
| `companion.delete.title` | Delete companion? | Begleiter löschen? |
| `companion.delete.body` | This deletes the Companion conversation, its own notes and its schedules. External changes already made are not undone. | Dadurch werden das Gespräch mit dem Begleiter, seine eigenen Notizen und seine Zeitpläne gelöscht. Bereits vorgenommene externe Änderungen werden nicht rückgängig gemacht. |

Call, activity, customise, more, back, cancel, save and close controls reuse
the shipped action catalogue strings (their existing accessible-name keys) in
both locales; the pet's own display name comes from the host, never i18n.

This whole section is **proposed parity** and gated by the `ChatBackend` port
(#64): where a host cannot answer a capability, the surface answers `unsupported`
(or an honest `501` from the adapter) and hides or disables the control with a
visible reason. It never fabricates state, a conversation, a task or an
action result.

### Entry and conversation route (OBS-051)

- The sidebar row opens `/agent/:agentId`, a dedicated route for the one
  persistent agent. The identifier is opaque and not derived from the display
  name; the conversation is the same long-lived thread on every visit (reload
  and direct navigation restore it). v1 has one primary Companion; the entry
  must not promise a team of agents (#69).
- The header of this route replaces the generic session header:
  - centred profile trigger: small pet glyph + display name, text-truncated;
  - trailing cluster of four equal icon-only buttons (≈36 × 36 px desktop
    observed, keeping the spec 09 coarse-pointer 44 px target): call, activity,
    customise, more — each with exactly one accessible name;
  - actions that have no backend in v1 (call, channel contact) render
    **dimmed and disabled with an explanation**, not hidden; the header cluster
    keeps consistent gaps and no text labels.
- The conversation body uses the existing chat anatomy and the standard
  composer (attach-plus, message box, dictate, send; send disabled while the
  box is empty). Seeded drafts follow the composer draft rules; a seed is never
  auto-sent.

### Profile popover (OBS-052)

Anchored under the centred header profile trigger; card-sized, stacked
vertically:

1. pet tile with a small edit affordance overlaid on the tile;
2. agent name as a button (opens the same customisation dialog as the header
   customise button and the pet tile — one customisation surface, several
   triggers);
3. relative last-active line (from backend time when reported; omitted rather
   than guessed otherwise);
4. a row with call and channel buttons (channel contact is disabled in v1);
5. a row naming the agent's browser/computer, linking/opening the browser pane
   only when the browser capability is available.

One primary action per row. Disabled actions are dimmed, not hidden; the
popover takes a single accessible name per control and restores focus to its
trigger on close (see also spec 09).

### More menu (OBS-051)

The header "more" icon menu offers: open the agent's browser pane; pause; and
an advanced submenu with restart and delete. Pause/restart/delete semantics,
confirmations and backend gating live in spec 06 and #73; delete requires a
confirmation step and remains visually marked destructive. The browser entry
is gated by the browser capability (spec 06).

### Pet customisation dialog — selection seat (OBS-053)

A centred modal over a dimmed scrim, opened from the header customise button,
the profile pet tile and the profile name button. Header keeps a title (our
i18n string) and a close button; a Save button appears in the header **only
after a selection changes** and stays disabled until the change is valid.

Body is one centred column, scrolling internally while the header stays put:

- large centered live preview of the pet, rendered inside a framed,
  **non-interactive preview region with no focusable control**;
- nickname text box below the preview, labelled and unaffected by tile
  selection;
- **preset pets** section: an action row plus a grid of preset pet tiles
  (5 columns on desktop, rounded tiles, consistent gaps);
- **own pets** section: a create-new-pet action plus a grid of the owner's own
  pet tiles; the currently active pet carries a distinct border/ring.

Selecting a tile updates the preview immediately and marks the tile with a
selected state (ring/border) **without layout shift**. Closing/cancelling
without saving discards an unsaved selection: re-opening restores the
previously saved active pet and nickname. The preset artwork is our own;
the observable contract is only tile, preview, selected state, nickname and
discard behaviour.

The create-new-pet action does **not** open a form: it closes the dialog and
seeds the conversation composer with a pre-written, owner-editable creation
prompt (our own i18n string, `en`/`de`); it never sends automatically and
nothing is generated or saved until the owner sends. The observed disabled
preset-character creation action is treated as unavailable unless the host
provides a generation capability (`OPEN:` no host API observed).

### Settings pets page — management home (OBS-054)

`/settings/pets` is the distinct **management** surface for pets, separate
from the selection dialog above; the two must not merge. Page actions on top:
upload a pet and create with the assistant. Below, a single-column radio list
of pet options: preset pets are plain radios; the owner's own pets are radios
that additionally carry a trailing actions button at the row's right edge.
Per-own-pet actions: edit in assistant, edit manually, download sprite sheet,
share, delete. Manual edit opens a small centred dialog with two labelled
fields only — pet name and an optional description with a 500-character
counter — plus cancel/save/close; no image editing occurs there. Full anatomy
and the upload/create affordances are in spec 07.

### Responsive and narrow behaviour (spec decisions, not observed)

The observed pass was desktop-only. These are pinned decisions, tested at
390 px in builder slices:

- Sidebar becomes the existing overlay drawer; the Companion row stays pinned
  directly under New chat. No fake mobile tab-bar redesign (#69).
- The activity drawer and browser pane become full-width on narrow viewports
  (spec 06).
- The pet grid drops columns before shrinking tiles (5 → fewer columns, tiles
  keep their minimum touch size); the modal becomes a full-width sheet as
  needed, with the header fixed and body scrolling.
- The scheduled table stacks at 390 px: task + next execution first, schedule
  kind as a muted sub-line (spec 06).
- Other modals become full-width sheets when they cannot fit.

### Parity decisions (OBS-051 … OBS-059)

| Observed surface | Decision | OpenChat seat / component | `ChatBackend` seat (`packages/opencode/src/index.ts`, `export interface ChatBackend`) or named backend gap |
| --- | --- | --- | --- |
| OBS-051 persistent entry, route, header, more menu | Adopt + adapt | Sidebar entry directly under New chat; `/agent/:agentId`; Companion conversation header; more menu. Own term **Companion**, own glyph assets and i18n strings | Existing session primitives only: `listSessions`, `renameSession`, `prompt`, `listInbox`, `cancelQueued`, `interrupt`, `pauseSession`, `resumeSession`, `deleteSession`, `listMessages`, `subscribe`. **Named gaps:** persistent-agent capability/identity descriptor, agent-scoped pause/restart and paused/running status. No seat in v1 ⇒ entry hidden, `/agent/:agentId` answers honest `unsupported`/501, never a fake conversation |
| OBS-052 profile popover | Adopt | Header profile popover with pet tile/edit badge, name button, relative last-active, call/channel row, browser/computer row; tile and name open the single customisation dialog | `listAgents()` can supply an agent's base name/description where the host maps it; **named gaps:** persistent-Companion display-name update, last-active timestamp, browser/computer association and pet metadata. Absent data is omitted; call/channel disabled in v1 |
| OBS-053 pet selection dialog | Adopt, original assets | Centred modal: non-interactive preview, nickname, preset + own-pet grids (5 columns desktop, no-shift selected marking), change-triggered Save, discard-on-close; the create-new-pet action seeds our own editable composer prompt | **Named gaps:** pet inventory/active selection/nickname persistence and preview artwork. The create action only writes local composer draft text (no port write); an eventual send uses existing `prompt()`. `OPEN:` no host generation API for the observed disabled preset-character creation action |
| OBS-054 settings pets management page | Adopt, original assets | `/settings/pets` distinct management home: upload, create, radio list, own-pet actions menu, manual-edit dialog (name + optional ≤500-char description), sprite-sheet download/share/delete | **Named gaps:** pet asset upload/storage, metadata update, sprite export, share, delete and create-with-assistant gating. No `ChatBackend` method exists, so unsupported actions are absent or disabled with a reason, never dead or faked |
| OBS-055 activity drawer + task detail | Adopt (spec 06) | ~300 px right drawer opened from the Companion header; day-grouped rows; state-checkbox filter + hide-scheduled; task detail replaces the list in place | `listJobs()` (`BackgroundJob`), `listPermissions()` (approval cross-reference), `listSchedules()` (hide scheduled), `interrupt()` (stop a running subagent task). **Named gaps:** task replies, summary and timeline progress, completed-task delete and task result/error detail beyond the job fields. Unsupported fields show available data only or an unavailable state, no invented timeline |
| OBS-056 plugins, custom MCP, stepped permissions | Adopt + adapt (spec 07/06) | `/apps` catalogue + manage + plugin detail; add menu (create plugin / upload archive / custom MCP); stepped per-plugin permission with global default; no top-level per-tool toggles | Existing port seats: `listApps`, `connectApp`, `disconnectApp`, `createMcpServer`, `testMcpServer`, `reconnectMcpServer`, `deleteMcpServer`, `listMcpTools`, `listMcpServerEvents`, `refreshMcpTools`, `approveMcpTools`, `setMcpToolPolicy`, `runMcpTool`, `listPermissions`, `replyPermission`. **Named gaps:** plugin registry/catalogue/install/upload and owner personal plugins, catalogue search/tabs/category rails, plugin edit/uninstall/delete-app, stepped per-plugin permission + global default, tunnel/advanced auth where host lacks them. Honest `unsupported` instead of fake setup; `OPEN:` auth choices beyond the observed OAuth-style default |
| OBS-057 personalisation, memory summary, storage, browser, computer | Adopt + adapt (spec 07/06) | Per-surface custom-instruction editors (chat, coding, Companion); memory summary modal vs `/memory` archive vs attachment storage; memory/reminder master switch and links to custom instructions/saved memories; browser CAPTCHA switch; cloud-computer grant rows | `getAgentInstructions`/`putAgentInstructions` cover a host-mapped agent instruction editor; `/memory` archive uses the existing BFF memory routes, not this port. **Named gaps:** per-surface persistent instruction store for chat and coding, generated memory-summary document, memory/reminder master-switch state, attachment-storage category/size listing, browser CAPTCHA setting, cloud-computer clear-all/share/verification/per-site grant state. Unsupported rows show the reason; no dead toggle. `OPEN:` no separate custom-rules editor observed — #73 re-justifies or drops it |
| OBS-057 reference-photo, writing-style and miscellaneous switches | Non-goal / deferred | Not rendered in v1; no photo/style editing or account-style switches | No host/port capability exists for them; leaving them absent is the honest state. Passwords/connections administration observed in OBS-056 is likewise not adopted unless a separate host integration needs it |
| OBS-058 browser pane + control takeover | Adopt contract, not technology (#75) | Right split browser pane → full view; pet+ellipsis loading states (our i18n); floating always-visible control pill (agent-has-control → take over; owner-has-control + coloured frame → return control) | **Named gap:** browser session lifecycle/viewport, control ownership and takeover/return, login/CAPTCHA handoff. `listMcpTools`/`runMcpTool` only invoke tools; they are not a remote browser. Unavailable capability gives an honest unavailable/`unsupported` pane, not a mocked remote desktop |
| OBS-059 scheduled table + create form + attach menu | Adopt + adapt (spec 06; attach menu in spec 04) | `/tasks` scheduled section/table with task / next execution / kind, status radios, sorts, search/add, create dialog with repeat plan and advanced disclosure, task detail actions; composer attach menu lists files and attachable plugin entries | Existing: `listSchedules`, `createSchedule`, `pauseSchedule`, `resumeSchedule`, `deleteSchedule`, `listAutomationRuns`, `listMcpServerEvents`, `listJobs`. **Named gaps:** "monitoring" trigger kind mapping (`OPEN:`), schedule edit, notification rules, new-chat-per-run destination, per-schedule model/reasoning, run-now/share action endpoints, and a prompt-attachment field/part (`PromptInput` currently has only text/delivery/model/variant/agent). Keep shipped once/every/cron/event + UTC/±offset contract; unsupported fields/actions are absent or disabled with a reason, never faked |
| Channels (Slack/email/SMS/widgets) and voice calls | Non-goal / deferred | Channel contact button disabled in v1; call button dimmed with reason; no channel setup UI | No channel or call backend in the single-user self-hosted scope; do not fake connectivity. Reference-photo, writing-style and miscellaneous settings mapped separately above |

## Header

- Surface switch at the leading edge: **Chat** and **Code** (proposed
  2026-11-17). It is not the reference Chat/Work switch; it chooses between our
  transcript and the original OpenCode web UI. The choice persists per owner;
  `Cmd/Ctrl+Shift+O` toggles it. On mobile it collapses into the overflow menu.
- In the Code surface the app chrome shrinks to a slim bar with the switch and
  a reload action, so the embedded UI gets the space.
- Sidebar toggle (desktop) or back (mobile).
- Session title as a menu trigger. Observed actions (OBS-029): rename, pin,
  plugins submenu, lock chat, show files in chat, archive, delete, move to
  project. Our v1 ships rename, pin, archive, delete, export; the rest appear
  only when the corresponding feature exists.
- A destructive action sits in the same menu but requires a confirmation step
  and is visually marked; the reference does not separate it.
- Share action, disabled while a turn is streaming (OBS-015).
- One trailing icon for the session-level panel (currently account/workspace
  actions in the reference).
- Chat-files toggle (MV-09): an icon+label button with the loaded file
  count, rendered only when the chat owns files; it opens the session
  side panel (right rail ≥1024 px, sheet below — see Shell).
- **No Chat/Work switch.** The reference has a mode switch (OBS-013); the Work
  surface is out of scope, so that switch is not rendered at all. The Chat/Code
  switch above selects between our surface and OpenCode's, not a reference mode.

## Code surface (proposed)

- `/code` embeds the original OpenCode web UI for the same OpenCode server.
- The embedded surface owns its own navigation; the app does not reimplement
  OpenCode's screens.
- The switch is the only app chrome that stays visible; a slim bar carries
  reload, open-in-new-tab and back-to-Chat.
- The embedded UI is authenticated by the app. OpenCode is never reachable
  unauthenticated.
- If embedding fails (CSP, third-party cookies, unsupported browser), show the
  reason and a button that opens the Code host in a new tab.
- Deep links: `/code` accepts a path suffix and passes it to the embedded UI so
  the owner can bookmark a session or settings page.

## Search surfaces (proposed)

- `/search` today means chat history. With `scope=all` it groups results by
  source: chats, workspace files, web, connected apps.
- Each group has a label, a count and a toggle; disabled sources are not
  queried.
- Web results show provider and citation; workspace results show path; app
  results show server/tool and status.
- `/apps` lists MCP servers, tools and skills with status and connect actions.
  The Google connect card (#87) sits above the server list: five states
  (disconnected, connecting, connected with account + scope labels,
  needs_auth with reconnect, disconnected after revoke), rendered only when
  the backend supports Google connect — no dead card on unsupported hosts.
  The operator-owned `gmail-mcp`/`calendar-mcp` sidecars appear as
  host-owned rows (owner note, no remove/edit) when the host inventory
  reports them. Operator runbook: `docs/implementation/09-google.md`.
- Search never sends secrets or private data to a provider unless that source
  is enabled and the query is explicit.

## Landing surface

Ordered top to bottom (OBS-012):

1. Temporary-chat button in the shell (no mode switch; see the header rules).
2. Centered H1, one line. The reference rotates the copy (OBS-019), so the
   heading is a variant set, not a constant.
3. Composer.
4. Zero to three suggestion chips or full-width suggestion rows on mobile;
   absent in a fresh state (OBS-019, OBS-035).

The reference personalizes the suggestion chip from account memory (OBS-019).
Our product shows up to three recent local chat titles (top-level,
non-archived, most-recently-updated first), or nothing; it never derives
suggestions from stored personal data unless the owner enables it. No such
enable flag exists today, so account-derived personalisation is not used.
A static suggestion catalogue is permitted by this rule but not shipped:
it would show items in the fresh state this list marks absent.

Temporary chat: a session that is not written to history. In scope only if the
storage layer can enforce it; otherwise hide the control instead of faking it.

## Composer

- Multiline text field with auto-grow.
- Attachment button, tool menu, model selector, send/stop.
- Attachment chips above the field.
- Hints for supported tools and permissions.
- Draft persistence per session.

## Command palette

Global shortcut (`Ctrl/Cmd+K`):

- new chat
- search chats
- switch model
- switch agent
- open settings
- toggle theme
- open OpenCode settings

## Empty and error states

Every route defines:

- loading skeleton,
- empty state with one primary action,
- error state with retry and a link to diagnostics,
- offline state with cached content where possible.

An unmatched path is its own state, not a redirect: inside the shell it
renders the not-found view at the requested URL (MV-06 — single `h1`,
one-line explanation, primary action to `/`, secondary link to search,
page title announces the state). Unauthenticated visits still pass the
login gate first and return to the requested path after login. The one
exception is `/settings/*`: unknown settings sub-paths redirect to the
settings overview.

## Deep links

- Session and message links are stable.
- Installed-PWA entry points (#86): the manifest `share_target` (GET,
  `/share`) and the home-screen `shortcuts` ("New chat" → `/`, "Search" →
  `/search`) are the system-integration equivalents of the native share /
  app-shortcut entries. Shortcut labels come from the single-language
  (`en`) manifest and do not localize with the in-app language. Shared
  text lands only as an editable composer draft — see
  `docs/implementation/49-share-target.md` for the composition rule, the
  length bounds and the deferred POST/files leg.
- Artifact links point to the sandbox origin, never to the app origin.
- OpenCode settings link is configurable and must not leak the internal URL.
