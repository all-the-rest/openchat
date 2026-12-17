# 42 — Settings sub-views (models, agents, appearance, data, connectors)

Status: wave F7 on issue #78 (MV-01). Refs, not Closes — see Deferrals.
Spec: `02-information-architecture.md` (routes), `07-settings-auth.md`
(sections), `15-missing-views.md` MV-01. Contracts: `ModelInfo` /
`AgentInfo` / `HostDefaultModelResponse` (`packages/contracts/src/index.ts`,
`providers.ts`), `AppsResponse` (`apps.ts`).

## Surface map (verified before building)

| Surface | Today (before F7) | Truth found |
| --- | --- | --- |
| Routing | One lazy `/settings` chunk; `ProtectedShell` saved only `location.pathname` in login state, so `/settings/models` and `/settings#custom-rules` collapsed to `/settings` / lost the hash after login | Sub-paths work as direct loads; only the post-login return dropped search+hash |
| Language / theme | `LocaleSelect` on the flat page (`openchat.locale`); `ThemeToggle` binary dark/light (`openchat.theme`, initial from `prefers-color-scheme`) | No `system` setting existed; no reduced-motion setting at all — only the `@media (prefers-reduced-motion)` block in `styles.css` |
| Defaults | Header `ModelSelect`/`AgentSelect` in a "Defaults for new chats" section — the `CompletionProvider` choice persisted in `localStorage` (`openchat.completion`) and applied per prompt | **Browser-local, not a host setting.** No host set-default-model/agent endpoint exists in the port, contracts, or any adapter (fake/hans/live). `GET /api/models/default` is read-only by design (`completion-routes.ts`: "the host-wide default is configuration, never a write target") |
| Models list | `GET /api/models` → `ModelInfo[]` (`id, name, providerID, providerName, variants, contextLimit, capabilities{tools,reasoning,image}, status, default?`) | Live: context from `limit.context ?? 0`, capabilities derived from host input/output lists. Hans: `contextLimit` optional → 0, capabilities synthesized. Fake: fully populated. **No host reports cost** — the contract has no cost field |
| Agents list | `GET /api/agents` → `AgentInfo[]` (`id, name, description?`) | Live maps id/name/description; Hans drops everything else deliberately. **No mode or model field exists in the contract on any host** |
| Personalization | F4 editors (`AgentInstructionsEditor`, `RulesEditor`) seated flat on `/settings`, interim per doc 39; `/settings#custom-rules` scrolled on mount | Editors are self-contained components; moving the seat changes no behaviour |
| Server status / fallback | `ServerStatus` (`/api/info`) and `FallbackSettings` (`/api/fallback`, read-only) on the flat page | No sub-route in spec 02; both stay on the settings overview |
| Data export | Per-chat Markdown download in the chat menu, built client-side from the already-loaded transcript (`chat/export.ts`); `GET /api/sessions`, `GET /api/sessions/:id/messages` exist | A client-side aggregate over those two reads + the same builder is truthful; nothing server-side was invented |
| Delete all data | Per-session `DELETE /api/sessions/:id` only | **No delete-all endpoint/policy exists** (searched `apps/server`, `packages/opencode`) |
| Storage locations | `ServerInfo.workspace` exists on `/api/info` | It is the host workspace, not a storage/backup signal; labelling it as one would be a guess |
| Connectors | `/apps` (F2/F3): `GET /api/apps` → servers with host statuses, connect/disconnect/test/reconnect, tool policies | The summary can reuse the read contract; mutations must not be duplicated |
| `ADMIN_PROXY` | Spec 07's pre-Hans wording. No `/admin/opencode` route, config flag, or adapter equivalent exists anywhere in code; ADR-0005 retired the idea in favour of the Code surface (`/code`, gated by `info.code.configured`) | The Hans-era successor surface is the Code surface, already conditional on backend configuration |

## Seat decisions

- **Routes**: `/settings` is now a layout (`SettingsLayout`, lazy) with an
  index (overview: server status + fallback policy, unchanged) and five
  lazy sub-views: `models`, `agents`, `appearance`, `data`, `connectors`.
  ChatPage is untouched. The entry chunk is **not** untouched: `App.tsx`
  mounts `MotionProvider` eagerly (static `App` import, so the motion
  provider code rides the entry) and carries the route table. What does
  not ride the entry is any settings sub-view body: each sub-view is its
  own dynamic import (`SettingsRoutes.tsx`), so the editors live only in
  the Agents chunk and no longer ride one shared chunk with the index.
  Unknown sub-paths (`/settings/bogus`) redirect to the overview via a
  nested catch-all instead of rendering a blank layout.
