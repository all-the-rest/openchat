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
