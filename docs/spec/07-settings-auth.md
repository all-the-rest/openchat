# 07 — Settings and Auth

## Auth model

> v3.0 direction (ADR 0011, 2026-12-18): multi-user accounts and roles behind
> the Authentik gate. Slice B of #94 (accounts and login sessions) is
> implemented; roles, invites and per-user data isolation follow in later
> slices. See `docs/implementation/62-accounts.md` for the current state.

- Login is by account email and password. In `AUTH_MODE=session` the BFF
  serves the login form and a signed session cookie; `AUTH_MODE=basic` is the
  rollback path and keeps `OPENCHAT_USER` / `OPENCHAT_PASSWORD`.
- Production v3.0 uses `AUTH_MODE=header`: the Authentik IdP behind Caddy's
  `forward_auth` is the only browser login, and the BFF maps the stable hashed
  `X-Authentik-Uid` to an account's `externalId`. There is no password form in
  that mode. Session/basic stay for local use and rollback (#112; ADR 0011).
- `SESSION_SECRET` signs the cookie, per account. The bootstrap super-admin
  comes from `OPENCHAT_ADMIN_EMAIL` (default `${OPENCHAT_USER}@localhost`). In
  header mode `OPENCHAT_ADMIN_EXTERNAL_ID` binds that first admin instead.
- No self-registration, no password reset by email, no OAuth in v1. Onboarding
  is invite-only; in header mode accepting an invite binds the current trusted
  identity (no JIT account creation).
- Login form sets a signed, HttpOnly, SameSite=Lax session cookie. The cookie
  has a fixed lifetime (`SESSION_TTL_SECONDS`); there is no sliding renewal.
- Session TTL is configurable; logout clears the cookie.
- Optional edge Basic Auth (Caddy) in front of the app as a second layer.
- OpenCode itself is never exposed; the BFF authenticates every request.

## Login screen

- Minimal: product name, email, password, submit.
- One generic error message; it never reveals whether the email or password
  was wrong.
- Rate limit: fixed window of 10 failed attempts per client address in 60
  seconds. Requests over the limit answer `429` with `Retry-After`. A
  successful login clears the window.
- Prompt submission has its own cheap fixed window: 30 prompts per address in
  60 seconds, also `429` with `Retry-After`. Interrupt and inbox reads stay
  outside that budget.
- After login, redirect to the originally requested route.
- Logout is available in the app menu.

## Settings sections

This is a self-hosted product (single-user in v2; v3.0 adds accounts, #94), not a
hosted account. Settings are a
secondary surface, and v1 needs far fewer of them than the reference. Account
profile, billing, parental controls and usage plans are reference-only and
**not** requirements. `/apps` already ships (#15; spec 02) as a read-only
catalogue/connect view of existing MCP servers and skills, and the
`ChatBackend` port already exists (`packages/opencode/src/index.ts`), with some
custom-MCP/instruction methods. The **additions** below — plugin catalogue/
install/upload, custom MCP setup flow, plugin management/stepped permissions,
`/settings/pets` and personalisation seats — are **proposed parity** for
specific builder issues only where their backend/host capability exists (spec 02
parity table; OBS-054, OBS-056, OBS-057). Each unsupported addition answers an
honest `unsupported`/blocked state where the host cannot provide its data;
nothing is claimed to ship before its builder slice. Channel setup
(Slack/email/SMS/iOS widgets) and voice calls remain non-goals; no third-party
branding is introduced.

M1 ships only the language switch (persisted locally) and a read-only server
status; both live on a minimal `/settings` route. Everything else follows with
the feature it configures, from M3 onward.

### Models

- List providers and models from OpenCode.
- Show context window, capabilities (reasoning, image input, PDF input), cost —
  each only where the host reports it; unreported values are omitted, never
  zero-filled or guessed (no host reports cost today).
- Set the default model for new chats on this browser (the browser-local
  completion choice, labelled as such; the host-wide default stays
  read-only configuration and can be restored from the same view).
- Provider credentials and custom models are configured in OpenCode and are
  never shown here. No API reports a configuration path in v1: the page
  states that configuration happens on the host and links to the Code
  surface only when a Code host is configured.

### Agents

- List agents, their mode and model where the host reports them (the
  contract carries neither today; rows show what exists).
- Set the default agent (browser-local, like the model default).
- Show the effective permission rules (read-only). No composed
  "effective" read exists: custom rules, the approvals queue and
  per-server tool policies stay their own linked surfaces.
- Advanced agent configuration stays in OpenCode files.

### Connectors

- List MCP servers and status (`connected`, `pending`, `needs auth`, `failed`,
  `disabled`) as a read-only summary.
- Show tools per server, and connect/disconnect, on the `/apps` surface —
  the connectors sub-view links there instead of duplicating those actions.
- OAuth and server configuration stay in OpenCode; the Code surface entry
  appears only when a Code host is configured.

### Plugins and MCP management (proposed parity, OBS-056; #71)

Gated by the backend port; where the host has no plugin registry, archive
upload or custom-MCP storage, the affected action/page shows an honest
unavailable/`unsupported` state and no fake setup or dead install button.

- **Catalogue (`/apps` extension):** heading row with a search box whose results
  update while typing, an add menu, plugins/skills tabs, a manage link, an owner
  filter, horizontally scrolling category rails of cards and an owner-personal
  area. Cards offer install, or a more-actions menu when already connected.
  Catalogue names/content come from the host, never bundled sample data.
- **Add menu:** create a plugin; upload a plugin archive; add a custom MCP
  server. Each entry is rendered only when its backend path exists.
- **Custom MCP dialog:** centred modal, single-column form — icon picker,
  name field, optional description, a connection group with a segmented
  two-way switch between server URL and tunnel (default server URL), URL text
  box, authentication selector (observed default an OAuth-style option;
  `OPEN:` the other authentication choices could not be read and are not
  guessed), an advanced-auth button that stays disabled until the selected
  authentication supports it, inline learn-more link, mandatory acknowledgement
  checkbox directly above the footer, guide link, cancel and a
  create-as-plugin submit that stays disabled until the whole form is valid.
  Cancelling creates nothing and never persists credential input. `OPEN:`
  auth options beyond the default and whether our host supports tunnel mode.
- **Manage page:** searchable installed-plugin list, a global default-permission
  control and one row per plugin. The default permission is the stepped radio
  set from spec 06 (always ask / allow purely read-only tools without asking /
  allow low-risk tools automatically) with helper text justifying the scope;
  the observed account defaulted to low-risk — our default is an explicit
  security choice (`OPEN:` default selection; never auto-approve
  destructive/sensitive tools).
- **Plugin detail page:** details link, uninstall, a per-plugin permission
  control using the same stepped set with justified helper text, edit (twice —
  header and body), refresh-tools and delete-app; destructive actions sit
  separated at the bottom and require confirmation. No switch-style top-level
  per-tool toggles were observed; tool inventory lives behind refresh-tools/edit.

### Personalisation (proposed parity, OBS-057; #68/#73)

Each section below is a separate seat and is rendered/answered only with its
backend capability; unsupported sections show the reason instead of a dead
control. The observed reference-photo, writing-style, passwords and connections
extras are **not** adopted unless separately justified.

- **Custom instructions:** one edit entry per surface — chat, coding surface and
  the Companion always-on agent. Each editor has save disabled until the text
  changes. The agent editor is a full-page text editor replacing the main pane:
  back top-left, cancel/save top-right, one large labelled text area and helper
  text stating that the instructions build on the agent's default instructions
  and that the agent may itself update its instruction from chats (spec 06).
  No separate custom-rules editor was observed in the reference account; if
  #73 keeps one it is an explicit deviation, not parity.
- **Memory:** the summary "manage" action opens a centred modal with its own
  scroll region that first shows a generating state, then a generated document
  with chapter headings (an overview plus topical chapters), a dig-deeper area
  of follow-up prompt buttons and a correction/reply box after the content.
  This is a generated **summary surface**, distinct from the owner-browsable
  `/memory` archive (#49, owner-editable truth) and from attachment storage;
  UI copy keeps the three apart. No backend generation capability means an
  honest unavailable state, never fabricated chapters/prompts.
- **Storage:** manages uploaded files and images by category, with counts/sizes
  from the backend only (figures are account data, not recorded). This is
  attachment storage, not agent memory.
- **Browser:** one CAPTCHA-solving switch seat (paraphrased behaviour; our own
  label). The switch renders only when the browser backend can honour it;
  otherwise disabled/unsupported with an explanation — never toggled as a no-op.
- **Cloud computer:** grant surface with a clear-all action (confirmed), a
  website-sharing dropdown row, an email-verification-code dropdown row, and a
  per-website permission override list with an add-website action. These are
  cloud-browser grants; the in-chat browser pane is the inspection surface
  (spec 06). Where the backend lacks cloud-computer grants, rows show an honest
  unsupported/blocked status with the reason instead of editable controls.

Each observed OBS-057 element is mapped to one decision (no silent parity
gaps):

| Observed element | Decision | Our seat / reason |
| --- | --- | --- |
| Memory/reminder section with master switch | Adapt + gate | A master switch renders only when a memory/reminder settings endpoint exists; otherwise absent or disabled with the reason. Reminders themselves are not shipped (`docs/implementation/41-memory-archive.md` leash), so no fake reminder controls |
| Links to custom instructions and saved memories | Adapt | Custom instructions opens the per-surface editors above (capability-gated); saved memories links to the shipped `/memory` owner archive, not a second memory list |
| Memory "manage" summary action | Adopt + gate | Generated-summary modal above, kept distinct from `/memory` archive and attachment storage |
| Writing-style switch | Non-goal / deferred | No host writing-style setting exists in v1; not rendered |
| Reference-photo section (photos plus style controls) | Non-goal | OpenChat ships its own pet artwork; no photo-conditioned avatar pipeline exists or is simulated |
| Per-surface custom instructions and full-page agent editor | Adopt + gate | Seats above; `getAgentInstructions`/`putAgentInstructions` can back a host-mapped agent editor; persistent chat/coding per-surface stores are named `ChatBackend` gaps |
| Miscellaneous switches | Defer | Labels/behaviours were not observed and no matching host field exists; no generic switch section is rendered |
| Storage page | Adopt + gate | Attachment-storage list by category/size (backend data only); explicitly not agent memory |
| Browser CAPTCHA switch | Adopt + gate | Single labelled switch above; requires a browser-capability endpoint, otherwise disabled with explanation |
| Cloud-computer grant surface | Adopt + gate | Clear-all/share-verification/per-site rows above; requires cloud-computer grant capability; no dead controls |
| Passwords and connections administration (OBS-056) | Non-goal / deferred | Pure host administration with no Companion-specific behaviour observed; no page unless a separate host integration needs it |

### Pets (proposed parity, OBS-054; #69)

`/settings/pets` is the **management** home for Companion pets, distinct from
the in-conversation selection dialog (spec 02, OBS-053); the two surfaces never
merge. Layout is the settings two-pane shell: left settings navigation list and
a wide main pane. Main pane top actions: upload a pet and create with the
assistant (seeds the owner-editable composer prompt; never auto-sends). Below it
a single-column radio list of pet options:

- preset pets are plain radios;
- the owner's own pets are radios that additionally carry a trailing actions
  button at the row's right edge.

Per-own-pet actions menu: edit in assistant, edit manually, download sprite
sheet, share, delete. "Edit manually" opens a small centred modal with two
stacked labelled fields only — pet name and an optional description with a
500-character counter — plus cancel/save/close (right-aligned footer). No image
editing happens there; sprites are managed elsewhere. Destructive delete requires
confirmation. Pet artwork is original OpenChat artwork; the contract is tile,
preview, selected state, nickname/name and metadata, not reference assets.
Upload, creation, export/share and delete are each gated by backend storage/
sharing capabilities, with honest `unsupported` states where absent.

### Appearance

- Theme: system, light, dark.
- Language: English, German.
- Reduced motion toggle.
- No arbitrary accent, font or per-theme editing in v1; that is reference
  behavior and adds configuration surface without a single-user benefit.

### Data

- Export a session (JSON/Markdown).
- Delete a session or all data (with confirmation).
- Show storage locations and backup hints.
- No telemetry by default.

**Adjudication (#78, 2026-12-16):** shipped is Markdown export only —
per-session through the chat-menu builder, and "all listed chats" as one
aggregate over the server's session list (no partial file on failure).
Delete-all-data and storage/backup hints are **deferred**: no
delete-all endpoint or throttle policy exists (per-session delete only,
in the chat menu), and no API field reports a storage location or backup
contract (`workspace` is the host working directory, not a storage
signal). No dead buttons are rendered for either. See
`docs/implementation/42-settings-subviews.md`.

### Server

- OpenCode version, URL and latency.
- Event stream status and the last error.
- Effective configuration path (only where the API reports one; none does
  in v1).
- The Code surface link when a Code host is configured; otherwise a text
  instruction to configure OpenCode on the host.

### Explicitly not in scope

Account profile, display name, email and username, password reset by email,
plan/billing, parental controls, trust contacts, usage quotas and marketing
preferences remain out of scope for v2. None of them exists in a single-user
self-hosted deployment; rendering them would be decoration without a backend.
v3.0's account work (#94, ADR 0011) adds email as the login identifier,
invites and roles - not the reference's billing, parental or marketing
surfaces.

Bounded parity exceptions (proposed only; see spec 02/06 and the parity notes
below): the pets management page, cloud-computer grant rows, browser controls
and plugin/MCP management are observed parity surfaces for their specific
builder issues **only when the host/backend supports them**. They are not
claimed to exist today; where the backend is absent they render honest
`unsupported`/blocked states and no dead controls. The product stays
self-hosted; v2 is single-user, v3.0 adds accounts (#94). Channel setup (Slack, email, SMS, iOS widgets),
voice calls and third-party branding remain non-goals unless separately
justified.

### Parity notes (OBS-051 … OBS-059)

| Observed surface | Decision | Seat / honesty boundary |
| --- | --- | --- |
| OBS-051/052/053 Companion entry, profile, pet selection | Adopt + adapt | Sidebar entry, `/agent/:agentId`, profile popover and selection dialog in spec 02; own term/artwork/strings (spec-pinned `en`/`de` keys); existing `ChatBackend` session primitives only — persistent-agent identity/status/lifecycle, last-active/browser profile fields and pet storage are named gaps, so unsupported capability hides the entry/actions or answers `unsupported`/501; call/channel dimmed in v1 |
| OBS-054 pets settings management page | Adopt with own assets | `/settings/pets` management home above, kept distinct from selection dialog; upload/create/edit/export/share/delete gated by host capabilities (no pet-storage port method exists today) |
| OBS-055 activity drawer + task detail | Adopt (spec 06) | Right drawer and in-place task detail over `listJobs`/`listPermissions`/`listSchedules`/`interrupt`; replies, summary, timeline and task delete are named gaps, so fields/timeline only from backend or honest unavailable |
| OBS-056 plugins catalogue, custom MCP, stepped permissions | Adopt + adapt | `/apps` extension plus add menu/manage/detail and stepped per-plugin permission with global default over existing `listApps`/connect/`createMcpServer`/tool-policy methods; plugin registry/catalogue/upload, catalogue rails and stepped plugin policy are named gaps; no top-level per-tool toggles; mandatory acknowledgement + valid-until-enabled create; honest `unsupported` setup; `OPEN:` auth options beyond observed default |
| OBS-057 personalisation, memory summary, storage, browser, computer | Adopt + adapt | Per-surface instructions; summary modal vs shipped `/memory` archive vs attachment storage kept distinct; memory/reminder master switch and links mapped explicitly above; writing-style/reference-photo/misc switches deferred or non-goal; CAPTCHA switch and cloud-computer grant rows gated by missing backend methods; no separate custom-rules editor observed (`OPEN:` deviation or drop by #73) |
| OBS-058 browser pane + takeover | Adopt contract, not technology (spec 06) | Split pane/full view and exclusive always-visible control pill/frame; browser session/control ownership are named backend gaps (`runMcpTool` is not a browser); no mocked remote desktop |
| OBS-059 scheduled page + create form | Adopt + adapt (spec 06; attach menu spec 04) | Table, status/sort, create dialog, detail actions over shipped `listSchedules`/create/pause/resume/delete/run-history contract; monitoring kind, edit, notification rules, new-chat destination, per-run model/reasoning, run-now/share and prompt plugin attachments are named gaps; unsupported fields/actions deferred or honest unsupported, never faked |
| Channels, voice calls, reference-photo/writing-style/misc/passwords/connections extras | Non-goal / deferred | Disabled channel/call seats where observed; no channel or call backend in scope; no channel setup UI; photo/style/misc switches not rendered; passwords/connections host admin not adopted absent a dot-specific need; no third-party branding |

## OpenCode configuration flow

The app owns chat UX, not provider setup. For provider keys, OAuth, custom
models and MCP configuration:

1. User opens Settings → Connectors/Models.
2. Clicks "Open OpenCode settings" (only shown when `ADMIN_PROXY=on`).
3. The BFF serves `/admin/opencode/*` on the **same origin**, behind the same
   session cookie, and forwards only configuration endpoints.
4. After saving, the app refreshes config/models via the API.

With `ADMIN_PROXY=off` the settings page shows the configuration path and says
"configure OpenCode on the host"; there is no link.

**Adjudication (#78, 2026-12-16):** `ADMIN_PROXY` was never implemented and
has no Hans-era equivalent — no flag, route, or adapter surface exists.
ADR-0005 subsumed it with the Code surface, so the flow above is historical:
the shipped equivalent is the `/code` link, shown only when `/api/info`
reports a configured Code host. See `docs/implementation/42-settings-subviews.md`.

Never publish the OpenCode port or a separate `opencode.` subdomain. A public
OpenCode host would expose a shell-capable backend and break NFR-02. This
avoids reimplementing provider management while keeping one source of truth.

## M7 deployment (not implemented)

The M1/M2 auth model is one password compared in constant time. The following
hardening is deliberately deferred to the M7 deployment milestone and is **not
implemented** today; do not configure these variables yet. v3.0's auth work
(#94, ADR 0011) supersedes this deferral for the auth items below, so it
describes the v2 state only:

- A separate username field and hashed credentials (`AUTH_USER`,
  `AUTH_PASSWORD_HASH` with bcrypt/argon2).
- Exponential backoff per address and per username. The current throttle is a
  fixed window of 10 failures per address in 60 seconds.
- Sliding session renewal at most once per hour. The current cookie has a fixed
  absolute lifetime.
- A server-side session record that logout can revoke. Logout currently clears
  the cookie only.

## Security requirements

- Cookie: `HttpOnly`, `Secure` in production, `SameSite=Lax`, signed.
- CSRF: same-site cookie plus origin check for state-changing requests.
- No credentials in localStorage.
- No secrets in client bundles.
- Login and API rate limiting.
- Audit log of logins and permission approvals (no prompt content).
