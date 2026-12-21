# 01 — Observation Log

**Status:** 2026-11-17. Authenticated passes on desktop (1281 × 1143 CSS px,
DPR 1, `lang="de-DE"`, light theme), mobile (390 × 844), breakpoints, composer
add menu and settings. Chat titles, message contents and account details are
redacted; synthetic probe prompts only.

## Format

```
OBS-NNN | E0–E5 | date | surface | observation | reproduction
```

IDs are stable once issued and are never reused. Gaps (OBS-005 … OBS-009) are
a withdrawn session note and a reserved block that was never issued.

## Public metadata (no login)

### OBS-001 — Public app shell is reachable

`OBS-001 | E4 | 2026-11-17 | App shell | https://chatgpt.com returns HTTP 200, Content-Type text/html, title "ChatGPT", Express backend behind Cloudflare, SSR shell with a nonce-based CSP. | curl -s --create-dirs -D references/raw/chatgpt.headers -o references/raw/chatgpt.html https://chatgpt.com; grep -i '<title' references/raw/chatgpt.html`

No statement about the authenticated UI. It only proves that the surface is
server-rendered and delivered as an app shell.

### OBS-002 — CSP `frame-src` shows rendering targets

`OBS-002 | E4 | 2026-11-17 | App shell | The CSP allows frames from *.chatgpt.site, *.embed.chatgpt.site, *.web-sandbox.oaiusercontent.com, file-frame.oaistatic.com, codepen.io, youtube.com, player.vimeo.com, google.com/maps, maps/embed, embed.apple-mapkit.com, docs.google.com, drive.google.com, onedrive.live.com, *.sharepoint.com. | curl -sI https://chatgpt.com`

Hypothesis (E0): these origins cover generative apps/widgets, the artifact
sandbox, file previews, code/embed previews, maps and third-party
integrations. The mapping must be verified before it becomes a requirement.

### OBS-003 — CSP `connect-src` shows realtime and media paths

`OBS-003 | E4 | 2026-11-17 | App shell | The CSP allows wss://*.chatgpt.com, wss://realtime.chatgpt.com, wss://multiplayer-u0.api.openai.com, wss://pages-realtime.gateway.unified-*.api.openai.com, images.openai.com, cdn.openai.com, checkpoints-*.files.openai.com, *.oaiusercontent.com, api.mapbox.com, events.mapbox.com. | curl -sI https://chatgpt.com`

Hypothesis (E0): realtime streaming, voice mode, collaborative editing
("Pages"/canvas), image delivery, code-interpreter files and maps. Do not use as
a requirement until the UI shows it.

### OBS-004 — Static resources and fonts

`OBS-004 | E4 | 2026-11-17 | App shell | The CSP loads styles/fonts from *.oaistatic.com, cdn.openai.com and fonts.gstatic.com; the HTML body references a Lottie sample and an "openai-sans" font resource. | curl -sI https://chatgpt.com \| grep -i content-security-policy; curl -s https://chatgpt.com \| grep -o 'oaistatic\|lottie\|openai-sans'`

This suggests animations (Lottie) and custom typography. Do not copy assets.

Note: the browse extension was not connected at the start; authenticated
surfaces were observed after reconnecting the same day. This is a session note,
not an observation, and carries no ID.

## Authenticated observation — desktop

Viewport 1281 × 1143, DPR 1, browser language `de-DE`, light theme. The UI was
in German; labels below are translated, not copied verbatim at length.

### OBS-010 — App shell: three regions, 52 px header

`OBS-010 | E2/E3 | 2026-11-17 | App shell | The shell has a fixed left sidebar (340 px), a top header (52 px) spanning the content column, and a single scrollable main column (941 px at this viewport). | snapshot + getBoundingClientRect`

Details:

- `aside` 340 × 1143 at x 0; `main` 941 × 1143 at x 340; both share the page
  background `rgb(252, 252, 252)`.
- Header is 52 px high, drawn over the content column, with the mode switch
  centered and one icon at the far right.
- The sidebar is visually separated by a 1 px vertical rule at x ≈ 339 and
  scrolls independently (scroll container starts at y 95).
- There is no persistent right rail on the empty/chat surface at this width.

### OBS-011 — Sidebar information architecture

`OBS-011 | E1/E2 | 2026-11-17 | Sidebar | Top-to-bottom: brand row with account menu and search and collapse controls; primary actions New chat, Plan, Library, Plugins, Discover; collapsible sections Pinned, Projects, Recent; profile footer with plan badge. | snapshot`

Details:

- Primary rows are 35 px high, 328 px wide at x 6, radius 8, gap 8, padding
  6 × 10, 14 px / 20 px labels.
- "New chat" is the only row with a persistent selected background
  (`rgba(0,0,0,0.05)`) on the landing surface.