- **Layout**: desktop ≥1024px — sub-nav column (224px) left, content capped
  at 768px. Mobile — the nav becomes a wrapped link list (44px targets)
  under the `h1`, with a "Back to settings" link on every sub-view; on any
  valid route exactly one link carries `aria-current="page"` (react-router
  `NavLink`; unknown sub-paths redirect to the overview first).
- **Legacy deep link**: `SettingsLayout` redirects
  `/settings#custom-rules` → `/settings/agents#custom-rules` (replace);
  the trailing-slash spelling `/settings/#custom-rules` is normalized
  (trailing slashes stripped except root) before the comparison and the
  search string is preserved through the redirect (both spellings pinned).
  `AgentsSettings` keeps the F4 scroll-into-view effect keyed on the hash.
  Login return now preserves pathname+search+hash
  (`protectedFrom` in `App.tsx`, pinned in tests), so unauthenticated deep
  links to any sub-view land back there. `safeRedirectPath`
  (`LoginPage.tsx`) additionally rejects any value containing a
  space/control/backslash character (`[\u0000-\u0020\\]`), because WHATWG
  URL parsing strips tabs/newlines and would otherwise collapse
  `/\t/evil.example`-style values cross-origin (Step-4 security Low).
- **Models**: grouped by provider; context shown only when `contextLimit >
  0` (0 = unreported, never rendered as a guessed window), capability
  badges only when true, `deprecated` badged and `alpha`/`beta` labelled
  with their own localized status text (contract `active|alpha|beta|
  deprecated`; the header picker badges only `deprecated`), host-default
  badge where the host marks one. Cost is never rendered (no host reports
  it). The "Use as default for new chats on this browser" button (marker:
  "Default on this browser", plus a helper line stating the host default
  is unchanged) writes the same browser-local completion choice the header
  picker persists and re-renders from that state; switching models resets
  the variant to `null` (variants are per-model — the previous model's
  variant cannot carry over; re-pick in the header picker, which is now
  the **only** seat for variant/favourites picking — the old Settings
  picker is gone). Clearing is symmetric with Agents:
  `CompletionProvider.setModel(null)` is supported (same shape as the
  `AgentSelect` empty option), so a "Use the host default instead"
  affordance (name includes provider + model + id) clears the browser
  choice back to the host default. The host default section below is the
  old read-only block, moved. Only contract fields render — a model
  payload carrying extra credential-shaped fields proves nothing extra
  reaches the DOM (pinned). Provider credentials are configured on the
  host via the provider surface (#50); they are never displayed here.
- **Agents**: catalogue rows (name, id, description where reported) plus
  the browser-local default-agent choice ("on this browser" copy in the
  button, marker, and helper line; the host keeps its own default agent)
  with an explicit clear back to the host default (name includes the
  agent name). Personalization (custom instructions + custom rules)
  moved here from the flat page — the editors, their tests, and F4
  behaviour are unchanged; doc 39's seat note is updated. Effective
  permissions are **not** merged: the rules list is this view's rules
  surface, pending requests stay in `/approvals` (linked), per-server
  tool policies stay in `/apps` (already linked from the rules editor).
- **Appearance**: theme is now the provider's persisted setting
  (`system|light|dark`, `openchat.theme`; explicit choices sticky, `system`
  follows `prefers-color-scheme` live) — stored `dark`/`light` values from
  before keep working verbatim. Language reuses `LocaleSelect` unchanged.
  Reduced motion is a new persisted setting (`auto|reduce|no-preference`,
  `openchat.motion`, default `auto` = OS preference) resolved by
  `MotionProvider` onto `<html data-motion="reduced|full">`; the stylesheet
  collapses transition/animation durations under `[data-motion="reduced"]`
  exactly like the media-query block, and the media-query block itself is
  gated on `:not([data-motion="full"])` so an explicit Full choice overrides
  an OS-reduce preference (verifier H1). The E2E harness pins the computed
  duration of a `duration-100` probe both ways, including an
  OS-reduced-motion-emulated leg where explicit Full restores 0.1s.
- **Data**: per-session export fetches the transcript and renders the exact
  chat-menu Markdown document (same `chatFilename(title)` slug); export-all
  ("Export all listed chats") aggregates the same builder over every chat
  the server lists into one download and fails with no partial file when
  any chat cannot be read. The export-label plumbing was factored into
  `useChatExportLabels` so both surfaces share one vocabulary.

- **Connectors**: read-only summary (server name/title + host status via
  the existing `STATUS_LABEL` vocabulary, unknown host statuses rendering
  the localized "Unknown status") over `GET /api/apps`, with the
  "Open Apps" link shown only when the surface reports available (the
  `/apps` route itself redirects home when unavailable, so a link there
  would be dead). No connect/disconnect logic is duplicated.

- **Focus lifecycle (Step-4 accessibility round)**, via
  `settings/useSettleFocus.ts` following the `AgentInstructionsEditor`
  precedent — pending intention recorded at activation, effect settles
  after the commit, displaced-only (focus still on `<body>` or the park
  region; user-placed focus is never stolen):
  - Models/Agents default set & clear park on the always-mounted status
    region (`tabIndex={-1}`, `role="status"`) at activation. Success
    settles there announcing the new browser default (the activating
    button unmounts); a throwing write settles back to the invoker.
  - Data exports do not disable silently: they park on the status region
    at busy start (which announces "Preparing export…" for the whole
    flight, so the parked region is never silent), keep the visible label
    unchanged with `aria-busy` carrying the state, and settle
    displaced-only back to the re-enabled invoker — never stealing focus
    the user placed elsewhere mid-flight (race-pinned). Completion/failure
    are announced through the retained status/alert surface. Per-session
    buttons are label-in-name compliant
    (accessible name `Download chat: <title>` contains the visible
    "Download chat" verbatim plus title context) and download with the
    chat-menu slug filename (`chatFilename(title)`); export-all keeps its
    fixed name and its button says "Export all listed chats" (the server
    list, honestly scoped).
  - Every Retry — all five views, the fallback section, and both
    Personalization editors (`AgentInstructionsEditor`, `RulesEditor`,
    44px coarse targets) — parks on its always-mounted status region
    while loading unmounts it and settles displaced-only to the restored
    Retry when the reload fails again, or to the view/editor heading when
    the retry succeeds (fallback settles to its section heading, not its
    always-empty status paragraph).
  - Route change: each sub-view `h2` (`tabIndex={-1}`) and the overview
    server-status `h2` receive focus on mount (including deep-link
    arrival, and arriving on the overview via the mobile back link) and
    scroll to the top of the content (`useHeadingFocus`) — except hash
    arrival on Agents, where the view `h2` stays unfocused and the rules
    editor heading (`#custom-rules`, itself `tabIndex={-1}`) receives
    focus instead, matching where the viewport scrolls. Long model/
    agent id tokens wrap with `break-all`; standalone paragraph links
    (Approvals/Open Apps/Code) are 44px coarse targets. Personalization
    heading hierarchy is coherent: view `h2`, section `h3`, editor
    headings `h4` (pinned by heading-order test).

- **Theme purity**: `toggleTheme` computes the next theme from current
  state and applies/persists via `setSetting` in the handler body — no
  side effects inside a state updater (StrictMode-safe, behaviour
  unchanged).

## `ADMIN_PROXY` adjudication

Spec 07/15's "OpenCode settings entry only when `ADMIN_PROXY=on`" is
pre-Hans wording. There is no `ADMIN_PROXY` flag, no `/admin/opencode`
route, and no Hans admin-proxy equivalent in `apps/server` config or the
adapters. Per ADR-0005 the Code surface subsumes that idea: the truthful
modern mapping — used in both Models and Connectors — is a link to `/code`
shown **only when `/api/info` reports `code.configured`**, i.e. exactly the
old conditional-entry semantics on the surface that exists. When no Code
host is configured the entry is absent and the host-default hint text
("configure OpenCode on the host") is the honest remainder.

## Deferrals (issue #78 stays open for these)

- **Host-side set-default-model / set-default-agent**: no endpoint exists
  on any host. The views set the browser-local new-chat default (the only
  truthful write) and label it as such; the host default stays read-only.
  A Hans/OpenCode write endpoint would be a backend feature, not UI.
- **Model cost**: no host reports it; the contract has no field. Rendering
  a zero would be a guess — omitted until a host supplies it.
- **Agent mode/model columns**: the contract carries neither on any host
  (Hans deliberately drops them). Rows show what exists.
- **Effective-permissions view**: no composed read exists; rules (#73),
  approval queue, and per-server tool policies (`/apps`) remain their own
  surfaces, linked but not merged.
- **Delete-all-data** at F7 time: no endpoint or throttle policy existed. The
  one funded follow-up is #109 (doc 56), which now ships the route and the
  confirmed destructive section; per-session delete also stays in the chat menu.
- **Storage locations / backup hints**: the API supplies no such signal
  (`workspace` is the host working directory, not a backup contract).
  Honest absence; revisit only with a backend-supplied field.
- **Configuration path**: no endpoint reports an OpenCode config path, so
  the Models view shows the existing host-configuration hint and the
  conditional Code-surface link instead of an invented path.

## Security

- No new endpoint, contract field, or credential path. Models render only
  known contract fields as React text; error states use fixed localised
  copy, never upstream text. Export-all reads through the same
  authenticated BFF session/message reads as the chat view.

## Files

```
apps/web/src/App.tsx                       nested /settings routes, protectedFrom, eager MotionProvider mount
apps/web/src/pages/LoginPage.tsx           safeRedirectPath control/space/backslash rejection
apps/web/src/settings/SettingsRoutes.tsx   lazy sub-view components (route table stays in App.tsx)
apps/web/src/settings/SettingsLayout.tsx   sub-nav shell + legacy hash redirect (slash-normalized, search kept)
apps/web/src/settings/SettingsIndex.tsx    overview (server status + fallback; overview heading mount focus)
apps/web/src/settings/useSettleFocus.ts    park/settle focus hook + route-change heading focus
apps/web/src/settings/ModelsSettings.tsx   catalogue, browser default + clear-to-host-default, alpha/beta labels
apps/web/src/settings/AgentsSettings.tsx   catalogue + default agent + Personalization seat (h3 section)
apps/web/src/settings/AgentInstructionsEditor.tsx  editor heading h4; retry park/settle + 44px
apps/web/src/settings/RulesEditor.tsx      editor heading h4; retry park/settle + 44px; /apps link 44px
apps/web/src/settings/AppearanceSettings.tsx
apps/web/src/settings/DataSettings.tsx     per-session slug filename, export-all listed scope, aria-busy
apps/web/src/settings/ConnectorsSettings.tsx
apps/web/src/components/FallbackSettings.tsx  retry focus park/settle
apps/web/src/theme/motion.tsx              reduced-motion setting/provider
apps/web/src/theme/provider.tsx            system theme setting; pure toggleTheme handler
apps/web/src/chat/useMenuActions.ts        shared export labels hook
apps/web/src/pages/SettingsPage.tsx        deleted (seat moved into settings/)
```

## Tests

Ratchet: the test-count baseline rises 2628 → 2661 net (+36 new
declarations across F7 and its verifier/Step-4/mini fix rounds — unit,
login and E2E — minus 3 cases from the rewritten `settings-page.test.tsx`
whose language/model/scroll assertions are re-pinned in the new files; the
favourites-picker case survives in `model-picker.test.tsx`); the
file-length count stays at the HEAD value (the settings route
table moved into `SettingsRoutes.tsx`, the sub-view tests split across
`settings-subviews.test.tsx`, `settings-models.test.tsx`,
`settings-appearance-data.test.tsx`, and `settings-editor-retry.test.tsx`
— split, never compressed).

Web unit (`settings-subviews.test.tsx` + `settings-models.test.tsx` +
`settings-appearance-data.test.tsx` + `settings-editor-retry.test.tsx`,
rewritten `settings-page.test.tsx`,
hash/search/control-char cases in `login.test.tsx`): nav `aria-current`
uniqueness and keyboard navigation with heading focus on arrival
(including the overview heading after "Back to settings"); legacy
`/settings#custom-rules` redirect + scroll (both spellings, search
preserved) and direct `/settings/agents#custom-rules` scroll with focus
landing on the rules heading (not the view `h2`); editor retries park/
settle (failure-again → Retry, success → editor heading, 44px classes;
`settings-editor-retry.test.tsx`, F4 pins in `settings-policy.test.tsx`
intact);
`protectedFrom` preserves pathname+search+hash and login returns to
`/settings/agents#custom-rules`; `safeRedirectPath` rejects tab/newline/
CR/space/backslash variants to the landing page;
models fields present/absent (context omitted at 0, capabilities only when
true, deprecated/alpha/beta labels), credential-shaped extra field never
rendered, browser default persists to `openchat.completion` with
"on this browser" copy, clear-to-host-default, focus settle on
success (status region) and failure (invoker restored), empty/error+
retry-return focus; agents list + set/clear default with the same focus
pins, personalization editors at the new seat with h2/h3/h4 heading order,
error/empty; appearance theme system/light/dark + language persistence,
reduced-motion option labels/hint linkage/attribute + persistence + the
stylesheet rule pin; data per-session (label-in-name, slug filename) and
export-all documents through the real Markdown builder (plus honest
aggregate failure with no partial download and invoker focus,
mid-flight "Preparing export…" + `aria-busy` under a held fetch, and a
user-focus-elsewhere race pin proving the settle does not steal focus),
empty/error; connectors summary statuses incl. the localized
unknown-status label, `/apps` link presence/absence, unavailable and
error+retry-to-heading states; fallback retry-success settles on its
heading (`fallback-settings.test.tsx`); German browser-local default copy
(`settings-models.test.tsx` de render). E2E (`settings-subviews.spec.ts`, updated
`approvals.spec.ts`/`completion.spec.ts` seats): unauthenticated
`/settings/models` deep link returns after login; every sub-view at 390px
and 1280px without horizontal overflow; reduced-motion toggle flips
`data-motion` and the computed duration of a 100ms probe both ways; models
default persists across reload; `/settings#custom-rules` lands on the
agents seat with the rules editor.