- Section labels ("Pinned", "Projects", "Recent") are 14 px / 18 px, weight
  500, color `rgb(143,143,143)`, at x 16.
- Projects expand inline to show their chats, indented below the project row.
- Recent chats are single-line, truncated with ellipsis; the active chat gets a
  rounded highlight and a trailing status indicator.
- Footer shows avatar, display name and plan badge ("Plus") in two lines.

### OBS-012 — Landing surface and composer anatomy

`OBS-012 | E1/E2 | 2026-11-17 | Landing | Centered H1 (24 px / 28.8 px, weight 400; at least two copy variants observed), a 768 × 52 px composer pill (radius 26, white, layered soft shadow), and in one state a single suggestion chip below it. | screenshot + computed styles`

Details:

- Composer shell: 768 × 52 at x 427, background `#fff`, radius 26 px, shadow
  `0 0 0 1px rgba(0,0,0,.04)`, `0 2px 8px rgba(0,0,0,.04)`,
  `0 4px 80px 8px rgba(0,0,0,.024)`.
- Inner form: 768 × 52, gap 8; left "+" button 36 × 36 (full radius), text field
  536 × 26 (16 px / 26 px), model button 84 × 36 with a chevron, dictation
  button 36, voice button 36 × 36 in green `rgb(83,181,89)`.
- Placeholder and model label use `rgb(143,143,143)`.
- The composer is centered in the content column, not in the viewport.
- H1 sits 22 px above the composer; the suggestion chip 24 px below.
- Suggestion chip: 768 × 52, radius 16, 16 px, muted text, one leading emoji,
  single line truncated.
- The suggestion content is account-derived (personalization). Not recorded.

### OBS-013 — Mode switch and temporary chat

`OBS-013 | E2 | 2026-11-17 | Header | A segmented control (224 × 36, radius 9999) exposes two modes; the first is active. A separate temporary-chat button sits in the shell above the composer. | snapshot + screenshot`

- Active segment: 112 × 36, radius 9999, white surface, 14 px / 20 px weight
  500; inactive segment label `rgb(93,93,93)`.
- "Temporary chat" is a pill button without an icon, placed above the H1.

### OBS-014 — Model and reasoning-effort picker

`OBS-014 | E2/E3 | 2026-11-17 | Composer | The model button opens a popover above the composer with an effort title, a 3-step slider (current: high, step 3 of 3), a model-choice row, a performance row, and a radio list of models with the current one checked. | click + snapshot + screenshot`

- Effort is a discrete 3-step slider, not a free value; the status line reads
  the current step and total.
- Model selection is a radio list inside the same popover; the trigger label is
  the short effort name, not the model name.
- Popover is anchored above the composer, right-aligned to it, white, radius
  ~16, soft shadow.

### OBS-015 — Streaming state

`OBS-015 | E2/E3 | 2026-11-17 | Thread | After send, the user message appears immediately, the send button becomes "Stop", the share action is disabled, a thinking status is announced, and the chat title is auto-generated from the prompt. | send + snapshot`

- Streaming indicator: a status element, announced to assistive tech; visually
  a small animated dot cluster near the last block while waiting.
- The thread exposes screen-reader headings for the user turn and the latest
  answer, i.e. message groups are labelled landmarks.
- The chat title in the header and in the sidebar history updates while the
  session is still generating.
- Sharing stays disabled until the turn completes.

### OBS-016 — Markdown, table, code and math rendering

`OBS-016 | E1/E2 | 2026-11-17 | Thread | The assistant answer rendered as an ordered list containing: inline bold/italic/code and a link, an H2 (18 px / 28 px, weight 600), a bullet list, a 3-column table, a labelled code block, inline KaTeX math, raw `\[ … \]` text, and a diagram block with its own options. | synthetic probe prompt`

Details:

- Assistant column: 736 px text width inside the 768 px thread column (16 px
  inset each side); body 16 px / 26 px, color `rgb(13,13,13)`.
- Table: full 768 px, cells 14 px / 20 px, padding `8px 8px 8px 0`, header
  weight 600, horizontal rules only, no zebra striping, no outer border.
- Code block: rounded container, header row with language icon, language label
  ("TypeScript") and two icon actions (toggle line wrap, copy); code 12 px mono
  with 20 px line height on a light gray surface.
- Inline math renders with KaTeX (serif math font, ~19.4 px); a `\[ … \]` block
  remains visible as raw text with backslashes. Only `$…$` inline math is
  confirmed; block syntax needs a dedicated probe.
- The diagram block offers "Diagram options" and "Expand diagram" actions and
  a copy action, i.e. diagrams are first-class blocks, not code blocks.
- A trailing numbered item with no content still renders its number, which
  shows the renderer does not repair malformed list structure.

### OBS-017 — Message actions and scroll affordance

`OBS-017 | E2 | 2026-11-17 | Thread | Completed assistant turns expose: copy, rate, read aloud, share, more actions. User turns expose: copy, share prompt, edit. When scrolled up, a circular scroll-to-bottom button floats above the composer. | snapshot`

- Actions are icon buttons in a row below the answer; no persistent toolbar on
  hover-only.
- The scroll-to-bottom affordance is a 36 px circular button centered over the
  thread, 24 px above the composer.

### OBS-018 — Multiline composer expands

`OBS-018 | E2 | 2026-11-17 | Composer | With multi-paragraph input the composer grows and adds an expand control in its toolbar; the model, dictation and send controls stay at the bottom row. | fill + snapshot`

- The text field grows to a maximum, then the composer offers an explicit
  expanded editor.
- Attachment/tool row is above the text once the composer is multiline.

### OBS-019 — Personalization leaks into the landing surface

`OBS-019 | E1 | 2026-11-17 | Landing | The landing heading and suggestion set are account-derived. At least three heading variants were observed (a question, a short-question variant and a greeting that embeds the account name as a link). The number of suggestions varies from zero to three, and they render either as 52 px chips with an emoji or as full-width rows with an icon. | screenshot (content not recorded)`

Consequence for our product: suggestions must be opt-in and derived only from
local data; the default must be static or hidden. No personalized text is
recorded here.

### OBS-027 — Dark theme tokens

`OBS-027 | E1/E2 | 2026-11-17 | Theme | With the dark theme active the app background is #000000, primary text #ededed, muted text #afafaf, user bubble #2c6732 with #effaf3 text; the composer is a near-black translucent surface with a 1 px inset highlight, code blocks sit on #303030. | emulate colorScheme dark`

Details:

- The theme is applied as `data-theme="dark"` on the root element, not only via
  `prefers-color-scheme`; the reference follows the system setting.
- Composer shell: `rgba(27,27,27,0.95)` equivalent, radius 26–28, inset shadow
  `0 0 1px rgba(255,255,255,0.2)`.
- Code block surface: `#303030`; the block keeps a large radius (~24).
- Selected sidebar row and hover use a light overlay on black, not a fixed gray.
- Text contrast in dark mode is high; the user bubble keeps a green hue with
  light text.

### OBS-028 — Mobile layout at 390 × 844

`OBS-028 | E1/E2 | 2026-11-17 | Responsive | At 390 px the sidebar disappears behind a drawer toggle, the header keeps 52 px with a centered title button (15 px/20, 36 px high), the thread uses 16 px side insets, and the composer becomes a two-row block: text field on top, plus/effort/mic/voice below. | emulate viewport 390×844, mobile`

Details:

- Header: menu button left, new-chat icon, centered title with chevron, share
  right.
- User bubble: `max-width: 70%`, radius 22, same padding as desktop; long text
  wraps, so a 251 px bubble was observed at this width.
- Composer: 358 px wide at x 16, form 87 px high, radius ~28; text field on its
  own row, controls below.
- The scroll-to-bottom button floats above the composer, centered.
- No right rail; artifact/file surfaces are expected as full-screen sheets
  (not yet probed).
- Desktop sidebar is reachable as an overlay drawer.

### OBS-029 — Session title menu

`OBS-029 | E2 | 2026-11-17 | Header | The title opens a 240 px menu (radius 16, padding 10, translucent surface) with 36 px rows: rename, pin, plugins submenu, lock chat, show files, archive, delete, move to project. Playback status is announced separately. | click title + snapshot`

- Rows are 220 × 36, 14 px, radius 12, padding 6 × 10.
- Destructive actions (delete) are in the same list, not separated visually at
  this level.
- "Lock chat" is a privacy feature; "show files" is a session-scoped file list;
  "move to project" is a submenu.
- Completion is announced with a status element, separate from the visual
  finish.

### OBS-030 — Destructive confirmation and rotating landing copy

`OBS-030 | E2 | 2026-11-17 | Dialog / Landing | Deleting a chat opens a modal confirm with an irreversible warning, a pre-checked option, Cancel and a destructive confirm button. After deletion the landing shows a different short-question H1 variant and no suggestion chip. | click title → Delete → confirm`

- The confirmation names the chat, states irreversibility and offers cancel.
- An option is pre-checked by default; a destructive default deserves a review
  in our product. We require an explicit, unchecked choice.
- The landing H1 is not fixed: at least two variants were observed, and the
  suggestion chip is absent in a fresh state. The implementation must not
  assume a single string.

### OBS-035 — Breakpoints

`OBS-035 | E1/E2 | 2026-11-17 | Responsive | The sidebar stays 340 px down to 768 px and disappears below it into a drawer. The composer switches from one row to two at 640 px. The thread caps at 768 px and shrinks with ~32 px side insets at 640–1023 px and 16 px below 640 px. | emulate 1281/1024/820/768/767/640/600/390`

Details:

- ≥ 768 px: sidebar 340, content = viewport − 340.
- At 1024: content 684, thread/composer 621, suggestion chips 599.
- At 820: content 480, composer 417.
- At 768: content 428, composer 365.
- < 768: sidebar `display: none`, a 36 px menu button appears at x 8 in the 52 px header.
- At 640: composer 52 px high, 578 wide at x 31 (≈32 px inset).
- < 640 px: composer 87 px high (two rows), 16 px inset; segmented control segments shrink from 112 to 96 px.
- At 390: H1 24 px / 28.8 px, suggestions are full-width 358 × 52 rows (icon + label, 16 px muted) instead of the desktop chips.

### OBS-036 — Composer add menu

`OBS-036 | E1/E2 | 2026-11-17 | Composer | The plus button expands an inline panel above the composer: 768 × 378 at desktop, radius 20, white, 1 px `rgba(0,0,0,0.1)` border, 8 px padding, an inner 360 px scroll area, and 36 px rows (739 wide, radius 12, padding 6 × 8) with a 14 px label and a muted 12–14 px description. | click plus + snapshot + computed styles` 

Rows observed, in order, with separators between groups. The labels are
capability classes, not quoted copy:

1. Attach photos and files from the device.
2. Attach from a file library.
3. Create an image.
4. Web search.
5. Start a chat inside a project.
6. Deep research / report mode.
7. Sketch or draw an image.
8. Calendar connector.
9. Template/skill creator.
10. Presentation creator.

- The first row is highlighted (`rgba(0,0,0,0.05)`) as the default/hover target.
- The list scrolls inside the panel; the panel itself does not move the composer.
- A second entry point for the same actions exists as full-width suggestion rows on the landing surface.

### OBS-037 — Settings surface

`OBS-037 | E1/E2 | 2026-11-17 | Settings | Settings is a full-page surface with its own 340 px sidebar and a 768 px content column. The sidebar has Back to app, a search field, and four groups: Profile, Account, App, Data & Privacy. Content pages are a 24 px H1, a one-line description, grouped rows with label + description + control, and destructive actions as red pills. | open account menu → Settings` 

Details:

- Sidebar: same 340 px width and 35 px rows as the chat sidebar; the active row
  gets the rounded selected background.
- Sidebar groups: Profile (profile entry), Account (security and login, account,
  parental controls, trust contact, usage, billing), App (general, appearance,
  notifications, voice, personalization, pets, keyboard), Data & Privacy
  (archived chats, storage, data controls).
- Content column: H1 24 px at 28.8 px line height, description in muted text,
  rows separated by 1 px rules, label 16 px and description 14 px muted, value
  right-aligned with an edit affordance.
- Destructive action: pill button, 36 px high, red text on a ~16 % red
  background, no border.

Appearance page:

- Theme mode is a three-option radio group (system, light, dark) rendered as
  preview thumbnails; the accessible group label does not match the visible
  row label.
- A theme preset row offers import, copy and a preset picker.
- Accent, background (`#fcfcfc`) and foreground (`#0d0d0d`) are editable color
  values, with an "advanced" disclosure for per-theme overrides (design import,
  code theme, accent, background, ink).
- This confirms the measured light tokens and shows that arbitrary theme editing
  exists in the reference; it is not required for our v1.

**Applicability:** most of the tree is account/billing/parental-control chrome
that does not exist in a single-user self-hosted product. Only appearance,
models, agents, connectors, data and a server status page are candidates; see
[`docs/spec/07-settings-auth.md`](../spec/07-settings-auth.md).

### OBS-040 — Interactive element inline in an assistant message

`OBS-040 | E1/E2/E3 | 2026-11-17 | Thread | A normal chat contains an interactive calculator inside the assistant message, rendered by an iframe with src https://cdn.platform.openai.com/deployments/dil/v15/runner.html, title "DIL execution sandbox", sandbox="allow-scripts", referrerpolicy="no-referrer", loading="auto". The card is in flow between prose blocks, content-sized, with a title, a label/value row, a range slider, a two-option radio group, four key/value rows and a large result. | owner-provided chat; DOM read, keyboard and pointer interaction`

Details in [`../research/interactive-chat-elements.md`](../research/interactive-chat-elements.md):

- Slider and radio changes recompute all values immediately, locally, with no
  page or frame reload and no request to the app origin.
- The accessibility tree exposes the slider and the radios without names
  ("Slider", "radio"), and the computed result as a level-1 heading; the visible
  labels are not programmatically associated.
- There is no surrounding toolbar: no reset, present or download control in this
  example, and no right-rail panel.
- The frame reports content height; the card scrolls with the transcript and
  keeps its state while mounted.

**Applicability:** confirms that inline interactive elements are a chat surface,
not only an artifact panel. FR-37 … FR-40 and architecture 07 stay valid; the
a11y gaps become explicit requirements for our artifact template (named
controls, polite result announcement, meaningful frame title). This partially
answers OBS-020 for the in-message case; the artifact side panel remains open.

### OBS-041 — Interactive variants: result cards, map, chart, draft email

`OBS-041 | E1/E2/E3 | 2026-11-17 | Thread | Three further owner-provided chats show four more interactive variants: page link cards with thumbnails and a favourites action; an inline Mapbox canvas (500 × 400) with a sources disclosure and an expand control; a host-rendered Recharts chart (~27 rem) with a hover toolbar offering share, "show as table" and "download as image"; and an editable draft-email card with a recipient button, a subject textarea, a ~600 px contenteditable body and an app/connect action group. | owner-provided chats; DOM read, menu opened, chart inspected`

Details in [`../research/interactive-chat-elements.md`](../research/interactive-chat-elements.md):

- Link cards are buttons, not anchors; the page opens through the host, and the
  thumbnail is a proxied image.
- The map and the chart are host-rendered React components in the message DOM,
  not sandboxed frames. The chart's data also exists as a table via the options
  menu, so the numbers stay accessible.
- The draft email is inline and editable in place, with a paragraph-structured
  `contenteditable` body whose accessible name is just its placeholder.
- None of the three variants exposes a result back into the conversation; the
  chart can be exported as an image, the email can be handed to a mail app.

**Applicability:** the chart pattern (host-rendered, table toggle, image export)
is a candidate for our M2/M5 renderers, but only with our own component and
tokens. Maps need network tiles and stay out of offline artifacts; the email
draft belongs to a later composer/tool surface, not to the v1 chat core.

### OBS-042 — Planning surface: composer, task rows, recommendations

`OBS-042 | E1/E2 | 2026-11-17 | Tasks | The sidebar entry "Planen" opens /scheduled with an H1, a one-line description, a filter chip, a chat-style composer ("plan a task" + add/dictate/send), a list of task rows (icon, title button, muted "schedule · next run" line, hover actions pause/edit/more) and a collapsible "Recommended" list of one-line suggestion rows with a plus action. | sidebar → Planen; snapshot + screenshot`

Details in [`../research/plan-mode.md`](../research/plan-mode.md):

- Task creation is a prompt, not a form; the schedule is natural language.
- Rows are 1 px-ruled list rows, not cards; the content column matches the chat
  width.
- Accessible names repeat the task title three times per row (open, pause,
  edit); our rows must name the row once and keep actions short.
- Recommendations are account-personalized; ours stay static or empty.

**Applicability:** M5 (`spec/06-agents-tasks.md`). Adopt row anatomy, filter
chip and a prompt-based composer; do not adopt the duplicated names, emoji
artwork or personalization.

### OBS-051 — Always-on agent entry and conversation

`OBS-051 | E1/E2 | 2026-12-15 | Agent | The primary navigation lists one persistent-agent entry directly below new chat (pet glyph, display name, selected background while active). It opens a dedicated two-part-identifier route with a centred profile trigger, four equal header icon buttons (call, activity, customise, more) and the standard composer anatomy. The more menu offers open-browser, pause, and an advanced submenu (restart, delete). | live authenticated session, accessibility snapshot`

Details in [`../reference/dots-always-on-agent.md`](../reference/dots-always-on-agent.md) (OBS-051–OBS-059).

**Applicability:** M5 (`spec/02`, `spec/06`). Adopt entry placement, header anatomy and menu grouping; our own name, glyph artwork and copy via i18n.

### OBS-052 — Agent profile popover

`OBS-052 | E1/E2 | 2026-12-15 | Agent | The header profile trigger opens a compact popover (pet tile with edit affordance, name button, relative last-active time, call button, a disabled channel button, a browser row). Pet tile and name both open the single customisation dialog. | live authenticated session`

**Applicability:** M5 (`spec/02`, `spec/09`). One customisation surface, several triggers; keep accessible names short.

### OBS-053 — Pet selection dialog

`OBS-053 | E1/E2 | 2026-12-15 | Agent | Customisation dialog: large non-interactive preview, nickname text box, preset-pet grid (selection previews immediately; save appears only after a change) and own-pet grid (active pet distinctly bordered). Closing without saving discards the change. "Create pet" seeds the composer with a pre-written, owner-editable prompt instead of opening a form. | live authenticated session, selection changed and discarded`

**Applicability:** M5 (`spec/02`, `spec/04`, `spec/08`). Parity contract is tile/preview/selected-state/unsaved-discard and composer seeding; artwork and seed copy are ours.

### OBS-054 — Pet management in settings

`OBS-054 | E1/E2 | 2026-12-15 | Agent | Settings pets page: upload and create actions plus a radio group; own pets carry an actions menu (edit in assistant, edit manually, download sprite sheet, share, delete). Manual edit is name + optional description (500-character counter) only. | live authenticated session, dialog opened and cancelled`

**Applicability:** M5 (`spec/07`). Management home stays separate from the selection dialog (OBS-053).

### OBS-055 — Activity drawer and task detail

`OBS-055 | E1/E2 | 2026-12-15 | Agent | Right drawer (~300 px) listing agent tasks grouped by relative day (icon tile, one-line title, muted status line), a state-filter menu plus hide-scheduled option. Task detail in the same drawer shows back/replies/options, status, summary and a timeline-style progress section. | live authenticated session`

**Applicability:** M5 (`spec/06`). Adopt drawer anatomy, grouping and timeline; no account titles/contents recorded.

### OBS-056 — Plugins, custom MCP dialog, permission steps

`OBS-056 | E1/E2 | 2026-12-15 | Apps | Plugins page (search-as-you-type, add menu, plugins/skills tabs, manage link, owner filter, category rails, personal area). Add menu leads to a custom-MCP dialog (icon, name, optional description, URL-or-tunnel switch, URL field, authentication choice defaulting to OAuth-style, advanced-auth button, mandatory acknowledgement, cancel, disabled-until-valid create). Manage page holds installed plugins and a global stepped default permission (always ask / allow read-only / allow low-risk); plugin detail repeats the stepped permission per plugin beside edit, refresh-tools, uninstall and delete. Dialog cancelled; nothing created. | live authenticated session`

**Applicability:** M5 (`spec/07`, `spec/02`, `spec/06`). Adopt dialog anatomy and stepped permissions; secrets stay server-side in our adaptation.

### OBS-057 — Personalisation, memory summary, browser/computer settings

`OBS-057 | E1/E2 | 2026-12-15 | Settings | Personalisation: memory master switch and links, reference photos, per-surface custom-instruction editors (chat, coding surface, always-on agent) — the agent editor is a full-page text editor with save disabled until changed and helper text noting the agent may update its own instruction from chats; no separate custom-rules editor found in this account. Memory manage opens a generated summary document (generating state, chapters, dig-deeper prompts, correction box) — a summary surface, not an archive. Storage page manages attachments by category; browser page has a CAPTCHA-solving switch; cloud-computer page has clear-all, website-sharing and verification-code dropdowns and per-site overrides. | live authenticated session, editors opened and cancelled`

**Applicability:** M5 (`spec/07`, `spec/06`, `architecture/08`). Keep summary, archive (#49) and attachment storage as three distinct concepts; re-justify or drop "custom rules" (#73).

### OBS-058 — Agent browser pane and takeover

`OBS-058 | E1/E2 | 2026-12-15 | Computer | Split browser pane (full-view and close controls) with pet-plus-ellipsis loading states, then a floating control pill: agent-has-control with a take-over button; after takeover a coloured viewport frame and an owner-has-control pill with return-control. Control returned, pane closed; no page content recorded. | live authenticated session`

**Applicability:** M5 (`spec/06`, `spec/07`). Parity contract is exclusive, always-visible control state (pill + frame), not the remote technology.

### OBS-059 — Scheduled table, create form, composer attach

`OBS-059 | E1/E2 | 2026-12-15 | Tasks | Scheduling page is a table (task, next execution, kind: one-off/daily/weekly/custom/monitoring/event-based) with status radios (all/active/paused/completed), sort options, search and add. Create dialog: instructions, repeat switch, repeat-plan menu (interval phrasings incl. weekdays/monthly/custom), time, end-of-repetition, and advanced (timezone, new-chat-per-run switch, model, reasoning); create disabled until instructions exist. Task actions: run now, share, pause, delete. The agent composer "+" menu attaches photos/files or an installed plugin to the next message. Dialog cancelled; nothing scheduled. | live authenticated session`

**Applicability:** M5 (`spec/06`, `spec/04`). Adopt table/form anatomy; our create flow confirms saved values before the row counts as created.

### OBS-060 — Android manifest: one host activity, deep-link route vocabulary

`OBS-060 | E4 | 2026-12-15 | Android app (owner-supplied XAPK 1.2026.342) | Package com.openai.chatgpt; MainActivity is the single launcher/host (singleTop, PiP, adjustResize, shortcuts metadata); ChatGptDeeplinkActivity is a UI-less trampoline for 112 path patterns across chatgpt.com/chat.openai.com/chat.com/app.chatgpt.com and chatgpt/com.openai.chat/codex schemes; 26 own activities, 49 SDK (mostly Stripe). | unzip manifest.json; aapt dump badging + dump xmltree AndroidManifest.xml on the base APK (metadata only, no DEX decompile)`

Full inventory and grouping: [`../research/chatgpt-android-views.md`](../research/chatgpt-android-views.md) §2–3. Path existence is E4 only — layout of path-only destinations stays `open`.

### OBS-061 — Entry surfaces implied by intent filters and services

`OBS-061 | E4 | 2026-12-15 | Android app | SEND/SEND_MULTIPLE (image/text/application/audio/video) and PROCESS_TEXT and EDIT-image aliases target MainActivity; FilePreview alias targets the deep-link trampoline for VIEW of image/text/JSON/XML/JS/YAML/PDF; services imply background streaming notifications, read-aloud playback, voice mode, Codex-remote sessions, system-assistant (voice-interaction) role, widgets/pinned shortcuts and file sharing. | aapt dump xmltree (activity/service/receiver/provider names and intent-filter mime/scheme data only)`

### OBS-062 — Wrong-file control: UptoDown store APK misnamed as ChatGPT

`OBS-062 | E4 | 2026-12-15 | File identification | uptodown-com.openai.chatgpt.apk.zip is package com.uptodown 7.48 ("Uptodown App Store", REQUEST_INSTALL_PACKAGES/QUERY_ALL_PACKAGES), not ChatGPT; ChatGPT_1.2026.342_APKPure.xapk is package com.openai.chatgpt 1.2026.342 (2634224). | aapt dump badging on both files`

### OBS-063 — Desktop app shell: persistent sidebar beside a centred conversation column

`OBS-063 | E1, E2 | 2026-12-21 | Desktop app shell | At 1280 × 1143 the authenticated shell is a full-height left sidebar (new-chat action, mode switch, search, grouped history, utility links, profile row at the bottom) and a main column holding an optional conversation and the composer. The empty state centres a greeting and suggestion chips above the composer; the sidebar can be collapsed from its own header. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-home.png; accessibility snapshot of the same page`

### OBS-064 — Sidebar information architecture

`OBS-064 | E2, E3 | 2026-12-21 | Sidebar | History is grouped in labelled, collapsible sections (pinned chats, projects, recent chats), each with a section-level overflow action and a per-row action pair that appears per item (pin, more actions). A temporary-chat entry and a profile row with a usage entry sit at the bottom; a space link and an apps link sit above the groups. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-home.png; snapshot + hover of the section headers`

### OBS-065 — Model selector as a composer-attached popover

`OBS-065 | E3 | 2026-12-21 | Composer | The model control is a button inside the composer row; activating it opens a popover anchored above the composer with a model entry and an effort slider with discrete stops. The composer stays visible behind it; the popover closes on outside interaction. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-model-picker.png`

### OBS-066 — Conversation view: reading column with per-message actions

`OBS-066 | E1, E2 | 2026-12-21 | Conversation | The transcript is a single centred column with wide margins; user and assistant turns are distinguished by alignment/background rather than headers alone. Each assistant message ends in an action row (copy, feedback, read aloud, share, more). Code blocks are cards with their own language label, line-wrap toggle and copy button; tables render inline with their own structure. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-conversation.png, chatgpt-desktop-conversation-actions.png; snapshot of the same page`

### OBS-067 — Message overflow menu

`OBS-067 | E3 | 2026-12-21 | Conversation | The "more" action on an assistant message opens a small menu with a timestamp entry, a retry entry and a continue-in-new-chat entry; it is dismissed with Escape without leaving the conversation. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-message-menu.png`

### OBS-068 — Settings: one page with a grouped left index and a detail pane

`OBS-068 | E2 | 2026-12-21 | Settings | Settings open as a full page with a back-to-app link, a search field over all settings, and a left index grouped under profile, account, app, data & privacy, integrations and coding. The group headings are plain labels; the selected entry is highlighted and its content renders in the right pane. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-settings.png; accessibility snapshot of the same page`

### OBS-069 — Settings detail: integrations and connections

`OBS-069 | E2 | 2026-12-21 | Settings detail | Integration entries open detail pages in the same pane: the connections page shows a single capability block with a setup action; the plugins page shows a catalog button, a search field over connected plugins and a list of connected items with name and one-line description. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-settings-connections.png, chatgpt-desktop-settings-plugins.png`

### OBS-070 — Plugin/MCP catalog

`OBS-070 | E2, E3 | 2026-12-21 | Plugin catalog | The catalog opens from the plugins page as a full view with a category tab strip and grouped result sections; it keeps the settings index visible on the left. Escape returns to the previous settings page. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-plugin-catalog.png`

### OBS-071 — Mobile shell: sidebar becomes an overlay drawer

`OBS-071 | E1, E2 | 2026-12-21 | Mobile shell | At 390 × 844 the main column is the whole screen with a menu button in its header; the sidebar opens as a modal drawer over the content (with a close control) and is dismissed by navigating. The composer sits at the bottom, its controls in one row under the input. | references/raw/chatgpt-2026-12-21/chatgpt-mobile-home.png, chatgpt-mobile-sidebar.png; accessibility snapshot at the same viewport`

### OBS-072 — Mobile conversation

`OBS-072 | E1, E2 | 2026-12-21 | Mobile conversation | The transcript keeps the reading column, full width, with a compact header (menu button, new chat, current chat title, share and summary actions). Rich content (tables, lists) stays inline and scrolls horizontally where it is wider than the viewport. | references/raw/chatgpt-2026-12-21/chatgpt-mobile-conversation.png`

### OBS-073 — Mobile settings keep the same index, as a drawer

`OBS-073 | E2 | 2026-12-21 | Mobile settings | Settings reuse the same grouped index as on desktop, rendered as a drawer over the detail pane; the detail content (account fields) stays behind it. | references/raw/chatgpt-2026-12-21/chatgpt-mobile-settings.png`

### OBS-074 — Settings subpages: each is a standalone route with its own layout

`OBS-074 | E1, E2 | 2026-12-21 | Settings subpages | Every index entry is a client route (`/settings/<slug>`), rendered as a full page with a back link and the settings search on top; the left index stays visible beside the detail pane. Pages differ in layout by content type: form rows and toggles (general, appearance, notifications), long grouped lists (personalization, data controls), a shortcut table grouped by task with key caps (keyboard), a card gallery (pets), list-with-empty-state (archived chats), and integration cards with status and actions (cloud computer, Codex cloud, plugins). | references/raw/chatgpt-2026-12-21/chatgpt-desktop-settings-{general-settings via general,appearance,notifications,personalization,pets,keyboard,archived-chats,data-controls,cloud-computer,codex-cloud,plugins,account}.png`

### OBS-075 — Always-on agent surface ("Dot")

`OBS-075 | E1, E2, E3 | 2026-12-21 | Always-on agent | A dedicated agent conversation opens from the sidebar entry: a header with a title and a control group (more menu, start call, summary), a long transcript without a user/assistant column split - both sides are labelled bubbles with reaction and reply actions under each - and a composer at the bottom (attach, message field, dictation, send). Messages can carry links to sources and drafted artefacts (a mail draft) the agent produced; reactions (thumbs) appear as labelled buttons on both sides. The page is a normal route and keeps the global sidebar. | references/raw/chatgpt-2026-12-21/chatgpt-desktop-helferlein.png; accessibility snapshot of the same page`

### OBS-076 — Mobile settings subpages reuse the desktop routes

`OBS-076 | E1, E2 | 2026-12-21 | Mobile settings | At 390 × 844 a settings subpage is a single full-width column with a back link and the search field; the grouped index is only a drawer. Sections stack vertically with the same controls as desktop. | references/raw/chatgpt-2026-12-21/chatgpt-mobile-settings-personalization.png, chatgpt-mobile-settings-notifications.png, chatgpt-mobile-helferlein.png`

## Pending observations

| ID | What | Why it matters | Status |
| --- | --- | --- | --- |
| OBS-020 | Artifacts and preview panel | Largest UI block | partial — inline element in OBS-040; side panel open |
| OBS-021 | Image generation and image display | Media | open |
| OBS-022 | File/PDF attachments and previews | Composer | open |
| OBS-023 | Web search, citations, source cards | Research | partial — cards, map and chart in OBS-041 |
| OBS-024 | Deep research / agent mode ("Plan") | Planning and history | partial — scheduled-tasks surface in OBS-042 |
| OBS-025 | Projects, tasks, GPTs/apps ("Plugins", "Discover") | Information architecture | open |
| OBS-026 | Settings, connectors, model configuration | Auth/config | open |
| OBS-027 | Dark theme tokens | Both themes required | done |
| OBS-028 | Mobile layout | Responsive | done |
| OBS-031 | Share/export/print | Output | open |
| OBS-032 | Stop, retry, edit and branch behavior | Core interaction | open |
| OBS-033 | Block math (`$$…$$`) and malformed Markdown | Renderer edge cases | open |
| OBS-034 | Composer "Work" mode | Scope decision | dropped — owner excluded the Work surface |
| OBS-035 | Tablet and desktop breakpoints | Responsive | done |
| OBS-036 | Composer add menu | Composer | done |
| OBS-037 | Settings and appearance | Auth/config | done (subset applies) |
| OBS-038 | Keyboard, focus, screen readers, reduced motion | Accessibility | open |
| OBS-039 | Error, empty, loading and offline states | Completeness | open |
