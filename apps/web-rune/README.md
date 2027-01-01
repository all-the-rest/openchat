# web-rune

Historical Rune frontend experiment (issue #165). Production uses the React
app in `apps/web` again after PR #388; no Rune cutover is planned. The retained
crate is an optional historical test target (`pnpm rust:test`), not the active
frontend or a replacement for React. The surface/route inventory below is
historical; named former React bridges and `/rune/*` routes are not active
entry points in the restored application.

## Stack

- `rune`, `rune-i18n`, `rune-kit` and `rune-markdown` are pinned to revision
  `62e6d897a5fbf4fc9029e6dbecbe6ce2d3afc424` in `Cargo.toml` (pre-1.0, no
  released API stability yet).
- `rune-kit` enables the `syntax`, `markdown`, `mermaid` and `math` features;
  its default features stay disabled to exclude Studio widgets.

## Design tokens

- `assets/theme.json` carries `docs/spec/08-design-tokens.md` in Rune's theme
  format: identical semantic names under `light` and `dark`, shared `numbers`
  (radius, spacing, type, layout, motion).
- `src/theme.rs` exposes `Tokens::resolve(dark)` with typed accessors and a
  WCAG contrast helper; tests assert that both appearances define every token,
  body text reaches AA on the app and surface backgrounds, and `danger` reaches
  AA on `bg_app` and on `danger@0.1` composited over `bg_app` (sRGB space,
  matching `theme.json`'s `blend` mode).
- Light `color-danger` is `#c22b22` (4.78:1 on the composited error tint);
  dark stays `#f85149` (5.14:1 on the composited error tint). Other
  light-theme palette divergences from the spec are tracked in #268.
- Unmeasured light values (elevated surface, strong border, focus) reuse the
  dark defaults until the spec assigns them; a change there is a spec change.

## Messages

- `catalogs/` is generated from the Lingui PO sources by
  `pnpm --filter @openchat/web i18n:rune` (never edit it by hand;
  `i18n:rune:check` catches drift).
- `build.rs` runs `rune_i18n::codegen::generate_with(..)` with ICU validation
  enabled and `with_later(false)`. Both `en` and `de` catalogs are embedded,
  so wasm islands can switch locale at run time without fetching a catalog.
- `src/i18n.rs` exposes `I18N`, a `const key`, `text`, `text_in` and the `t!`
  macro; `t!("some.key")` resolves the key in a `const` block, so a typo fails
  the build, also in release.

## Commands

```sh
# Native run
cargo run

# Headless tree (agent tooling is on in debug builds)
cargo run -- --tree target/tree.json

# Headless tests
cargo test

# Web bundle: needs a Rune checkout at the pinned rev on RUNE_DIR.
# The React app loads it from apps/web/public/rune (gitignored).
RUNE_DIR=/path/to/rune ./build-web.sh --dev --no-html --out ../web/public/rune
```

The islands are mounted by `apps/web/src/rune/RuneSurface.tsx`:
`openchat-surface` on the `/rune` proof route (`apps/web/e2e/rune.spec.ts`),
`openchat-settings`, the Settings index with navigation reported back to
React, on `/rune/settings` (`apps/web/e2e/rune-settings.spec.ts`), and
`openchat-appearance`, the theme/language/motion choices whose changes React
applies through its providers, on `/rune/settings/appearance`
(`apps/web/e2e/rune-appearance.spec.ts`). The appearance island receives the
resolved theme and effective motion state, not just the stored settings, so
its preview matches what the document renders. Rune elements expose no
arbitrary `data-*` attributes, so the React preview's
`data-theme`/`data-motion` hooks have no Rune equivalent; the token colors and
the `preview-*` rows carry that information instead. `openchat-connectors`
renders the `/apps` status and server rows that React loads, reporting retry
and `/apps` navigation back, on `/rune/settings/connectors`
(`apps/web/e2e/rune-connectors.spec.ts`). `openchat-notifications` renders the
push switches and messages that React loads through `usePushSettings`, on
`/rune/settings/notifications` (`apps/web/e2e/rune-notifications.spec.ts`), and
`openchat-models` renders the host catalogue with the host default and the
browser-local completion choice, on `/rune/settings/models`
(`apps/web/e2e/rune-models.spec.ts`). `openchat-data` renders the Markdown
export state and chat rows, on `/rune/settings/data`
(`apps/web/e2e/rune-data.spec.ts`); its delete-all section is mirrored too
(the confirmation field is island-local, the BFF call stays in React).
`openchat-pet-creation` renders the "create with the assistant" panel
(start, the pending session with the name field, import and dismiss, and
their errors) on `/rune/settings/pet-creation`
(`apps/web/e2e/rune-pet-creation.spec.ts`); the round-trips and the
storage stay in React (`usePetCreation`). `openchat-pets` renders the preset and owner-pet radio list with the
load/error/empty states and the row action menu (edit/download intents and
the confirmed delete), on `/rune/settings/pets`
(`apps/web/e2e/rune-pets.spec.ts`); upload, creation and the edit dialog
stay React-owned. `openchat-agents` renders the agent catalogue
with the browser-local default and the approvals link, on
`/rune/settings/agents` (`apps/web/e2e/rune-agents.spec.ts`); the
personalization editors stay React-owned. `openchat-accounts` renders the
account list with role chips and the disable confirmation, on
`/rune/settings/accounts` (`apps/web/e2e/rune-accounts.spec.ts`); the
one-time invite card and its clipboard copy stay React-owned.
`openchat-instructions` renders the per-agent instructions editor (agent
chips instead of React's `<select>`, the shared draft, the counter, the
save/cancel state and the retry), on `/rune/settings/instructions`
(`apps/web/e2e/rune-instructions.spec.ts`); the save round-trip and the
focus lifecycle stay React-owned. `openchat-memory` renders the
shared-memory switch with its load, unsupported, failed and saved states,
on `/rune/settings/memory` (`apps/web/e2e/rune-memory.spec.ts`); the BFF
round-trip stays React-owned. `openchat-rules` renders the custom-rule
list with modes, the inline delete confirmation and the status notes, on
`/rune/settings/rules` (`apps/web/e2e/rune-rules.spec.ts`). `openchat-rule-form`
is the add/edit form on `/rune/settings/rule-form`
(`apps/web/e2e/rune-rule-form.spec.ts`): the fields are edited locally (Rune's text
input has no per-keystroke callback) and the whole draft is reported on
save; the modes are chips because Rune has no select widget.
All routes are development-only;
`/settings` stays React-owned until the parity suite covers every sub-view.

On the chat surface the transcript pieces are islands too: the chat hero, the
composer's attachment chips and edit notice, the message action row, the error
card, the reasoning block, the tool card, the context meter and the time
separator. `openchat-composer-edit-notice` renders the localized editing label
and cancel button in a host-seated row (`--composer-edit-seat`: 30 pt fine,
50 pt coarse, each with 6 pt focus slack = 3 pt per side) and emits
`openchat-composer-edit-notice-change` with
`{action:"cancel",payload:{}}`; the host owns
i18n, `cancelEdit()` and draft/caret restore. Its small text uses
`text_secondary` for AA on light `bg_app`, and translucent hover/press tokens
are precomposited over `bg_app` so the canvas clear colour stays opaque. The
sidebar's top-level and child session rows use `openchat-session-row-label` for
their optional agent/orphan badge, truncated title and trailing meta text; the
React host keeps `NavLink`, routing, `data-testid="session-item"`,
`data-session-id`, `aria-current`, `aria-label`, focus ring, the children toggle,
the row menu and all i18n / `Intl` relative-time formatting, and passes an
explicit `--session-row-seat` (35 pt fine pointer, 44 pt coarse pointer) as
`seat`. The island paints `bg_app` (unselected) or `bg_selected` (selected)
with `hover_fill(bg_hover)` only on unselected rows and contains no interactive
nodes or tab stops. The trailing meta is capped at 50% of the row and
ellipsizes so a long child origin cannot squash the title. Time and badge text
use `text_secondary` instead of `text_muted` because muted drops to 2.81:1 on
the light `bg_selected` tint, below the 3:1 meta-text minimum; secondary stays
at 5.73:1. Accepted focus tradeoff: the host's `focus-visible:bg-hover` tint
was dropped (the island's opaque canvas covers the host background, and Rune's
`hover_fill` is pointer-only), so keyboard focus on an unselected row shows only
the host `focus-visible` outline ring (WCAG focus-visible is met; #270 tracks
the separate ring contrast). Sidebar-search hits use
`openchat-session-search-row` for their truncated title, optional archived
badge and trailing relative time; the React host keeps `NavLink` with
`data-testid="session-search-row"`, `data-session-id`, `aria-current`, the exact
`aria-label` from `[title, archivedBadgeText, timeText]`, `onClick`, focus ring,
`focus-visible:bg-hover`, the `--search-row-seat` (35/44 pt) and the
`data-testid="session-unarchive"` button with its BFF call. The host wraps the
island in `aria-hidden="true"` and owns the sole `aria-label`, while the island
has no tab stops and its a11y mirror keeps `session-row-title`,
`session-row-time` and `session-archived-badge` as test hooks; it paints `bg_app`
(unselected) or
`opaque_over(bg_selected, bg_app)` (selected) plus `hover_fill` only when
unselected, using `text_secondary` for time and badge for AA contrast on every
background in both themes. `--session-search-row` previews it natively. Their
browser contracts live in the matching specs under `apps/web/e2e/` (for the
error card, the reasoning block and the tool card, `part-cards.spec.ts`); the
Markdown, Mermaid, code and artifact renderers stay React-owned. A canvas seat
never sizes itself to its content at the pinned revision, so each host gives an
explicit height and the island scrolls or caps inside it.

The error card mirrors as a `role="alert"` / `aria-live="assertive"` region;
its code line uses the monospace caption face and the full danger token (the
remaining light-theme palette divergence is tracked in #268). The card itself
is `.focusable(true)` and the message uses `.wrap_anywhere()`, so an
overflowing error stays inside the 160 pt seat and scrolls by keyboard (Tab to
focus, then arrow / Page keys), keeping the alert live region intact.

The reasoning block is a disclosure: the header button reports
`aria-expanded`, carries `aria-controls` naming the labelled `group` panel, and
the React host owns the `expanded` state and passes a per-instance sanitized
`panelId`, so two blocks keep distinct panel ids (`apps/web/test/blocks.test.tsx`).
The panel key stays in the tree in both collapsed and expanded states so
`aria-controls` always resolves; Rune exposes no DOM anchor without an a11y
node at this revision, so a labelled group in the collapsed state is the
tradeoff. The title uses `text_secondary` for AA contrast on `bg-surface`
(6.58:1 vs 3.23:1 for `text_muted`), while the icon, dots and chevron stay
decorative and muted; panel text also uses `.wrap_anywhere()`. Streaming opens
the disclosure and settling collapses it. A single polite announcement
(`Tx::announce(.., LiveRegion::Polite)`) marks the start of reasoning — on
initial mount mid-stream or on a false → true `streaming` props update —
instead of an always-mounted populated `role="status"` node; text deltas and
settling stay silent. The Rune revision pinned here lets automation-mode
keyboard activation (Enter/Space) reach mirrored buttons and forwards keys to
the focused error card, which `part-cards.spec.ts` exercises.

The tool card renders header → input → output → error in the base React order:
the header has the name, host-formatted duration, status dot and
`text_secondary` status label, followed by optional input/output disclosures
and an optional error section, all rendered from host-formatted strings. The
host owns the four UI states (`expanded` and `full` for each section) and sizes
the seat from them; island presses emit `openchat-tool-card-change` with a
strictly typed `{action:"set-expanded",payload:{section,expanded}}` or
`{action:"set-full",payload:{section,full}}` event, and
`apply_props` adopts host props on a locale remount. Each disclosure button
names a labelled `group` panel by a per-instance sanitized `panelId` from React
`useId()`, and that panel stays mounted while collapsed so `aria-controls`
resolves in both states; as in the reasoning block, Rune exposes no DOM anchor
without an a11y node, so an empty labelled group is the tradeoff. Panel
viewports are `.focusable(true)` with `.wrap_anywhere()` and a 288 pt cap, and
the host's seat height includes 4 pt of focus-ring slack per section. The host
also passes the exact integer `errorHeight` (41 pt chrome + 18 pt per wrapped
line capped at 96 pt of text) so the error section fills its reserved seat with
a `.focusable(true)` / `.wrap_anywhere()` scroll viewport; it prints its title
and text in `danger` and intentionally has no `alert` role, matching the React
card.

`openchat-history-section-toggle` paints the sidebar Pinned/Recent heading
label and chevron while the React host keeps `<section>`, `<h2>`, the toggle
`<button>` (`aria-label`, `aria-expanded`, `aria-controls`), the `<ul>` and the
35/44 pt coarse seat (`--history-heading-seat`). The island root is
`.a11y_hidden()` with no tab stops so the host `aria-label` stays the sole
accessible name; `text_secondary` is used instead of `text-muted` for AA
contrast on `bg_app` and its composited hover tint in both themes. `--history-section-toggle`
previews it natively.

`openchat-banner-notice` paints the icon and the two localized lines shared by
`OfflineBanner` and `HostStatusBanner` (`tone` `"danger"`/`"warning"`, explicit
`seat` computed by `bannerNoticeSeat(titleText, hintText, coarse)` so the real
English/German recovery hints wrap instead of being ellipsized; 56 pt fine /
64 pt coarse floors). Both React hosts keep the `role="status"` region,
safe-area padding, i18n strings, an accessible/visible React fallback under the
opaque canvas, and (for the host outage) the Retry button; the island root is
`.a11y_hidden()` with no tab stops and `.wrap_anywhere()` on both lines. The
tinted background is precomposited over `bg_app` so the canvas clear colour
stays opaque, and both the text and warning icon use opaque AA ink in both
themes (light `warning` is darkened with `text_primary` because the pinned
`#d29922` token is only 2.26:1 on its own tint). `--banner-notice` previews it
natively.

`openchat-error-banner` paints the visual alert icon and message of
`ErrorBanner` from `{message, seat}` (`message` non-empty, `seat` an integer
32..=300; no ids, labels or credentials). The React host keeps `role="alert"`,
`mb-2`, its visible `<p>{message}</p>` fallback/mirror under the opaque canvas,
`onDismiss`, `t("chat.dismiss")` and the coarse 44 pt dismiss target; it wraps
`RuneSurface` in `aria-hidden="true"` and computes `--error-banner-seat` from
the wrapped line count of `message` (28 conservative columns; 20 pt per
`text-sm` line + 16 pt `py-2` + 2 pt border, floored at 40 pt fine / 48 pt
coarse, capped at 300 pt) and fixes the host banner height to it, so the
opaque canvas covers the whole visible `<p>` mirror. The `.a11y_hidden()` root
has no interactive nodes or tab stops, paints the AlertIcon triangle with Rune
`Shape` strokes (16 pt, 1.2 pt stroke), precomposites `bg-error/10`
(`opaque_over(danger.alpha(0.1), bg_app)`) and `border-error/40`
(`opaque_over(danger.alpha(0.4), bg_app)`) so `clear_color()` is opaque, and
wraps the 14/20 pt `danger` message anywhere with no scroll viewport (the
host-sized seat fits every line; long unbroken messages stay inside 390 pt
with no horizontal overflow). Full `danger`
reaches 4.78:1 (light) and 5.14:1 (dark) on its tint; `text_ink` falls back to
`opaque_over(danger.alpha(0.60), text_primary)` if a future token change drops
below 4.5:1. `--error-banner` previews it natively.

`openchat-chrome-icon` paints the icon only of `ThemeToggle`, `SidebarToggle`,
the `ChatHeaderActions` overflow trigger and the composer's primary send/stop
buttons (`sun`, `moon`, `menu`, `sliders`, `send` or `stop`, plus the integer
`seat`: 32 pt fine pointer, 44 pt coarse). The React host keeps the `<button>`
with its classes, refs, `data-testid`, `aria-label`, `title`,
`aria-expanded`, `aria-controls`, `onClick`, `useT()` and `useTheme()` (plus
`ChatHeaderActions`' panel, focus, `Escape` and outside-click handling); it
wraps the island in `aria-hidden="true"` and sets `--chrome-icon-seat` for the
explicit seat. The island root is `.a11y_hidden()` with no tab stops. The glyph
is drawn with Rune `Shape` at 20 pt mirroring `icons.tsx` (`strokeWidth` 1.5 pt
from the 24×24 viewBox for the five stroked icons; Stop uses a filled
`Shape::rounded_rect([6, 6, 12, 12], 2, ink)`, i.e. a 10 pt square with 1.667 pt
corners) rather than a Unicode glyph, so it does not depend on a font in the
wasm bundle and stays crisp at both seats. Because Rune islands render to a
`<canvas>` cleared to the opaque root fill, the ground and ink are derived from
the variant inside the island with no extra props: ghost chrome icons paint
`bg_app` (`bg-hover` precomposited on hover) with `text_secondary` ink (AA in
both themes), while `send`/`stop` paint `accent` (`accent-hover` on hover) with
`primary_ink` = `text_inverse` (dark) or `text_primary` (light), matching the
host's `--color-primary-content` `#0b0d11` at 6.04:1 on `accent` (7.49:1 on
`accent-hover`). `ChromeIcon` clips those two seats with `overflow-hidden
rounded-full` so the square canvas corners match `btn-circle`; the secondary
ghost send button during a run keeps its `SendIcon` SVG because the single
`icon` prop cannot express both grounds. `--chrome-icon` previews it natively.

`openchat-system-message` paints the centered system notice in the transcript
while the React host keeps `<div id="message-…">` (a `<p>` cannot contain
Rune's `<div>` mirror), `data-highlighted`, `tabIndex`, the focus ring and an
`sr-only` mirror of `messageText(message)` for existing text and deep-link
selectors. The host computes an explicit `--system-message-seat`
(`text-xs-line` 16 pt × conservative 80-column wrapped line estimate + 4 pt
slack, 20..=1600 pt ≈ 99 lines / 7 900 chars, above every host-generated
notice), passes `{text, highlighted, seat}` strictly, and the a11y-hidden island
paints `text_secondary` (or `text_primary` when highlighted) on opaque `bg_app`,
wrapping anywhere without a pointer-only scroll viewport or a focusable node
inside `aria-hidden`. `--system-message` previews it natively.

`openchat-transcript-skeleton` paints the three transcript loading bars while
the React host keeps the `aria-hidden="true"` wrapper, the fixed 72 pt seat
(`3 * 16 + 2 * 12`, `--transcript-skeleton-seat`) and the `w-2/3`, `w-1/2`,
`w-3/5` fractions (passed as strict `num/den` strings plus `seat`, 40..=160).
The root stays opaque `bg_app` and the bars use `opaque_over(bg_hover, bg_app)`
(`#efefef` light, `#232935` dark) so `clear_color()` is opaque in both themes;
the island is `.a11y_hidden()` with no tab stops. The pinned Rune revision has
no public shimmer API for arbitrary boxes, so the bars are static — a
documented tradeoff. `--transcript-skeleton` previews it natively.

`openchat-unknown-part` paints the transcript's unknown-part fallback card
(`--unknown-part-seat`: 36 pt fine pointer, 44 pt coarse pointer) from the
host-localized `text` and the exact `seat`. The React host keeps i18n and an
`sr-only` span carrying the localized text, wraps `RuneSurface` in
`aria-hidden="true"`, and no tab stops are added. The island paints opaque
`bg_surface` with a precomposited `border_subtle` border, `radius_md` and
`.wrap_anywhere()` text in `text_secondary` (AA on light `bg_surface`);
`--unknown-part` previews it natively.

`openchat-approvals-badge` paints the sidebar approvals entry's shield glyph
and `bg-primary` pending-count pill from strict `{count, seat}` props (integer
count `0..=9999`, seat `20..=80`; `--approvals-badge-seat` is 24 pt fine,
44 pt coarse). The React host keeps `NavLink`, routing, `data-testid`,
`onClick`, active/focus classes, `usePendingApprovals`, `useLocation`, i18n,
the always-mounted polite live span and an `aria-hidden` `sr-only` count mirror;
it wraps the island in `aria-hidden="true"` and no tab stops are added. The
shield is a Rune `Shape` stroke mirroring `ShieldIcon`; the pill uses `accent`
with `#0b0d11` ink (daisyUI `--color-primary-content` in both themes; the light
`text_inverse` token `#ffffff` is only 3.22:1 on `accent`) over precomposited
`bg_hover`/`bg_app` so the canvas clear colour stays opaque and both inks reach
AA in both themes. Multi-digit counts shrink to fit the seat;
`--approvals-badge` previews it natively.

`openchat-update-notice` paints the visual text block (title, hint, optional
streaming hint) of `UpdateNotice` in `apps/web/src/components/UpdateNotice.tsx`.
The React host keeps `role="status"`, `aria-describedby` with `STREAM_HINT_ID`,
safe-area padding, the injectable `subscribe`/`reload` props, `useStreamActive`,
the dismissed state, both buttons (`update-reload`, `update-dismiss`), all i18n
and an `sr-only` mirror carrying the localized lines inside the host `<div>` so
existing Vitest text queries and `pwa.spec.ts` stay green. It wraps
`RuneSurface` in `aria-hidden="true"` and passes strictly parsed `{titleText,
hintText, streamingHintText: string|null, seat}` — no ids, events or
credentials. The host computes `--update-notice-seat` from the wrapped line
counts of the real localized strings (34 title / 48 hint conservative columns;
20 pt per title line + 16 pt per hint/streaming line + 2 pt gaps + 4 pt canvas
py + 2 pt border + 4 pt slack), floored at 48 pt fine pointer, 56 pt coarse
pointer (aligns the 44 pt buttons) and 76 pt while streaming, capped at
160 pt; the text block owns its full-width row below `sm` (`basis-full`) so
en/de copy is never squeezed beside the buttons at narrow widths. The island root paints the opaque accent tint
`opaque_over(accent@0.1, bg_app)` (matching React's `bg-accent/10` over
`bg_app`), with a precomposited `accent@0.4` border, `text_primary` title and
`text_secondary` hint/streaming lines (both >= 4.5:1 in light and dark),
`.wrap_anywhere()`, `.a11y_hidden()` and no interactive nodes or tab stops;
`rt.clear_color()` is opaque in both themes. `--update-notice` previews it
natively.

`openchat-install-hint` paints the localized hint text of `InstallHint` (`--install-hint-seat`:
36 pt fine pointer, 44 pt coarse pointer, passed strictly as `{hintText, seat}`).
The React host keeps `role="status"`, `data-testid="install-hint"`, the safe-area
padding, `beforeinstallprompt` / standalone / dismissed logic, `scopedStorage`,
both buttons (Install and `install-dismiss` with its `aria-label`), all i18n and
an `sr-only` span carrying `t("install.hint")`; it wraps `RuneSurface` in
`aria-hidden="true"`. The island root is `.a11y_hidden()` with no tab stops and
paints opaque `opaque_over(bg_elevated, bg_app)` with `text_secondary`
(AA in both themes, unlike `text_muted` on light `bg_elevated`) and
`.wrap_anywhere()`; `--install-hint` previews it natively.

`openchat-queued-turns` paints the visual badge pill and truncated entry text
of each queued inbox row (`--queued-turn-seat`: 28 pt fine pointer, 44 pt
coarse pointer) from the host-localized `{badgeText, text, seat}`. The React
host keeps `<section aria-label>`, `data-testid="queued-turns"`, `<ul>`, `<li>`,
the cancel button (`onCancel(entry.id)`, coarse target), `title`, all i18n and
an `sr-only` span carrying the status badge and entry text so existing text
queries stay green; it wraps `RuneSurface` in `aria-hidden="true"` and adds no
tab stops. The island root is `.a11y_hidden()` and paints opaque `bg_surface`
with a precomposited `border_subtle` border, a `badge-soft` pill in composited
`bg_hover` with `text_secondary` badge text, and `.wrap_anywhere().truncate()`
entry text in `text_secondary` (AA against the real opaque canvas clear colour
in both themes); `--queued-turns` previews it natively.

`openchat-compaction-notice` paints the `<summary>` line of each
`CompactionSections` `<details>` (`--compaction-notice-seat` computed per line
from the wrapped line count: 16 pt per line + 6 pt, floored at 24 pt fine /
44 pt coarse pointer, capped at 96 pt) from the host-localized `summaryLine`,
`status` (`"started"`/`"ended"`/`"failed"`) and exact `seat`. The React host
keeps `<details>` / `<summary>`, `data-testid="compaction-${status}"`, the
`compaction-summary` and `role="alert"` `compaction-reason` paragraphs, the
Retry button, all i18n and `onRetry`, with an `sr-only` span inside `<summary>`
and an `aria-hidden="true"` wrapper around `RuneSurface`. The island root is
`.a11y_hidden()` with no tab stops; it paints opaque `bg_surface` with a
precomposited `border_subtle` border, a status dot on an opaque precomposited
tint (core darkened toward `text_primary` in light mode where the raw token
would fall below 3:1 on its halo), and two-line clamped `text_secondary`
summary text with `.wrap_anywhere()` (AA in both themes, no horizontal
overflow on long lines; long de copy wraps instead of ellipsizing).
`--compaction-notice` previews it natively.

`openchat-standing-rule-text` paints the resolved localized standing-rule line of
`StandingRuleText` (`--standing-rule-seat` computed by `standingRuleSeat(text)`,
16 pt per `text-xs-line` + 4 pt slack over a conservative 32-column wrapped-line
estimate, 20..=320 pt, mirrored by `MIN_SEAT`/`MAX_SEAT`). The React host keeps
`standingRuleMessage(request)`, `t(...)` resolution, the outer `<div id
data-testid className="block break-words text-xs text-muted">` semantics and its
visible text content as an accessible fallback under the opaque canvas, wraps
`RuneSurface` in `aria-hidden="true"`, and passes strictly parsed `{text, seat}`
with no ids, events or credentials. The `.a11y_hidden()` root has no tab stops
or scroll viewport, paints opaque `bg_surface` (so `clear_color()` is opaque in
both themes) and wraps the 12/16 pt text anywhere; its ink starts from
`text_muted` and darkens toward `text_primary` when below 4.5:1 on the card
background (3.23:1 light, 4.48:1 dark). `--standing-rule-text` previews it
natively.

`openchat-request-age` paints the visual joined age/expiry line of `RequestAge`
(`--request-age-seat` computed by `requestAgeSeat(text)`, 16 pt per `text-xs-line`
+ 4 pt slack over a conservative 30-column wrapped-line estimate for the 262 pt
queue-card column at a 320 px viewport, 20..=320 pt, mirrored by
`MIN_SEAT`/`MAX_SEAT`). The React host keeps `relativeTime` / `Intl`
formatting, `t("approvals.requestAge")`, `t("approvals.requestExpires")` and
`t("approvals.requestExpired")`, the `<p data-testid="approval-request-age">`
semantics and its visible text as the accessible fallback under the opaque
canvas, and wraps `RuneSurface` in an `aria-hidden="true"`
`pointer-events-none absolute inset-0` overlay inside a `relative` wrapper
whose height is fixed to the seat; it passes strictly parsed `{text, seat}`
with no ids, events or credentials. The `.a11y_hidden()` root has no tab stops
or scroll viewport, paints opaque `bg_surface` (so `clear_color()` is opaque in
both themes) and wraps the 12/16 pt text anywhere; its ink starts from
`text_muted` and darkens toward `text_primary` when below 4.5:1 on the card
background (3.23:1 light, 4.48:1 dark). `--request-age` previews it natively.

`openchat-diagnostics-link` paints the visual label of `DiagnosticsLink` in a
failed transcript from strict `{labelText, seat}` props (non-empty localized
label, integer `seat` 20..=80; `seat` is 32 pt fine pointer, matching daisyUI
`btn-sm`'s 2rem height, and 44 pt coarse pointer, matching
`pointer-coarse:min-h-11`). The React host keeps `<Link to="/settings">`,
`data-testid="diagnostics-link"`, all `btn btn-ghost btn-sm
pointer-coarse:min-h-11` classes, routing, i18n and the visible label text as the
fallback under the opaque canvas; it adds `relative` to the link and wraps
`RuneSurface` in an `aria-hidden="true"` `absolute inset-0` div so the canvas
is `w-full h-full` of the shrink-to-content link box and adds no tab stops. The
`.a11y_hidden()` root paints opaque `bg_app` (with `bg_hover` precomposited over
it for hover feedback) and centers the label in `text_primary`, mirroring
daisyUI `btn-sm` typography (12 pt, 600 weight, 18 pt line height) with AA
contrast in both themes and both seats. Its mirror test ids are distinct from
the host's `diagnostics-link` (`diagnostics-link-island`,
`diagnostics-link-label`). `--diagnostics-link` previews it natively.

`openchat-session-link` paints the visual title text of `SessionLink` in the
approval queue from strict `{text, seat}` props (non-empty single-line localized
or user title, exact integer `seat` 17..=17). The React host keeps `<Link to="/c/{sessionID}">`,
`aria-label` (`approvals.openChatFor`), `font-medium text-secondary
underline-offset-2 hover:underline`, routing, i18n and the visible title text as
the fallback and sole accessible name; it adds `relative` and
`h-[var(--session-link-seat)]`, wraps `RuneSurface` in an `aria-hidden="true"
pointer-events-none absolute inset-0` span, and exports `sessionLinkSeat = 17`
from `--text-xs--line-height` (`1.0625rem` = 17 pt, inherited from the enclosing
`text-xs` `<p>` in `ApprovalsPage.tsx`; 13 pt / 500 weight). The `.a11y_hidden()`
root has no tab stops, paints opaque `bg_surface` matching the queue card, and
renders `.truncate()` `text_secondary` ink (AA in both themes: 6.58:1 light,
7.96:1 dark) so long en/de titles ellipsize on one line without horizontal
overflow at 120 pt width. The overlay is a `<span>` (phrasing content inside
the queue `<p>`) with `group-hover:hidden` (the link carries `group`): the
`pointer-events-none` island never receives hover, so on hover the canvas
hides and the host's `hover:underline` text shows with exact parity.
`--session-link` previews it natively.

`openchat-subagent-status-trigger` paints the visual label of the top-bar
`SubagentStatus` trigger button from strict `{labelText, seat}` props (non-empty
localized label — en/de both use "Status" today, but the island stays generic —
integer `seat` 20..=80; `subagentStatusTriggerSeat` gives 24 pt fine pointer,
daisyUI `btn-xs`'s `calc(var(--size-field, .25rem) * 6)` = 1.5rem height, and
44 pt coarse pointer, matching `pointer-coarse:min-h-11`). The React host keeps
the `<button>` with `data-testid="subagent-status-trigger"`, `aria-haspopup`,
`aria-expanded`, `aria-controls`, `onClick`, ref/focus, all `btn btn-ghost btn-xs
relative px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11` classes, i18n and
the visible label text as the sole accessible name and fallback under the opaque
canvas; it adds `relative` and wraps `RuneSurface` in an `aria-hidden="true"`
`pointer-events-none absolute inset-0` `<span>` (phrasing content inside a
button) so the canvas is `w-full h-full` of the shrink-to-content button box and
adds no tab stops. The overlay span carries `block group-hover:hidden` (the
button carries `group`): the island never receives pointer hover through the
`pointer-events-none` overlay, so on hover the canvas hides and the host
button's own ghost hover background shows. The `.a11y_hidden()` root paints
opaque `bg_app`, `radius_sm` (daisyUI `--radius-field` 0.5rem corners) and
centers the 11/16.5 pt 600-weight `btn-xs` label in `text_primary` (daisyUI's
`.btn-ghost` `--color-base-content` ink: AA in both themes). Its mirror test
ids are distinct from the host's `subagent-status-trigger`
(`subagent-status-trigger-island`, `subagent-status-trigger-label`).
`--subagent-status-trigger` previews it natively.

`openchat-connection-notice` paints the visual icon and message of
`ConnectionNotice` from strict `{text, tone, seat}` props (`text` non-empty,
`tone` `"warning"` for outage / `"success"` for recovery selecting both the
icon and the semantic colours, `seat` an integer 40..=300; no ids, events or
credentials). The React host keeps both always-mounted `aria-live` regions
(`connection-lost` assertive, `connection-reconnected` polite), their
`empty:absolute` hidden behaviour, focus tracking/restore effects, the
dismiss / sign-in buttons, timers, all i18n strings and the visible `<p>` and
`AlertIcon`/`CheckIcon` fallback under the opaque canvas; it wraps `RuneSurface`
in `aria-hidden="true"` with `pointer-events-none` over the icon+text area only,
so the action button stays reachable, and fixes the visible region height to
`--connection-notice-seat` computed by `connectionNoticeSeat(text, coarse,
signInAction)` (15 conservative columns beside the dismiss action, 10 beside
the wider header-mode sign-in action, both for the 320 pt narrowest column;
20 pt per `text-sm` line + 18 pt padding/border, floored at 40 pt fine /
48 pt coarse, capped at 300 pt). The `.a11y_hidden()` root has no interactive
nodes or tab stops and no border of its own (the host notice border stays
sole), paints the `AlertIcon` triangle or `CheckIcon` with Rune `Shape` strokes
(16 pt, 1.2 pt stroke), precomposites `bg-warning/10` or `bg-success/10`
(`opaque_over(tone.alpha(0.1), bg_app)`) over `bg_app` so `clear_color()` is
opaque, and wraps
the 14/20 pt message anywhere with no scroll viewport. Both the text and the
icon use opaque AA ink: the pinned light `warning` (`#d29922`, 2.26:1) and
`success` (`#3fb950`, 2.27:1) are darkened toward `text_primary` with
`opaque_over(tone.alpha(0.60), text_primary)` (5.10:1 / 5.13:1), while dark
themes use the full semantic tokens (6.52:1 / 6.49:1).
`--connection-notice` previews it natively.

`openchat-subagent-status-badge` paints the `badge badge-sm` status pill in
`SubagentRunRow` from strict `{statusText, seat}` props (`statusText` non-empty
and host-localized via `subagentStatusKey` + `t(...)`; `seat` exactly 20 pt, the
`badge-sm` height `calc(var(--size-selector, .25rem) * 5)` with
`--size-selector: .25rem` in `apps/web/src/styles.css`). The React host keeps
`<div data-testid="subagent-run-status" class="badge badge-sm relative">`, its
visible localized status text as the fallback under the opaque canvas and
accessible name, and wraps `RuneSurface` in an `aria-hidden="true"`
`pointer-events-none absolute inset-0` layer; the island root is `.a11y_hidden()`
with no tab stops. The canvas fills the host's shrink-to-content div box, so
its width comes from the host fallback text and every en/de status string stays
on a single 20 pt line. Colours mirror daisyUI 5.8.1's `.badge` with no colour
variant: `--badge-bg: var(--color-base-100)` → `bg_app`, `--badge-fg:
var(--color-base-content)` → `text_primary` (measured 18.94:1 light and 15.93:1
dark on `bg_app`, so AA needs no ink adjustment), and `border: 1px solid
var(--color-base-200)` → `bg_surface` (`--color-surface`), with `--radius-selector`
(1rem = 16 pt) and 12/400/18 pt `badge-sm` typography. All paints are opaque in
both themes, so `clear_color()` never turns black; `--subagent-status-badge`
previews it natively.

`openchat-skill-auto-badge` paints the `badge badge-sm badge-outline` "Auto" pill
in `SkillList` from strict `{text, seat}` props (`text` non-empty and
host-localized via `t("apps.auto")`; `seat` exactly 20 pt, the `badge-sm` height
`calc(var(--size-selector, .25rem) * 5)` with `--size-selector: .25rem` in
`apps/web/src/styles.css`). The host converts the badge `<span>` to a
`<div data-testid="apps-skill-auto" title class="badge badge-sm badge-outline relative">`
(valid flow content inside the card's flex row), keeps its visible localized
fallback text and `title` hint as the accessible name, and wraps `RuneSurface`
in an `aria-hidden="true"` `pointer-events-none absolute inset-0` layer; the
island root is `.a11y_hidden()` with no tab stops. The canvas fills the host's
shrink-to-content div box, so its width comes from the host fallback text and
"Auto" (en/de) plus long synthetic strings stay on one 20 pt line. Colours mirror
daisyUI 5.8.1's `.badge` + `.badge-outline`: `--badge-bg: #0000` over the card's
`--color-surface` → `bg_surface` (`#161a21` dark, `#ffffff` light), precomposited
with `opaque_over` so `clear_color()` is opaque; with no `--badge-color` variant
the inherited `--color-base-content` drives both `color` and
`border-color: currentColor` (`1px solid`, full alpha), mapped to `text_primary`
(`#e8ecf1` dark, `#0d0d0d` light) and measured AA on `bg_surface` (14.70:1 dark,
19.44:1 light) with no ink darkening. Radius is `--radius-selector` (16 pt) and
typography 12/400/18 pt `badge-sm`; `--skill-auto-badge` previews it natively.

`openchat-usage-panel` paints the visual rows and context-fill bar of the open
`UsagePanel` popover (`apps/web/src/chat/UsagePanel.tsx`) from strictly ten plain
fields: `{inputLabel, inputValue, outputLabel, outputValue, cachedLabel,
cachedValue, limitLabel, limitText, fillPermille, seat}`. The host keeps the
trigger button, open/close state, outside-click/Escape close with focus restore,
`role="dialog"`, all i18n strings, `Intl.NumberFormat` formatting, the `<dl>`
semantics with `usage-input`/`usage-output`/`usage-cached`/`usage-limit` testids
as visible fallback under the opaque canvas, the `role="progressbar"` div with
aria values (visually covered by the island's own track and fill; AT reads the
host), and the not-reported `<p>` — the island mounts only in the reported
branch. `cachedLabel`/`cachedValue` are both empty when no cached row exists;
`fillPermille` is `-1` with no bar, else `0..=1000` computed from the host's
existing `fill.ratio` (no usage math moves into the island). The host computes
`--usage-panel-seat` from `usagePanelSeat(hasCached, hasFill)`: `p-3` (24) +
3 or 4 `text-sm` rows (20 pt each) + `gap-y-1` (4 pt) gaps + the optional
`mt-3 h-1.5` bar (12 + 6), i.e. 92 / 116 / 110 / 134 pt, mirrored by
`MIN_SEAT`/`MAX_SEAT` and checked against `expected_seat` in
`src/usage_panel.rs`. The `w-64` (256 pt) popover's padding box is 254 × seat,
giving the island's `p-3` content box 230 pt (the `<dl>` width). The host wraps
`RuneSurface` in `aria-hidden="true"`, and the island root is `.a11y_hidden()`
with no tab stops; it paints opaque `bg_elevated`, precomposited
`opaque_over(bg_hover, bg_elevated)` for the track and `accent` for the fill,
`text_secondary` labels and `text_primary` values (AA >= 4.5:1 in both themes;
the "Not reported" placeholder uses AA-safe `text_secondary` instead of the
host's `text-muted`). Rune has no tabular-nums font feature, so formatted values
are end-aligned but not digit-column aligned — a documented caveat. The host
`border-subtle` border stays visible around the canvas; `clear_color()` is
opaque `bg_elevated` in both themes. `--usage-panel` previews it natively.

`openchat-companion-status-line` paints the 8 pt decorative dot and single-line
truncated localized status text of `CompanionStatusLine`
(`apps/web/src/companion/CompanionStatusLine.tsx`) from strict `{text, status,
seat, selected}` props: `text` is host-localized via
`t(COMPANION_STATUS_KEY[status])`, `status` is exactly `"active"` /
`"paused"` / `"waiting"`, `seat` is the exact 17 pt `text-xs` line-height
(`styles.css --text-xs--line-height: 1.0625rem`, mirrored by
`COMPANION_STATUS_SEAT` in `companion-status.ts` and
`SEAT`/`MIN_SEAT`/`MAX_SEAT` in `companion_status_line.rs`), and `selected`
mirrors the active NavLink row. The React host keeps
`data-testid="companion-status"`, `data-status`, `relative`, the visible
`aria-hidden` dot span and the localized text as the accessible fallback under
the opaque canvas, and wraps `RuneSurface` in an `aria-hidden="true"`
`pointer-events-none absolute inset-0` `<span>` overlay (phrasing content
inside the host span) with `--companion-status-seat`; the island root is
`.a11y_hidden()` with no tab stops. The dot uses the exact Rune `success` /
`warning` / `accent` tokens (the latter matching CSS `--color-primary`
`#4f8cff`); the status text starts from `text_muted` and mixes toward
`text_primary` via `opaque_over` where muted falls below 4.5:1 on the
companion row backgrounds (`bg_app`, composited `bg_selected`/`bg_hover`)
in both themes. The opaque root is `bg_app` (resting row), or the composited
`bg_selected` tint over `bg_app` when `selected` is true, so `clear_color()`
is opaque and matches the row; on row hover the overlay carries
`group-hover:hidden` (the NavLink carries `group`) and the fallback ink
switches to AA-safe `group-hover:text-secondary`, restoring the host
`bg-hover` presentation. Accepted caveat: the host's
`motion-safe:animate-pulse` on the waiting dot has no Rune equivalent, so the
waiting dot is static (the wave-4 running-dot pattern). The pinned Rune
light-theme `success`/`warning` values differ from CSS
`--color-success`/`--color-warning` (#268). `--companion-status-line` previews
it natively.

`openchat-not-found-copy` paints the title and bounded-path description of
`NotFoundPage` from strict `{titleText, bodyText, seat}` props (both strings
host-resolved including the 80-code-point `boundedNotFoundPath`, `seat` an
integer 69..=320 from `notFoundCopySeat(titleText, bodyText)`: 33 pt per
`text-2xl` title line over 15 conservative columns (the de title wraps to
2 lines at 320 px under resolved system-ui metrics), 16 pt `gap-4`, 20 pt per
`text-sm` body line over 30 conservative columns for the 288 pt 320 px text
column). The React host keeps the sole `<h1 ref tabIndex={-1}>` with
`useHeadingFocus`, the `document.title` effect, i18n, the visible `<p>` fallback
and both action `Link`s; it wraps only the heading and paragraph in a `relative`
box sized to `--not-found-copy-seat` and overlays `RuneSurface` in an
`aria-hidden="true" pointer-events-none absolute inset-0` layer. The
`.a11y_hidden()` root has no tab stops (h1 focus stays host-side), no scroll
viewport, paints opaque `bg_app`, centers both lines with `Align::Center`
matching `text-center`, uses `text_primary` for the title and darkens
`text_muted` toward `text_primary` via `opaque_over` for the 14 px body so both
reach AA in light and dark. `--not-found-copy` previews it natively with a fake
80-code-point path.

`openchat-palette-icon` paints only the leading 16 pt glyph of `PaletteOption`
in the command palette from strict `{icon, seat}` props (`icon` one of `plus`,
`search`, `settings`, `apps`, `artifacts`, `tool`, `sun`, `chevron-down`, `copy`
mirroring `PaletteAction` with `search` as the chat/default fallback; `seat` the
exact `size-4` box 16 pt, mirrored by `paletteIconSeat` in `PaletteOption.tsx`
and `SEAT`/`MIN_SEAT`/`MAX_SEAT` in `palette_icon.rs`). The React host keeps the
`li role="option"` with `id`, `aria-selected`, `aria-disabled`, `data-testid`,
mouse handlers, localized label/hint and `text-secondary`/`bg-selected`/
`opacity-60` classes; it replaces the icon `<svg>` with an `aria-hidden="true"`
`<span>` of `--palette-icon-seat` wrapping `RuneSurface`. The `.a11y_hidden()`
root and glyph add no tab stops. Nine Rune `Shape` paths mirror `icons.tsx` in
a 24×24 viewBox at 16 pt (1.2 pt stroke), painted in `text_secondary` (AA
≥4.5:1 on `bg_app`, `bg_elevated`, and `bg_selected` composited over both in
both themes, so no darkening is needed). Following `chrome_icon`, the root
fill is opaque resting `bg_elevated` (matching the palette dialog) with
`hover_fill` precompositing `bg_selected` over it for the active row tint under
pointer hover, so Rune's derived `clear_color()` never turns black and only the
glyph is visible; keyboard-driven active rows (without pointer hover) keep the
resting fill in the 16 pt seat, and the host's `opacity-60` disabled class
fades the whole row stack including the canvas. Accepted caveats: the pinned
Rune light `bg_elevated` (`#f5f5f5`) differs slightly from CSS
`--oc-bg-elevated` (`#ffffff`), and dark `text_secondary` (`#a7b0bd`) from
`--oc-text-secondary` (`#c9c9c9`). `--palette-icon` previews it natively.

`openchat-library-empty-copy` paints the title and body copy of `LibraryEmpty`
(`apps/web/src/artifacts/LibraryStates.tsx`, used by `LibraryPage` and
`ImagesPage`) from strict `{titleText, bodyText, seat}` props: both strings are
host-resolved via `t(...)` and `seat` is an integer 44..=200 from
`libraryEmptySeat(titleText, bodyText)` (20 pt per `text-sm` line, 4 pt `mt-1`
gap, 24 conservative title columns and 28 body columns for the 246 pt narrow
column at a 320 px viewport: 320 - 32 page `px-4` - 2 card border - 40 card
`p-5`; mirrored by `MIN_SEAT`/`MAX_SEAT` in `src/library_empty_copy.rs`). The
React host keeps `<section data-testid>`, the rounded-card border and
`bg-surface` fallback, the visible `<h2>`/`<p>` fallback text and the `mt-3`
`children` action (button/link host DOM below the overlay). It wraps only the
title + body in a `relative` box sized to `--library-empty-seat` and overlays
`RuneSurface` in an `aria-hidden="true" pointer-events-none absolute inset-0`
layer covering only that block — not the children area, not the card's bottom
padding. The `.a11y_hidden()` root has no tab stops and no scroll viewport,
paints opaque `bg_surface` (no island border; the host border is sole) with
`text_primary` title and `text_muted` darkened toward `text_primary` via
`opaque_over` for AA >= 4.5:1 on the 14 px body in both themes. Unlike the
centered `not_found_copy`, both lines are left-aligned to match the host block.
`--library-empty-copy` previews the real English library copy natively.

`openchat-document-conflict-copy` paints the title and version-number body of
`DocumentConflict` (`apps/web/src/artifacts/DocumentConflict.tsx`) from strict
`{titleText, bodyText, seat}` props (both strings host-resolved via `t(...)`,
`seat` an integer 45..=320 from `documentConflictSeat(titleText, bodyText)`:
20 pt per `text-sm` title line over 26 conservative columns, 8 pt `gap-2`,
17 pt per `text-xs` body line over 32 conservative columns). The narrowest
mount column is the 320 px `SessionSidePanelView` rail (`bg-app`): 320 − 1 px
border − 2×16 px `px-4` − 2×12 px card `p-3` − 2×1 px card border = 261 pt,
which DejaVu Sans system-ui metrics bound at 26 × ~9.7 pt (semibold title) and
32 × ~8.03 pt (regular body alphabet average). The React host keeps
`role="alert"`, `data-testid="document-conflict"`, `aria-labelledby`, the
`<h3 id>` and `<p>` fallbacks, the `border-warning/40 bg-warning/5 rounded-card`
classes, `useT()` and version-number resolution, **both scrollable `<pre>`
draft/version panes with their error/loading paragraphs, and both action
buttons** — scrollable user content and interactive controls stay DOM below the
`aria-hidden="true" pointer-events-none absolute inset-0` overlay so they are
never islanded and no tab stops are added. Only `h3` + `p` sit inside the
`relative` box sized to `--document-conflict-copy-seat`, and the overlay height
equals the seat so it never covers the panes or buttons. The card's
`bg-warning/5` is translucent over the panel background, so the island
precomposites the opaque `opaque_over(warning.alpha(0.05), bg_app)` to match
the rail/fullscreen backdrop and keep `clear_color()` opaque; there is no island
border (the host `border-warning/40` stays sole, connection-notice lesson) and
no scroll viewport. `text_primary` titles in both themes; the 13 px body starts
from `text_muted` and is darkened toward `text_primary` via `opaque_over` where
it falls below AA on either backdrop composite (light 3.02:1 → 6.35:1 on the
rail tint; dark muted passes the rail at 4.55:1 but fails the sheet tint, so
it mixes there too). Accepted caveats: the wider sheet presentation (640–1023 px) uses
`bg-elevated` behind the card, so its tint differs by ≤21/255 (dark) / ≤10/255
(light) from the single `bg_app`-derived canvas, and the pinned Rune light
`warning` (`#d29922`) differs from CSS `#9a6b00` (#268). `--document-conflict-copy`
previews it natively.

`openchat-first-run-header` paints the heading and description copy of
`FirstRunCard` (`apps/web/src/onboarding/FirstRunCard.tsx`) from strict
`{titleText, bodyText, seat}` props (both strings host-resolved via `t()`,
`seat` an integer 52..=320 from `firstRunHeaderSeat(titleText, bodyText)`:
28 pt per `text-lg` title line over 22 conservative columns — 248 pt narrow
text column ÷ ~11 pt/glyph at 18 px semibold — plus 4 pt `mt-1` plus 20 pt per
`text-sm` body line over 25 conservative columns — 248 pt ÷ ~9.9 pt/glyph at
14 px regular; the 248 pt column is derived from the 320 px viewport minus the
`ChatComposerDock`/`LandingPage` `ps/pe-[max(1rem,...)]` (32 pt) and the card's
`p-5` (40 pt)). The React host keeps `aria-labelledby="first-run-title"` and
`data-testid="first-run-card"` on the section, the sole `<h2 id="first-run-title">`
with its localized fallback text, the `<p>` fallback, and the whole rest of the
card — provider catalogue, method forms, OAuth flow, notice and verify row stay
React/DOM untouched. It wraps only h2 + p in a `relative` div sized to
`--first-run-header-seat` and overlays `RuneSurface` in an `aria-hidden="true"`
`pointer-events-none absolute inset-0` layer. The `.a11y_hidden()` root has no
tab stops, no scroll viewport and paints opaque `bg_surface` (the host section
keeps `bg-surface` as fallback; the island adds no border). Unlike
`openchat-not-found-copy`, the column is left- and top-aligned with no
`center_y()` (wave-6 R2 lesson), so it tracks the host h2 / p edges even when
the conservative seat exceeds the laid-out need. Title uses `text_primary` and
body `text_secondary`, both AA on `bg_surface` in light and dark themes with no
ink darkening; `clear_color()` is opaque `bg_surface`. `--first-run-header`
previews it natively with the real en locale strings.

`openchat-archive-dialog-copy` paints the `h2` + `p` copy of
`ArchiveSessionDialog` (`apps/web/src/chat/ArchiveSessionDialog.tsx`) from strict
`{titleText, bodyText, seat}` props (both strings host-resolved via `t()`, the
body interpolating the archived chat's arbitrary-length display title host-side;
`seat` an integer 56..=320 from `archiveDialogCopySeat(titleText, bodyText)`:
24 pt per `text-base` title line and 20 pt per `text-sm` body line, both
estimated at 18 Unicode code points per line, plus the 12 pt `gap-3`. The
narrowest 254 pt copy column is 320 px viewport − 32 pt fixed inset `p-4` sides
− 32 pt card `p-4` − 2 pt card border; 18 columns allocate 14.1 pt per code
point, more than one em at either 16 px (12 pt) or 14 px (10.5 pt), leaving
margin for wide CJK and emoji glyphs. The uncapped height is compared with the
320 pt canvas limit: if it exceeds the limit, the host returns no seat, does
not mount this island, keeps the visible h2/p DOM copy with `break-words`, and
lets the dialog card scroll. Otherwise it reserves exactly the computed height.
The React host keeps `role="alertdialog"`, `aria-modal="true"`,
`aria-labelledby="chat-archive-title"`, `aria-describedby="chat-archive-body"`,
`data-testid="chat-archive-dialog"`, the fixed overlay and card framing
(`rounded-card border border-subtle bg-elevated p-4 max-w-md`), the focus-wrapping
`keydown`, the acknowledgement checkbox + label, `ErrorBanner`, cancel/confirm
buttons and all busy logic 100% host-side. It wraps only h2 + p in a `relative`
flex column with `gap-3` and the exact seat height and overlays `RuneSurface` in
an `aria-hidden="true" pointer-events-none absolute inset-0` layer, never
covering the controls. The `.a11y_hidden()` root has no tab stops and no scroll
viewport; it is left- and top-aligned with no `center_y()` and paints opaque
`bg_elevated` (the host card keeps `bg-elevated` as fallback; the island adds no
border).
Title uses `text_primary` and body `text_secondary`, both AA on `bg_elevated` in
light and dark themes with no ink darkening; `clear_color()` is opaque
`bg_elevated`. `--archive-dialog-copy` previews it natively with the real en
strings and a short chat title.

`openchat-remove-worktree-copy` paints the `h2` + two `p` copy of
`RemoveWorktreeDialog` (`apps/web/src/worktrees/RemoveWorktreeDialog.tsx`) from
strict `{titleText, bodyText, dirtyBodyText, seat}` props (all three strings
host-resolved via `t()`, the body interpolating the worktree's arbitrary-length
directory host-side; `seat` an integer 88..=320 from
`removeWorktreeCopySeat(titleText, bodyText, dirtyBodyText)`: 24 pt per
`text-base` title line and 20 pt per `text-sm` line of both the body and the
fixed dirty-body paragraph, all estimated at 18 Unicode code points per line,
plus two 12 pt `gap-3` gaps). The narrowest 254 pt copy column follows the
archive dialog derivation (320 px viewport − 32 pt fixed inset `p-4` sides −
32 pt card `p-4` − 2 pt card border). If the uncapped height exceeds the 320 pt
cap — which happens for the real en/de copy with a long directory such as
`/workspace/.worktrees/notes` (332 pt) — the host returns no seat, does not
mount this island, keeps the visible `break-words` h2/p DOM copy, and makes the
card scrollable with `max-h-[calc(100dvh-2rem)] overflow-y-auto`. Otherwise it
reserves exactly the computed height (e.g. 292 pt en / 312 pt de with a short
directory). The React host keeps `role="alertdialog"`, `aria-modal="true"`,
`aria-labelledby="worktree-remove-title"`, `data-testid="worktree-remove-dialog"`,
the fixed overlay and card framing (`rounded-card border border-subtle
bg-elevated p-4 max-w-md`), the `cancelRef.focus()` mount effect, the Escape
handler, the focus-wrapping `keydown`, `ErrorBanner`, Cancel / Remove / Force
buttons, busy/disabled logic, i18n and `onCancel`/`onRemove` 100% host-side. It
wraps only h2 + both p in a `relative` flex column with `gap-3` and the exact
seat height, and overlays `RuneSurface` in an `aria-hidden="true"
pointer-events-none absolute inset-0` layer, never covering the banner or
buttons. The `.a11y_hidden()` root has no tab stops and no scroll viewport; it
is left- and top-aligned with no `center_y()` and paints opaque `bg_elevated`
(the host card keeps `bg-elevated` as fallback; the island adds no border).
Title uses `text_primary` and both paragraphs `text_secondary`, all AA on
`bg_elevated` in light and dark themes with no ink darkening; `clear_color()` is
opaque `bg_elevated`. `.wrap_anywhere()` mirrors host `break-words` so
arbitrary directory lengths never clip or collide. `--remove-worktree-copy`
previews it natively with the real en strings and a short directory.

`openchat-server-status-rows` paints the four `<dl>` status rows of
`ServerStatus` (`apps/web/src/settings/SettingsIndex.tsx`) from strict
`{versionText, hostText, dictationText, documentsText, seat}` props, all strings
host-resolved from `InfoResponse` and localized (`version` falls back to
`settings.unavailable`, `host` to reachable/unreachable, dictation/documents to
available/unavailable). The React host keeps the `<section aria-label>` and
`data-testid="server-status"`, the `<h2 ref={headingRef} tabIndex={-1}>`
focus-on-mount, the error branch, the `<dl>` with all `<dt>`/`<dd>` and the four
`status-*` testids, the `mt-2` gap above the `<dl>`, and `FallbackSettings`; it
adds `relative` to the `<dl>` and overlays `RuneSurface` in an
`aria-hidden="true" pointer-events-none absolute inset-0` layer sized to
`--server-status-rows-seat`. `seat` is the exact `<dl>` height
`SERVER_STATUS_ROWS_SEAT = 148`, mirrored by `SEAT`/`MIN_SEAT`/`MAX_SEAT`: each
of the 4 rows contributes `py-2` (8 + 8) + `text-sm` line-height (20) +
`border-b` (1) = 37 pt, and the host's `mt-2` (8 pt) is a margin outside the
`<dl>` box so it stays host-owned above the canvas. Because the opaque canvas
covers the full 148 pt including all four host `border-b` lines (at
y = 36/73/110/147), the island repaints those four 1 pt separators itself with
opaque `opaque_over(border_subtle, bg_app)`. The root is `.a11y_hidden()` with
no tab stops; it paints opaque `bg_app`, `text_primary` for both the left label
and right value (the host `ROW` class has no text colour and inherits
`body`'s `--color-base-content`; AA 18.94:1 light / 15.93:1 dark), and
`clear_color()` is opaque in both themes. `--server-status-rows` previews it
natively with fake host info values.

`openchat-fallback-settings-rows` paints the three `<dl>` rows of
`FallbackSettings` (`apps/web/src/components/FallbackSettings.tsx`) from strict
`{capText, paidTodayText, turnsTodayText, seat}` props, all host-resolved and
localized (`capText` from `settings.fallbackCapOff` or
`settings.fallbackCapValue`, the two ledger counters as display strings). The
React host keeps the `<section aria-label>` and `data-testid="fallback-settings"`,
the `<h2 ref={headingRef} tabIndex={-1}>` focus target used by retry's
`useSettleFocus`, the `role="status"` live paragraph, the loading/error/invalid/
unconfigured branches, the retry button, the `<ol data-testid="fallback-chain">`
entries, the `<dl>` with all `<dt>`/`<dd>` and three `fallback-*` testids, the
`mt-2` gap above the `<dl>` and the read-only hint; it adds `relative` to the
`<dl>`, `min-w-0 truncate` on each `<dt>`/`<dd>` (plus `text-end` on `<dd>`) so
long German labels never wrap beyond the 37 pt single-line row height, and
overlays `RuneSurface` in an `aria-hidden="true"
pointer-events-none absolute inset-0` layer sized to
`--fallback-settings-rows-seat`. Screen readers still read the full host
`<dt>`/`<dd>` text; visually the island's `.truncate()` label matches the host
ellipsis at 320 px, where the German cap label plus its longest localized value
needs ~444 pt > 288 pt and therefore truncates. `seat` is the exact `<dl>` height
`FALLBACK_SETTINGS_ROWS_SEAT = 111`, mirrored by `SEAT`/`MIN_SEAT`/`MAX_SEAT`:
the `<dl>` exists only in the configured-and-valid branch with a constant three
`ROW` divs, each `py-2` (8 + 8) + `text-sm` line-height (20) + `border-b` (1) =
37 pt, and the host's `mt-2` (8 pt) is a margin outside the `<dl>` box so it
stays host-owned above the canvas. Because the opaque canvas covers the full
111 pt including all three host `border-b` lines (at y = 36/73/110), the island
repaints them with opaque `opaque_over(border_subtle, bg_app)`. The root is
`.a11y_hidden()` with no tab stops; it paints opaque `bg_app` (same `AppShell`
background as `ServerStatus`), `text_primary` for both label and value (AA
18.94:1 light / 15.93:1 dark), and `clear_color()` is opaque in both themes.
`--fallback-settings-rows` previews it natively with host-resolved en values.

`openchat-pending-share-chip` paints only the name + size + status text row of
each `PendingShareFiles` chip (`apps/web/src/chat/PendingShareFiles.tsx`) from
strict `{nameText, sizeText, statusText, failed, seat}` props. The React host
keeps `<ul>` / `<li data-testid="pending-share-file" data-status>`, the daisyUI
`badge gap-1.5 py-1 badge-ghost|badge-error` classes, the name fallback span
(`max-w-48 truncate`, `title`), the visible size/status fallback spans,
`formatChatFileSize(file.size, locale)` and i18n, and the remove `<button>` with
its `onRemove(index)` handler. Only the three text spans sit inside a `relative`
wrapper whose `absolute inset-px` `aria-hidden="true" pointer-events-none`
overlay carries `RuneSurface`; the one-pixel inset preserves the host's border.
The remove button is a sibling outside the canvas, so its focus ring and clicks
stay host-owned and no tab stops are added (`.a11y_hidden()` root). `seat` is
the exact 24 pt `.badge` (md) height, mirrored by `PENDING_SHARE_CHIP_SEAT` and
`MIN_SEAT`/`MAX_SEAT`; daisyUI 5.8.1 sets
`--size: calc(var(--size-selector, .25rem) * 6)` = 24 px with
`--size-selector: 0.25rem`, `height: var(--size)` (border-box), and a 1 px
border. The host text wrapper stays 24 px high to preserve its 21 px name line
(14 px font and unitless 1.5 line-height). `py-1` remains host-owned; inset by
the badge border, the Rune canvas occupies exactly 22 px. The island renders
name at 14/21 pt with `.truncate().max_w(192.0)` and size/status at 13/17 pt
(`text-xs`), with the host's 6 pt `gap-1.5`. Backdrop derivation:
`.badge-ghost` sets `background-color: var(--color-base-200)` (opaque `#ffffff`
light / `#1b1b1b` dark) and Rune matches those fills exactly;
`.badge-error` sets `--badge-color: var(--color-error)`, so `--badge-bg` is the
full opaque error colour (`#c22b22` light / `#f85149` dark), mapped exactly to
Rune `danger`. Both fills are opaque, so `clear_color()` is never black; the
host border remains visible and is not repainted. Name and status use full
Rune `text-primary` (pending) / `text-inverse` (failed), corresponding to the
host's `--color-base-content` / `--color-error-content` states. Only the
pending size has host `opacity-70`, composited over its badge fill; it remains
AA in both themes. Failed size inherits full `--color-error-content` (no
opacity), which is AA on the error fill in both themes. `--pending-share-chip`
previews it natively.

`openchat-subagent-run-detail` paints the expanded times line(s) and result
paragraph of `SubagentRunRow` (`apps/web/src/chat/SubagentRunRow.tsx`) from
strict `{startedText, finishedText, bodyText, seat}` props, all host-resolved via
`t()` with `formatWhen` values; `finishedText` is explicitly `""` while the run
is running. The React host keeps the `li` card, toggle button and its
`aria-expanded`/`aria-controls`, the `openchat-subagent-status-badge` island,
the duration span, the `div#detailID[data-testid="subagent-run-detail"]` with
its visible fallback spans and `p`, and the open-thread `Link`; it wraps only
  the times and paragraph blocks in a `relative` container whose explicit
  height reserves exactly `--subagent-run-detail-seat` (the island canvas must
  not extend over the following link) and overlays the island in an
`aria-hidden="true" pointer-events-none absolute inset-0` layer. The host's
`flex flex-wrap gap-x-4` times row is approximated by one joined `text-xs` line
(`startedText` + two spaces + `finishedText`, with no added UI text) that wraps
natively with `.wrap_anywhere()`; `seat` is the conservative wrapped-line height
`subagentRunDetailSeat(startedText, finishedText, bodyText)` = 17 pt per times
line over 30 columns + 8 pt `gap-2` + 20 pt per `text-sm` body line over 28
columns, clamped 45..=320 pt, mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat`.
Columns derive from the narrowest 264 pt detail column (320 px viewport − 32 pt
transcript `px-4` − 24 pt `li p-3`). The root is `.a11y_hidden()` with no tab
stops, no scroll viewport and opaque `bg_surface` fill; times ink is `text_muted`
darkened to AA (standing-rule-text pattern) and body ink is `text_secondary`.
`--subagent-run-detail` previews a finished en row natively.
`openchat-schedule-row-copy` paints one row at a time the non-interactive text
block of `ScheduleList` (`apps/web/src/tasks/ScheduleList.tsx`), from strictly
eight host-resolved props: `{titleText, statusText, promptText, metaLines,
errorText, errorKeptText, noSessionText, seat}`. Islanded texts are the title
(`schedule.title`, arbitrary-length user data, empty allowed), the localized
status badge (`tasks.status.*`), the `tasks.schedules.prompt` line, the wrapped
timing/meta spans in host DOM order (`tasks.schedules.every` / `cron` / `event`,
`timezone`, `nextRun` with host `formatWhen`, `endsAt`, `runs`, `lastRun`), the
`text-error` `tasks.schedules.error` line, and the optional `errorKept` and
`noSession` lines. Every text inside a focusable control or belonging to the
delete-confirm flow stays host DOM: the `tasks.schedules.session` `<Link>`
label, the `ScheduleRunHistory` toggle and expanded run rows/links, the
Pause/Resume/Delete/Confirm/Cancel button labels (`tasks.action.*`), and the
`tasks-delete-note` (`tasks.action.deleteNote`), alongside `actionRefs` /
`deleteRefs` / `deleteConfirmRefs` / `deleteCancelRefs` / `PendingFocus` settle
and notice/banner/empty-state copy. The React host keeps all fallback spans,
`data-testid`s, `aria`, i18n and `Intl` formatting, wraps only the islandable
block in a `relative min-h-[var(--schedule-row-copy-seat)]` div, and overlays
`RuneSurface` in an `aria-hidden="true" pointer-events-none absolute inset-x-0
top-0 h-[var(--schedule-row-copy-seat)]` layer, so no button or link is covered
and no tab stop is added (`a11y_hidden()` root). `seat` comes from
`scheduleRowCopySeat(...)` (mirrored by `host_seat` in `schedule_row_copy.rs`):
20 pt per `text-sm` header line (23 full-width / 15 beside the badge + 84 pt
status reservation over the 262 pt narrowest card text column at 320 px =
`320 − 32 px-4 − 2 border − 24 p-3`), 4 pt `mt-1`, 20 pt per 26-column prompt
line, 4 pt, then 17 pt per independently wrapped `text-xs` line: every meta
span — and the error line appended to that flex-wrap row — counts
`ceil(chars / 18)` lines on its own (one `gap-x-4` budgeted first: 246 pt /
13 px em = 18 columns), never packed by estimated width; `errorKept` /
`noSession` likewise, each preceded by `mt-1`. Clamped to 60..=480 pt. The root paints opaque `bg_surface` matching the `bg-surface`
card (the host `rounded-card border border-subtle` frame stays sole), the badge
mirrors daisyUI `badge-sm` (`bg_app` fill, `bg_surface` border, 16 pt radius,
12/400/18 pt `text_primary` ink), prompt uses `text_secondary`, error uses
`danger`, and meta/notes start from `text_muted` darkened toward `text_primary`
via `opaque_over` below 4.5:1 (3.23:1 light, 4.48:1 dark); all inks reach AA
on both themes with an opaque `clear_color()`. `.wrap_anywhere()` mirrors host
`break-words` for long user schedule names; if user data ever exceeds the
480 pt cap, the host fallback below the overlay remains visible as a
degradation rather than clipping text. `--schedule-row-copy` previews it
natively.

`openchat-artifact-card-copy` paints only the copy block inside `card-body
gap-2 p-3` of `ArtifactCard` (`apps/web/src/artifacts/ArtifactCard.tsx`), from
strictly four host-resolved props: `{titleText, kindText, metaText, seat}`.
`titleText` is `artifact.title` (arbitrary-length user data, empty allowed),
`kindText` is `t("artifacts.kind.*")`, and `metaText` is
`t("artifacts.meta", {size: formatBytes(...), date: formatArtifactDate(...)})`.
The React host keeps the `<section>` framing, `figure` + signed `<img>`,
`PdfPreview` iframe, `card-actions` Open/Download buttons, `useDownload` /
`saveBlob`, `ErrorBanner`, all `data-testid`s (`artifact-image-card`,
`artifact-pdf-card`, `artifact-file-card`, `artifact-image`,
`artifact-card-kind`, `artifact-card-download`), i18n, formatting functions and
`onOpen`. It wraps only the title row + meta paragraph in a `relative
min-h-[var(--artifact-card-copy-seat)]` box and overlays `RuneSurface` in an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--artifact-card-copy-seat)]` layer, so the figure/PDF frame, banner and
actions are never covered and no tab stop is added (`.a11y_hidden()` root).
`seat` comes from `artifactCardCopySeat(title, kind, meta)` (mirrored by
`host_seat` in `artifact_card_copy.rs`): a fixed 20 pt first row (14/600/20 pt
`.card-title text-sm` with `.truncate()` + `min_w(0)` beside the 20 pt
`badge-sm`, whose `shrink_by(0)` reserves its width in the same flex row),
`gap-2` (8 pt), then 17 pt per `text-xs` meta line at 24 conservative columns
for the narrowest 262 pt `card-body` column (320 px viewport − 32 pt page
`px-4` − 2 pt card border − 24 pt `p-3`). Floor 45 pt, cap 200 pt; above the
cap the host does not mount the island and keeps the `break-words` DOM copy so
it grows without covering the actions. Both mount contexts — the compact
session rail and the wide 736 px viewer — share the 262 pt seat bound. The root
paints opaque `bg_surface` (host `rounded-card border border-subtle` frame
stays sole), the badge mirrors daisyUI 5.8.1 `badge badge-outline badge-sm`
(20 pt height, 16 pt radius, 1 pt `text_primary` outline and 12/400/18 pt ink
over `bg_surface`), and meta starts from `text_muted` darkened toward
`text_primary` via `opaque_over` for AA in both themes (3.23:1 light, 4.48:1
dark); `clear_color()` is opaque. `--artifact-card-copy` previews it natively.
`openchat-shortcuts-help-group` paints one per-group `h3` + `dl` content
wrapper of `ShortcutsHelp` (`apps/web/src/components/ShortcutsHelp.tsx`), with
one island instance per non-empty group (`navigation`, `composer`, `overlays`).
Props are strictly `{headingText, rows, seat}`: `headingText` is the
host-localized, host-uppercased `t(group.label)` (JS `toUpperCase()` mirrors
the host `h3`'s CSS `uppercase` for these short task names; German `ß` would map
to `SS` in both), `rows` is an array of 1..=12 exactly paired two-element
string arrays `[t(entry.label), t(entry.keys)]` (no parallel arrays, no extra
fields, no empty strings), and `seat` is the exact wrapper height from
`shortcutsGroupSeat(headingText, rows)`, mirrored by `expected_seat`: one
`text-xs` heading line (17 pt from `--text-xs--line-height` in `styles.css`),
then `mt-2` (8), n rows and (n − 1) `gap-2` (8). Tailwind preflight resets
`h3` margins and globally uses `border-box`, and its `kbd` rule selects the
configured `--font-mono`; `text-sm` supplies the 14/20 pt size/line. The host
uses `inline-flex items-center` on `<kbd>` so the vertical padding participates
in its measured border box and drives a 26 pt row: 20 line + `py-0.5` (2 + 2)
and border (1 + 1). The exact seat is therefore
`17 + 8 + n*26 + (n-1)*8` (51 / 85 / 153 pt for 1 / 2 / 4 rows). Rune key text
uses `Family::Mono` to match Tailwind's host reset; kbd width is the measured
monospace text plus 14 pt (`px-1.5` = 6 each + border = 1 each). Rune paints the
1 pt border inside the element rect, so the island uses `h(26)`, `px(7)` /
`py(3)` (= host padding plus 1 pt stroke), `radius(8)` (`rounded-row`) and
opaque `opaque_over(border_subtle, bg_elevated)`. The relative host wrapper has
an explicit `height: seat px`, independent of canvas sizing, so the following
group starts after the exact computed seat. The React host keeps the entire
modal shell,
scrim click, `role="dialog"` / `aria-modal` / `aria-labelledby`, focus
tracking/containment/restore, sticky header and close button, section
`aria-labelledby` / `data-testid`, `h3` fallback, and `dl`/`dt`/`dd`/`kbd`
fallback copy and testids; overlay placement is an `aria-hidden="true"`
`pointer-events-none absolute inset-0` layer over a `relative` wrapper sized to
`--shortcuts-group-seat`. The root paints opaque `bg_elevated` and is
`.a11y_hidden()` with no tab stops. Labels use `text_secondary`; the heading and
keys start from `text_muted` (2.97:1 light / 4.09:1 dark on `bg_elevated`) and
are mixed toward `text_primary` in 5% steps until they clear WCAG AA (4.5:1)
in both themes. Accepted caveat: at a 320 px viewport the dialog content column
is 254 pt (320 − 32 overlay `ps/pe` − 32 card `px-4` − 2 card border), where
the longest real en/de overlay pair ("Open or close this shortcut reference" /
"Ctrl/Cmd + /" and "Diese Tastenkürzel-Übersicht öffnen oder schließen" /
"Strg/Cmd + /") exceeds one line; host `dt` uses `truncate` and the island uses
`min_w(0).truncate()` so both stay on the single-line seat with an ellipsis
while full copy remains in the DOM/AT/testids; wider viewports give more room
but the exact truncation threshold depends on the resolved system font metrics.
`--shortcuts-help-group` previews it natively
with fake group rows.

`openchat-accounts-invite-copy` paints only the `h3` + `p` copy of
`AccountsInviteCard` (`apps/web/src/settings/AccountsInviteCard.tsx`) from strict
`{titleText, descriptionText, seat}` props, both strings host-resolved via
`t("invites.createTitle")` / `t("invites.createDescription")` (`seat` an integer
41..=160 from `accountsInviteCopySeat(title, description)`):
20 pt per `text-sm font-semibold` title line over 18 conservative columns, 4 pt
`mt-1`, and 17 pt per `text-xs` description line over 24 conservative columns,
floored at 41 pt. The narrowest 254 pt copy column is 320 px viewport − 32 pt
`RuneAccountsPage` `px-4` − 32 pt card `p-4` − 2 pt card `border`; at 18/24
columns each code point gets 14.11/10.58 pt, exceeding one em at 14 px semibold
/ 13 px regular to leave margin for wide glyphs. Above the 160 pt cap the host
omits the island and keeps the DOM copy. The React host keeps everything else:
the `data-testid="accounts-invite"` card and its border/background, the
always-mounted `sr-only` `role="status"` `invite-live` region (never covered),
the `mt-3` `invite-create` button (`disabled`, `aria-busy`, `min-h-11`), the
`invite-reveal` block (`alert-warning`, read-only `invite-url` input and
`invite-copy` button), the `invite-error` alert, all state/clipboard logic and
i18n. Only h3 + p sit inside a `relative min-h-[var(--accounts-invite-copy-seat)]`
wrapper, with `RuneSurface` in an `aria-hidden="true" pointer-events-none
absolute inset-x-0 top-0 h-[var(--accounts-invite-copy-seat)]` overlay that
stops strictly before the `mt-3` button and reveal input; `RuneAccountsPage`
renders this host below the `openchat-accounts` island without changing its seat
contract. No invite URL, token, clipboard value, error code, id or event ever
crosses the boundary (`parse_props` rejects any extra field). The `.a11y_hidden()`
root has no tab stops or scroll viewport, paints opaque `bg_surface` with no
island border (the host `border-subtle` stays sole), uses `text_primary` title
and `text_muted` darkened toward `text_primary` via `opaque_over` for AA >= 4.5:1
on the description in both themes, and `clear_color()` is opaque.
`--accounts-invite-copy` previews it natively with the real en strings.
`openchat-companion-onboarding-copy` paints the active-step `h3` + `p` (+ finish
summary `p`) copy block of `CompanionOnboarding`
(`apps/web/src/companion/CompanionOnboarding.tsx`) from strict
`{headingText, bodyText, summaryText, seat}` props: all three strings are
host-resolved and localized (`summaryText` is
`companion.onboarding.finish.named` with `{name}` interpolated host-side on
`finish`, else `null`; `chosenName` is at most 80 code points) and `seat` is an
integer 44..=320 from `companionOnboardingCopySeat(heading, body, summary)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`src/companion_onboarding_copy.rs`): 20 pt per `text-sm` line, 4 pt `mt-1`
before the body, and 8 pt `mt-2` + 20 pt per line before the optional summary,
over 18 heading / 22 body / 20 summary conservative code-point columns for the
narrowest 246 pt column (320 px viewport − 32 pt `p-4` overlay − 40 pt card
`p-5` − 2 pt border). Above 320 pt the host returns no seat, omits the island
and keeps the visible `break-words` DOM copy; all real en/de steps including an
80-code-point name fit under the cap (highest 252 pt). The React host keeps the
fixed overlay, `role="dialog"` / `aria-modal="true"` / `aria-labelledby` panel,
focus-on-open/returnFocus, Escape handler, Tab trap, step header (`h2` +
`aria-live` counter) + close button, step state, the whole `name` step
(label, input, `CompanionPetSprite`), the `/apps` `<Link>`, error alert,
Skip/Back/Next/Create buttons, `create()` call, all `data-testid`s and i18n.
One `RuneSurface` instance is mounted only for steps `intro`, `apps` and
`finish`, so step and locale changes update props on the same island via
`apply_props` (no step enum, name field, ids or events cross the boundary).
The overlay covers only that copy block — never the header, input, sprite,
link, error or actions. The `.a11y_hidden()` root has no tab stops, no scroll
viewport and paints opaque `bg_surface` (no island border; the host card's
`border-subtle` stays sole) with `text_primary` heading/summary and
`text_secondary` body, both AA on `bg_surface` in light and dark themes;
`clear_color()` is opaque. `--companion-onboarding-copy` previews the real en
intro copy natively.
`openchat-permission-request-copy` paints one per-request non-interactive text
block of `PermissionCard` (`apps/web/src/chat/PermissionCard.tsx`), with one
island instance per `permission-request` card. Props are strictly
`{titleText, toolText, actionText, resourcesText, seat}`: `titleText`
(`chat.permissionTitle`), `toolText` (`chat.permissionTool` with `request.tool`)
and `resourcesText` (`chat.permissionResources` with joined resources, or
`null` when none) are host-resolved via `t()`, while `actionText` is the raw
`request.action` (arbitrary length or empty). No request ids, schemas, events
or credentials cross the boundary. The React host keeps the `role="alertdialog"`
outer div with `aria-labelledby` / `aria-describedby` targets and readable DOM
fallback paragraphs, the continuous `focusin` tracking, focus-on-open and
`restoreOnSettle` effects, card framing and `data-testid`s, the choice wrappers
and Allow once / Allow always / Deny buttons, the already-migrated
`StandingRuleText` island, the failure alert, the hint, `decide()` / `reply()`
and all i18n. It wraps only the four paragraphs in a
`relative min-h-[var(--permission-request-copy-seat)]` box and overlays
`RuneSurface` in an `aria-hidden="true" pointer-events-none absolute inset-x-0
top-0 h-[var(--permission-request-copy-seat)]` layer that ends above the `mt-2`
controls row, so no button, standing-rule island, failure alert or hint is
covered and no tab stop is added (`.a11y_hidden()` root). `seat` comes from
`permissionRequestCopySeat(...)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `permission_request_copy.rs`): 20 pt per `text-sm` line over 20
conservative columns for title, tool and action, 4 pt `mt-1` before tool, then
4 pt `mt-1` plus 17 pt per `text-xs` line over 30 columns for resources;
clamped to 68..=400 pt. When the uncapped height exceeds the 400 pt cap, the
host returns `null`, mounts no island and keeps the visible `break-words` DOM
copy (archive-dialog pattern), so arbitrary action text never clips. The root
paints opaque `bg_surface` matching the host card (the host
`rounded-card border border-subtle` frame stays sole), title/tool/action use
`text_primary`, and the 13 px resources ink starts from `text_muted` and
darkens toward `text_primary` via `opaque_over` below 4.5:1 (3.23:1 light,
4.48:1 dark); `clear_color()` is opaque in both themes. `--permission-request-copy`
previews it natively with real en strings.
`openchat-email-card-copy` paints the `gap-1` title + description block and the
following `rounded-box bg-base-200 p-2 text-xs` status note of `EmailCard`
(`apps/web/src/apps/EmailCard.tsx`) from strict
`{titleText, descriptionText, statusText, seat}` props, all host-resolved via
`t()` (`apps.email.title`, `apps.email.description`, and `apps.email.shared` or
`apps.email.inactive` according to `settings.active`). The React host keeps the
`<section data-testid="apps-email-card" aria-labelledby="apps-email-heading">`
framing, the `<h2 id="apps-email-heading" ref={headingRef} tabIndex={-1}>`
fallback focus target, `role="note"` semantics as visible fallback, `break-words`
DOM copy, the `load`/`gone`/`error` and null-settings branches, the accounts
list and all buttons, both forms, the remaining status lines and i18n. When the
conservative seat fits the canvas the host wraps only that block in a `relative
flex flex-col gap-3` div with explicit `height: ${seat}px` and overlays
`RuneSurface` in an `aria-hidden="true" pointer-events-none absolute inset-0`
layer, so the canvas cannot overlap the accounts list or any control. `seat`
comes from `emailCardCopySeat(title, description, status)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `email_card_copy.rs`): 20 pt per `text-sm`
title line over 18 conservative code-point columns, 4 pt `gap-1`, 20 pt per
`text-sm` description line over 18 columns, 12 pt `gap-3`, `p-2` (16 pt vertical
padding), and 17 pt per `text-xs` status line over 24 columns; clamped with a
89 pt floor and a 360 pt cap. Columns derive from the narrowest 254 pt copy
column (320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt section border − 32 pt
section `p-4`): 18 columns allocate 14.1 pt per code point at 14 px `text-sm`
(10.5 pt em), and 24 columns over the 238 pt note text box allocate 9.92 pt at
13 px `text-xs` (9.75 pt em), leaving margin for wide CJK and emoji glyphs.
Above the 360 pt cap the host returns `null`, does not mount `RuneSurface` and
keeps the `break-words` DOM copy visible (archive-dialog pattern) — this is the
case for the full 297-code-point German `apps.email.inactive` status (373 pt),
which wraps on its own and is never clipped. The root is `.a11y_hidden()` with
no tab stops and no scroll viewport, paints opaque `bg_app`, and `clear_color()`
is opaque in both themes. Title uses `text_primary`; the description ("Email"
page background `bg_app`) and note status (note sub-rect: `bg_surface` light,
host-exact `--color-base-200` `#1b1b1b` dark, `radius_md` = `--radius-box` =
1rem) start from `text_muted` and are darkened
toward `text_primary` in 5% steps until they clear WCAG AA (4.5:1) on their own
background. `--email-card-copy` previews it natively with the real en strings.
`openchat-data-deletion-copy` paints the three static copy lines above the
backup links and confirm form of `DataDeletionSection`
(`apps/web/src/settings/DataDeletionSection.tsx`) from strict
`{titleText, warningText, reminderText, seat}` props, all host-resolved via
`t()` (`settings.dataDeleteTitle`, `settings.dataDeleteWarning`,
`settings.dataDeleteReminder`). The React host keeps the
`<section data-testid="data-delete-section" class="rounded-card border
border-error/40 bg-surface p-4">` frame, both export `<a>` links, the
`<label>` + confirm `<input>`, `data-delete-button` (exact token comparison,
`aria-busy`), `data-delete-status` live region, `data-delete-reload` button,
`useDataDeletion()` state and all i18n. The delete token, input value and
deletion phase never cross the boundary. When the conservative seat fits the
canvas the host wraps only the h3 + two `<p>` lines in a `relative` box with
explicit `height: ${seat}px` and overlays `RuneSurface` in an
`aria-hidden="true" pointer-events-none absolute inset-0` layer, so the
opaque canvas stops strictly before the `mt-2` links row and the `mt-4`
confirm input. `seat` comes from
`dataDeletionCopySeat(title, warning, reminder)` (mirrored by
`MIN_SEAT`/`MAX_SEAT` and `host_seat` in `data_deletion_copy.rs`): 28 pt per
`text-lg font-semibold` title line over 16 conservative code-point columns,
4 pt `mt-1`, 20 pt per `text-sm` warning line over 18 columns, 8 pt `mt-2`,
and 20 pt per `text-sm` reminder line over 18 columns; clamped with a 60 pt
floor and a 600 pt cap. Columns derive from the narrowest 254 pt copy column
(320 px viewport − 32 pt `SettingsLayout` `px-4` − 2 pt `border-error/40` −
32 pt section `p-4`): 16 title columns allocate 15.9 pt per code point at
18 px (13.5 pt em), and 18 body columns allocate 14.1 pt at 14 px (10.5 pt em),
leaving margin for wide CJK and emoji glyphs. Both real locales fit (en 480 pt,
de 548 pt with the 303-character warning); above the 600 pt cap the host
returns `null`, mounts no island and keeps the visible `break-words` DOM copy
(archive-dialog pattern). The root is `.a11y_hidden()` with no tab stops and
no scroll viewport, paints opaque `bg_surface` matching the host section (the
`border-error/40` tint stays outside the seat, so there is no red seam),
title uses `text_primary`, warning uses `danger()` (5.73:1 light, 5.20:1 dark
on `bg_surface`), and the reminder starts from `text_muted` and is darkened
toward `text_primary` via `opaque_over` below WCAG AA (4.5:1); `clear_color()`
is opaque in both themes. `--data-deletion-copy` previews it natively with the
real en strings.

`openchat-google-setup-guide` paints only the `/apps` setup instructions. Its
strict props are six localized, non-empty strings (body, heading and four steps)
and an integer `seat` (64–760 pt) from `GoogleSetupGuide.tsx`. React owns the
accessible DOM fallback, state, status requests, controls and recheck. The
`aria-hidden` overlay adds no tab stops; no account or credential data crosses
this boundary. If the copy exceeds the seat, the DOM guide remains visible.

`openchat-google-connect-header-copy` paints only the `gap-2` `h2` + description
block of `GoogleConnectCard` (`apps/web/src/apps/GoogleConnectCard.tsx`) from
strict `{titleText, descriptionText, seat}` props, both strings host-resolved via
`t("apps.google.title")` / `t("apps.google.description")` and `seat` an integer
48..=220 from `googleConnectHeaderCopySeat(title, description)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `src/google_connect_header_copy.rs`): 20 pt
per `text-sm` line over 18 conservative code-point columns, plus 8 pt `gap-2`.
Columns derive from the narrowest 262 pt copy column (320 px viewport − 32 pt
`AppsPage` `px-4` − 2 pt section border − 24 pt section `px-3`): 18 columns
allocate 14.6 pt per code point, wider than the 10.5 pt em at 14 px, leaving
margin for wide CJK and emoji glyphs. Both real locales resolve to 128 pt
(6-char title = 1 line, 74/81-char description = 5 lines). Above the 220 pt cap
the host returns `null`, mounts no island and keeps the visible `break-words`
DOM copy. The React host keeps the `<section aria-labelledby="apps-google-heading"
aria-busy data-testid="apps-google-card" class="flex flex-col gap-2 rounded-row
border border-subtle bg-surface px-3 py-3">` framing, the `<h2
id="apps-google-heading" ref={headingRef} tabIndex={-1}>` focus target and
gone-settle fallback, the `retryButtonRef`/`retryRestoreRef` and
`disconnectOpenerRef` focus lifecycle, settled/load/status/busy state, the
`connectingStatus` spinner + `role="status"` lines, `ErrorBanner` and Retry, all
three status branches and scopes list, the connect/reconnect/disconnect buttons,
`GoogleDisconnectDialog`, `api.googleLoginUrl()` / OAuth redirect and all i18n.
It wraps only h2 + p in a `relative flex flex-col gap-2` box with explicit
`height: ${seat}px` and overlays `RuneSurface` in an `aria-hidden="true"
pointer-events-none absolute inset-0` layer; the overlay ends strictly before
the card's `gap-2` status, loading, error and button siblings in every state,
including while `connectingStatus` is visible. No login URL, account email,
scopes or tokens cross the boundary (`parse_props` rejects any extra field).
The `.a11y_hidden()` root has no tab stops and no scroll viewport, paints opaque
`bg_surface` (the host `rounded-row border-subtle` frame stays sole) with no
`center_y()`, uses `text_primary` title and `text_muted` darkened toward
`text_primary` via `opaque_over` for AA >= 4.5:1 on the 14 px description in
both themes, and `clear_color()` is opaque. `--google-connect-header-copy`
previews it natively with the real en strings.
`openchat-memory-prune-copy` paints the `h2` + note `p` + optional weekly
reminder `p` copy block of `MemoryPruneSection`
(`apps/web/src/pages/memory/MemoryPruneSection.tsx`) from strict
`{headingText, noteText, reminderText, seat}` props, all host-resolved via `t()`
(`reminderText` is `reminderDue ? t("memory.prune.reminder") : null`; toggling the
reminder updates props on the SAME `RuneSurface` via `apply_props`). No candidate
rows, prune counts, ids, storage keys or `confirm: true` flags cross the boundary.
The React host keeps the `<section data-testid="memory-prune">` frame, the
always-mounted `sr-only` `role="status" aria-live="polite" tabIndex={-1}
data-testid="memory-prune-status"` parked focus region (never covered), the
Preview/Apply buttons and apply panel with warning and confirm/cancel, the
result/empty/showing lines, the scrollable candidate `<table>` region, the
focus-settle effects, all `scopedStorage` reminder logic and all i18n. The host
wraps only the copy block in a `relative
min-h-[var(--memory-prune-copy-seat)]` box whose CSS var is updated every render,
and overlays `RuneSurface` in an `aria-hidden="true" pointer-events-none
absolute inset-x-0 top-0 h-[var(--memory-prune-copy-seat)]` layer, stopping
strictly before the `mt-2` buttons and the status focus park. `seat` comes from
`memoryPruneCopySeat(heading, note, reminder)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `src/memory_prune_copy.rs`): 20 pt per
`text-sm` line at 18 conservative code-point columns for the narrowest 262 pt
column (320 px viewport − 32 pt `MemoryPage` `px-4` − 2 pt section border − 24 pt
`p-3`), `mt-1` (4 pt) before the note and `mt-2` (8 pt) before the optional
reminder; floored at 24 pt, capped at 460 pt (`null` above cap → no island,
visible `break-words` DOM copy). Real en/de bounds with reminder are 312 / 432 pt
and both mount. The `.a11y_hidden()` root has no tab stops, no scroll viewport
and paints opaque `bg_app` (the section inherits the page background; the host
`rounded-row border-subtle` frame stays sole) with `text_secondary` heading and
reminder and `text_muted` darkened toward `text_primary` via `opaque_over` for AA
(4.5:1) on the note in both themes; `clear_color()` is opaque.
`.wrap_anywhere()` mirrors host `break-words` for long localized copy.
`--memory-prune-copy` previews it natively with the real en strings.
`openchat-remove-server-dialog-copy` paints the `gap-3` h2 + p copy block of
`RemoveServerDialog` (`apps/web/src/apps/RemoveServerDialog.tsx`) from strict
`{titleText, bodyText, seat}` props: both strings are host-resolved via `t()`
(`apps.remove.title` has the arbitrary-length `serverLabel` interpolated
host-side, so no separate server-name field crosses) and `seat` is an exact
integer 58..=320 from `removeServerDialogCopySeat(titleText, bodyText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`src/remove_server_dialog_copy.rs`): 26 pt per `text-base font-semibold` title
line (`--text-base--line-height` 1.625rem) over 16 conservative code-point
columns, 12 pt `gap-3`, and 20 pt per `text-sm` body line over 18 columns for the
narrowest 254 pt column (320 px viewport − 32 pt fixed inset `p-4` sides −
32 pt card `p-4` − 2 pt border). Real bounds: en 138 pt, de 158 pt, de with a
40-char server name 236 pt. Above the 320 pt cap the host returns `null`, omits
the island and keeps the visible `break-words` DOM copy (`break-words` + card
`max-h-[calc(100dvh-2rem)] overflow-y-auto` scroll fallback), so long server
names never clip. The React host keeps the fixed `alertdialog` overlay with
`aria-modal="true"`, `aria-labelledby="apps-remove-title"`,
`aria-describedby="apps-remove-body"`, `tabIndex={-1}`, `dialogRef` and
`data-testid="apps-remove-dialog"`, Cancel focus on open, Escape handler,
`removing` focus park, Tab wrap over enabled buttons, scrollable card classes,
`ErrorBanner`, Cancel + `apps-remove-confirm` buttons, `onCancel`/`onConfirm`
and all i18n. The host wraps only h2 + p in a `relative flex flex-col gap-3` div
with explicit `height: ${seat}px` and overlays `RuneSurface` in an
`aria-hidden="true" pointer-events-none absolute inset-0` layer that stops
before the error banner and action row, so no control or focus ring is covered.
The `.a11y_hidden()` root has no tab stops and no scroll viewport, paints opaque
`bg_elevated` with no island border (the host `border-subtle` stays sole), uses
`text_primary` title and `text_secondary` body (both AA on `bg_elevated` in both
themes), and `clear_color()` is opaque. `--remove-server-dialog-copy` previews
it natively with the real en strings.
`openchat-dictation-consent-copy` paints the `text-lg font-bold` heading and the
`py-4` base-16 body of the on-device speech-model consent dialog
(`apps/web/src/dictation/DictationFeedback.tsx`) from strict
`{titleText, bodyText, seat}` props: both strings are host-resolved via `t()`
(`dictation.download.body` interpolates `formatBytes(STT_MODEL_TOTAL_BYTES)`
host-side, so no bytes, progress, audio or credentials cross the boundary), and
`seat` is an integer 86..=320 from `dictationConsentCopySeat(titleText, bodyText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`src/dictation_consent_copy.rs`): 28 pt per `text-lg` title line (`--text-lg--line-height`
1.75rem) over 16 conservative code-point columns, 32 pt `py-4` vertical padding,
and 26 pt per base-16 body line (`--text-base--line-height` 1.625rem) over 15
columns for the narrowest 245 pt `.modal-box` content column (320 px viewport ×
daisyUI `width: 91.6667%` = 293.3 px − 48 pt `padding: 1.5rem`; `.modal` has
`padding: 0`). Above 320 pt the host returns `null`, omits `RuneSurface` and
keeps the visible `break-words` DOM copy. The React host keeps the native
`<dialog open>` / `.modal` / `.modal-box` shell (`aria-label`, top-layer
semantics, rounded corners, box-shadow), `modal-action` (with its own
`margin-top: 1.5rem`) and its Download / Use server STT / Cancel buttons, the
path row, progress, busy/notice/error lines and all i18n. Its `relative`
seat wrapper holds an `aria-hidden="true" pointer-events-none absolute inset-0`
overlay that stops strictly before `modal-action`, so no choice button loses
focus or pointer hits. The root is `.a11y_hidden()` with no tab stops or scroll
viewport, paints opaque `bg_app` matching `.modal-box` (`--color-base-100`) with
`text_primary` title and body (both AA in both themes), and repaints no border
or shadow; `clear_color()` is opaque. `--dictation-consent-copy` previews it
natively with the real en strings (218 pt seat).
`openchat-tools-review-copy` paints the flex-col `gap-2` `h3` + `p` review copy
of `ToolReview` (`apps/web/src/apps/ToolReview.tsx`) from strict
`{headingText, bodyText, seat}` props: both strings are host-resolved via `t()`
(`apps.tools.reviewTitle` and `apps.tools.removedBody` or
`apps.tools.reviewBody`, with the `onlyRemoved` variant selected host-side). The
React host keeps the `<section aria-labelledby={headingID}
data-testid="apps-tools-review">` framing, the `useId()` target (host h3 stays
the sole accessible heading), the `break-words` DOM copy, conditional
`DiffGroup` lists, the pending `<ul>` (`apps-tools-pending`) with per-tool
`data-tool-control="approve:<name>"` buttons and bulk `approve-all:` button,
`busyAny` disabling, `onApprove`, `ToolDiff` / `McpToolPolicy` data and i18n.
Only the copy block sits in a `relative flex flex-col gap-2` wrapper with
explicit `height: ${seat}px`; `RuneSurface` mounts in an `aria-hidden="true"
pointer-events-none absolute inset-0` overlay that stops strictly before the
`gap-2` diff groups and approval buttons. No tool name, diff set or approval
event crosses the boundary (`parse_props` rejects extra fields), and one
`RuneSurface` instance receives updated props via `apply_props` on locale or
variant changes. `seat` comes from `toolsReviewCopySeat(headingText, bodyText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`tools_review_copy.rs`): 20 pt per `text-sm` line over 18 conservative
code-point columns for heading and body plus 8 pt section `gap-2`, floored at
48 pt and capped at 280 pt. Columns derive from the narrowest 236 pt copy
column (320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt `ServerList` `<li>`
border − 24 pt `li px-3` − 2 pt review section border − 24 pt review `px-3`):
18 columns allocate 13.1 pt per code point at 14 px `text-sm` (10.5 pt em).
All real en/de review and removed-only variants fit under the cap (en review
188 pt, de review 208 pt, de removed 148 pt, en removed 128 pt); above 280 pt
the host returns `null`, mounts no island and keeps the visible `break-words`
DOM copy. The `.a11y_hidden()` root has no tab stops or scroll viewport, paints
opaque `bg_app` matching the host section with no island border (the host
`rounded-row border-subtle` stays sole), uses `text_primary` heading and
`text_secondary` body (both WCAG AA on `bg_app` in light and dark themes), and
`clear_color()` is opaque. `--tools-review-copy` previews it natively with the
real en strings.
`openchat-google-disconnect-dialog-copy` paints the `text-base font-semibold`
h2 and `text-sm text-secondary` body of the Google disconnect confirmation
(`apps/web/src/apps/GoogleDisconnectDialog.tsx`) from strict
`{titleText, bodyText, seat}` props: both strings are host-resolved via `t()`
(`apps.google.disconnectTitle` and `apps.google.disconnectBody`), and `seat` is
an integer 58..=320 from `googleDisconnectDialogCopySeat(titleText, bodyText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`src/google_disconnect_dialog_copy.rs`): 26 pt per `text-base` title line
(`--text-base--line-height` 1.625rem) over 16 conservative code-point columns,
12 pt `gap-3`, and 20 pt per `text-sm` body line over 18 columns for the
narrowest 254 pt dialog copy column (320 px viewport − 32 pt overlay
`max(1rem, env(safe-area-inset-*))` sides − 2 pt card `border-subtle` − 32 pt
card `p-4`). Both real locales fit under the cap (en 224 pt, de 238 pt); above
320 pt the host returns `null`, omits `RuneSurface` and keeps the visible
`break-words` DOM copy in the scrollable card. The React host keeps the sole
`role="alertdialog" aria-modal="true" aria-labelledby="apps-google-disconnect-title"
aria-describedby="apps-google-disconnect-body" tabIndex={-1}` overlay, the
`rounded-card border border-subtle bg-elevated p-4` scrollable card, `cancelRef`
focus on open, Escape handler (ignored while removing), `dialogRef` focus park,
Tab wrap, `ErrorBanner`, Cancel / `apps-google-disconnect-confirm` buttons,
token revocation and all i18n. Only the h2 + p sit in a `relative` seat
wrapper with explicit `height: ${seat}px`; `RuneSurface` mounts only when
`seat !== null` inside an `aria-hidden="true" pointer-events-none absolute
inset-0` overlay that stops strictly before the error banner and action row.
No Google account email, OAuth URL, token or dialog event crosses the boundary.
The `.a11y_hidden()` root and both text nodes have no tab stops or scroll
viewport, paint opaque `bg_elevated` matching the card with no island border
(the host `border-subtle` stays sole), use `text_primary` title and
`text_secondary` body (both WCAG AA on `bg_elevated` in light and dark themes),
and `clear_color()` is opaque. `--google-disconnect-dialog-copy` previews it
natively with the real en strings (224 pt seat).
`openchat-chat-files-delete-dialog-copy` paints the `text-base font-semibold`
`h3` + `mt-2 text-sm text-muted` `p` confirmation copy of `ChatFiles`
(`apps/web/src/chat/ChatFiles.tsx`) from strict `{titleText, bodyText, seat}`
props: both strings are host-resolved via `t()` (`files.deleteTitle` and
`files.deleteBody` with the arbitrary `pendingDelete.displayName` interpolated
host-side, so no session id, file name, file path, download URL, ids, events or
callbacks cross the boundary), and `seat` is an integer 58..=320 from
`chatFilesDeleteDialogCopySeat(titleText, bodyText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `src/chat_files_delete_dialog_copy.rs`):
26 pt per `text-base font-semibold` title line (`--text-base--line-height`
1.625rem) over 16 conservative code-point columns, 8 pt `mt-2`, and 20 pt per
`text-sm` body line over 18 columns for the narrowest 245 pt `.modal-box` copy
column (320 px viewport × daisyUI `width: 91.6667%` = 293.3 px − 48 pt daisyUI
`padding: 1.5rem`; `.modal` has `padding: 0` and `max-w-sm` = 384 px does not
clamp at 320 px). Real bounds with a 20-char file name: en 160 pt, de 180 pt
(both mount). Above the 320 pt cap the host returns `null`, mounts no island
and keeps the visible `break-words` host DOM copy (daisyUI `.modal-box` scrolls).
The React host keeps the `.modal modal-open outline-none` `alertdialog`
(`aria-modal="true"`, `aria-labelledby="chat-file-delete-title"`,
`aria-describedby="chat-file-delete-body"`), the `.modal-box.max-w-sm` shell
(rounded corners, box-shadow, top-layer containment), `onDialogKeyDown` Escape
+ Tab trap including the disabled-button focus park, `cancelDelete` /
`confirmDelete` with `invokerRef` / `invokerFileRef` focus restoration,
`autoFocus` Cancel and Confirm in `modal-action`, `deleting` / `deleteFailed`
state, `ErrorBanner`, quota bar, the file `<ul>` with download `<a>` / Delete
buttons and all i18n. It wraps only h3 + p in a `relative` box sized to the
exact seat and overlays `RuneSurface` in an `aria-hidden="true"
pointer-events-none absolute inset-0` layer that stops strictly before
`modal-action` (its own `margin-top: 1.5rem`), so no button loses focus or
pointer hits. The `.a11y_hidden()` root has no tab stops or scroll viewport,
paints opaque `bg_app` matching `.modal-box` (`--color-base-100`) with no
island border or shadow, uses `text_primary` title and `text_muted` darkened
toward `text_primary` in 5% steps for AA (>= 4.5:1) on the 14 px body in both
themes, and `clear_color()` is opaque. `--chat-files-delete-dialog-copy`
previews it natively with the real en strings and a 20-char file name.
`openchat-add-server-created-copy` paints only the single post-create status
paragraph of `AddServerCreatedPhase` (`apps/web/src/apps/AddServerCreatedPhase.tsx`)
from strict `{bodyText, seat}` props: `bodyText` is host-resolved via `t()`
(`apps.add.created` or `apps.add.createdActive`, with `created.status` resolved
host-side), and `seat` is an integer 20..=160 from
`addServerCreatedCopySeat(bodyText)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `src/add_server_created_copy.rs`): 20 pt per `text-sm` line over
18 conservative code-point columns for the narrowest 254 pt card column (320 px
viewport − 32 pt fixed inset `p-4` sides − 32 pt card `p-4` − 2 pt card
`border-subtle`; 14.1 pt per column > 10.5 pt em at 14 px). Real bounds: en
active 20 pt, en disabled 60 pt, de active 40 pt, de disabled 80 pt. Above the
160 pt cap the host returns `null`, mounts no island and keeps the visible
`break-words` DOM copy (the card scrolls via
`max-h-[calc(100dvh-2rem)] overflow-y-auto`). The React host keeps the
`<h3 ref={headingRef} tabIndex={-1}>` with arbitrary `created.name` and its
mount focus effect completely uncovered, the `role="status" aria-live="polite"
data-testid="apps-add-test-ready"` live region, the tools `<div>` with its
`<ul>`/badges and unavailable/loading/failed/empty branches, the test `<h4>` +
`testBody` + `apps-add-test` button + `ErrorBanner`s, `apps-add-done`,
`onTest`/`onClose` and all i18n. Only the status `<p>` sits in a `relative`
wrapper below the heading with `--add-server-created-copy-seat` updated every
render; `RuneSurface` mounts in an `aria-hidden="true" pointer-events-none
absolute inset-x-0 top-0 h-[var(--add-server-created-copy-seat)]` overlay that
stops strictly before `apps-add-test-ready` and all tools/test/Done controls.
No server name, id, status enum, tool list or callback crosses the boundary
(`parse_props` rejects extra fields), and one island instance receives updated
props via `apply_props` on status/locale changes. The `.a11y_hidden()` root has
no tab stops or scroll viewport, paints opaque `bg_elevated` with no island
border (the host card's `border-subtle` stays sole), uses `text_secondary` ink
(AA in both themes), is left- and top-aligned with no `center_y()`, and
`clear_color()` is opaque. `--add-server-created-copy` previews it natively
with the real en disabled-status copy.
`openchat-companion-activity-header-copy` paints the `h3` + optional scope `p`
copy of `CompanionActivityControl`'s open popover
(`apps/web/src/companion/CompanionActivityControl.tsx`) from strict
`{headingText, scopeText, seat}` props: `headingText` is
`t("companion.activity.title")`, `scopeText` is ALWAYS present as a string or
`null` — host-resolved from `t("companion.activity.scoped", {name})` or
`t("companion.activity.workspace", {name})` with `companion.displayName`
interpolated host-side, or `null` when there is no scope note — and `seat` is an
integer 20..=220 from `companionActivityHeaderCopySeat(headingText, scopeText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`src/companion_activity_header_copy.rs`): 20 pt per `text-sm font-semibold`
heading line over 18 conservative code-point columns, no vertical margin, plus
17 pt per `text-xs text-muted` scope line over 22 columns when present. Columns
derive from the narrowest 232 pt left-column width (popover
`max-w-[calc(100vw_-_2rem)]` = 288 px at 320 px viewport − 24 pt `p-3` − 8 pt
`gap-2` − 24 pt close button; `pointer-coarse:min-h-11` raises height only).
Real bounds with an 80-code-point name: en workspace 139 pt, de workspace
156 pt, scoped 105 pt, no-scope 20 pt (all mount); above 220 pt the host
returns `null`, mounts no island and keeps the visible `break-words` DOM copy.
The React host keeps the trigger button (`companion-header-activity`,
`aria-describedby={hintID}` when unavailable), the `role="dialog"
aria-modal="false" aria-labelledby={headingID}` popover with `panelRef` focus on
open, outside-pointerdown and `Escape` close with `triggerRef` focus restore,
the right-hand close button (`companion-activity-close`), the `mt-2
min-h-0 overflow-y-auto` `ActivityList` scroll region, the `sr-only`
unavailable hint, `useCompanionActivity`, `scopeCompanionJobs` and all i18n. No
companion id, job rows, session ids or separate display-name field crosses the
boundary (`parse_props` rejects missing `scopeText` or any extra field), and one
`RuneSurface` instance receives updated props via `apply_props` on scope,
display-name or locale changes. Only the left `div.min-w-0` gets `relative
min-h-[var(--companion-activity-header-copy-seat)]` and an `aria-hidden="true"
pointer-events-none absolute start-0 top-0 h-[var(...)] w-full` overlay, so
neither `gap-2`, the close button's focus ring nor the `ActivityList` region is
covered. The `.a11y_hidden()` root has no tab stops or scroll viewport, paints
opaque `bg_surface` (no island border; the host `border-subtle` stays sole),
uses `text_primary` heading and `text_muted` darkened toward `text_primary` via
`opaque_over` for AA >= 4.5:1 on the scope line in both themes, and
`clear_color()` is opaque. `--companion-activity-header-copy` previews it
natively with the real en strings.

`openchat-memory-settings-copy` paints the `h4` + `p` honesty-rule copy of
`MemorySettings` (`apps/web/src/settings/MemorySettings.tsx`) from strict
`{headingText, descriptionText, seat}` props: both strings are host-resolved via
`t()` (`settings.memoryHeading` and `settings.memoryDescription`), and no
preference value, BFF status, announcement or error crosses the boundary. The
React host keeps the `<div data-testid="memory-settings" class="mt-6">` frame,
the always-mounted `role="status" aria-live="polite"
data-testid="memory-settings-status"` (`min-h-5`) region, the loading /
`memory-settings-unsupported` / `role="alert"` error + retry branches, the
`memory-settings-shared` toggle `<input>` + `<label>`, `memorySaveFailed` alert,
`settings.memorySharedHint`, the `/memory` archive `<Link
data-testid="memory-settings-archive">`, `useMemorySettings()` and all i18n. It
mounts in both `AgentsSettings` and `RuneAgentsPage`, which share one narrowest
288 pt column, and wraps only the copy in a `relative
min-h-[var(--memory-settings-copy-seat)]` box with an `aria-hidden="true"
pointer-events-none absolute inset-x-0 top-0
h-[var(--memory-settings-copy-seat)]` overlay that stops strictly before the
live status region and the toggle/label/hint/link. `seat` comes from
`memorySettingsCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `memory_settings_copy.rs`): 20 pt per
`text-sm font-medium` heading line over 22 conservative code-point columns, 4 pt
`mt-1`, and 17 pt per `text-xs text-muted` description line over 28 columns,
floored at 41 pt and capped at 220 pt. Both real en and de strings yield 92 pt
(4 description lines in each locale); above 220 pt the host returns `null`,
mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_primary` heading and AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque. `--memory-settings-copy`
previews it natively with the real en strings.

`openchat-rules-editor-header-copy` paints the `h4` + honesty-rule `p` copy of
`RulesEditor` (`apps/web/src/settings/RulesEditor.tsx`) from strict
`{headingText, hintText, seat}` props: both strings are host-resolved via `t()`
(`settings.rules` and `settings.rulesHint`), and no rule rows, modes, delete
state, callbacks, ids or events cross the boundary. The React host keeps the
`<div ref={rootRef} data-testid="rules-editor" class="mt-4">` frame, the
`<h4 ref={headingRef} tabIndex={-1} class="text-sm font-medium outline-none">`
fallback focus target, the `mt-1` `/apps` `<Link>` with its `min-h-11` touch
target, the `rules-status` live region, the unsupported / loading / empty
branches, the rule list with `settings.ruleDeleteBody`, `RuleForm`, the
`headingRef` focus-settle / displaced-focus lifecycle and all i18n. Only the
copy block sits in a `relative
min-h-[var(--rules-editor-header-copy-seat)]` wrapper with an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--rules-editor-header-copy-seat)]` overlay that stops strictly before the
`mt-1` `/apps` link and its focus ring. `seat` comes from
`rulesEditorHeaderCopySeat(headingText, hintText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `rules_editor_header_copy.rs`): 20 pt per
`text-sm font-medium` heading line over 18 conservative code-point columns, 4 pt
`mt-1`, and 17 pt per `text-xs` hint line over 28 columns for the narrowest
288 pt settings column, floored at 41 pt and capped at 260 pt. Real en (12 / 182
chars → 1 / 7 lines = 143 pt) and de (13 / 235 chars → 1 / 9 lines = 177 pt)
both mount; above 260 pt the host returns `null`, mounts no island and keeps the
visible `break-words` DOM copy. The `.a11y_hidden()` root has no tab stops or
scroll viewport, paints opaque `bg_app` with `text_primary` heading and
AA-darkened `text_muted` hint (`opaque_over(muted.alpha(0.60), text_primary)` in
light; raw muted already clears 4.5:1 in dark), and `clear_color()` is opaque.
The host h4 is `outline-none`, so `headingRef` focus-settle after a rule delete
still lands on the host heading under the canvas without removing a visible
focus indicator (same precedent as `email-card-copy`). `--rules-editor-header-copy`
previews it natively with the real en strings.

`openchat-worktrees-note-copy` paints the standalone `p role="note"
data-testid="worktrees-note"` callout of `WorktreesPage`
(`apps/web/src/worktrees/WorktreesPage.tsx`) from strict `{noteText, seat}`
props, where `noteText` is host-resolved `t("worktrees.note")` (no directory,
branch, project id or remove event crosses the boundary). The React host keeps
the scroll column and `max-w-3xl px-4 py-6` wrapper, the `<header>` (`h1
ref={headingRef} tabIndex={-1}` + `worktrees.description`), `worktrees.project`,
the `role="status"` loading strip, `ErrorBanner` + Retry, `worktrees-empty`, the
`<section aria-labelledby="worktrees-list-heading">` rows with `<code>`
directory/branch and Remove buttons, `worktrees-notice`, `RemoveWorktreeDialog`,
the create `<form>`, `finishRemoveFocus`, BFF handling and all i18n. Only the
callout sits in a `relative` wrapper with CSS var `--worktrees-note-copy-seat`
and a host `min-h-[calc(var(--worktrees-note-copy-seat)+2px)]`; the
`aria-hidden="true" pointer-events-none absolute inset-x-[1px] top-[1px]
h-[var(--worktrees-note-copy-seat)]` overlay leaves the 1 px host
`rounded-row border-subtle` sole and covers `py-2` plus the wrapped lines
without painting over the bottom border. `seat` comes from
`worktreesNoteCopySeat(noteText)` (mirrored by `MIN_SEAT`/`MAX_SEAT`/
`host_seat` in `worktrees_note_copy.rs`): 20 pt per `text-sm` line over 18
conservative code-point columns for the narrowest 262 pt text column (320 px
viewport − 32 pt parent `px-4` − 2 pt `border-subtle` − 24 pt `px-3`), plus
16 pt `py-2`, floored at 36 pt and capped at 320 pt. Real en (131 chars → 8
lines = 176 pt) and de (166 chars → 10 lines = 216 pt) both mount; above 320 pt
the host returns `null`, omits the canvas and keeps the visible `break-words`
DOM note. The `.a11y_hidden()` root has no tab stops or scroll viewport, paints
opaque `bg_surface` with `radius_sm() - 1.0` = 7 pt (8 pt `rounded-row` inset
1 px) and `text_secondary` ink (WCAG AA in both themes), and `clear_color()` is
opaque. `--worktrees-note-copy` previews it natively with the real en strings.
`openchat-pets-settings-header-copy` paints the `h2` (a `tabIndex={-1}`
`outline-none` programmatic focus target) + `p` description header of
`PetsSettings` (`apps/web/src/settings/PetsSettings.tsx`) from strict
`{headingText, descriptionText, seat}` props, where both strings are
host-resolved `t("pets.title")` / `t("pets.description")` (no pet records,
sprite URLs, upload state or callbacks cross the boundary). The React host
keeps the `flex flex-col gap-6` `data-testid="settings-pets"` frame,
`useHeadingFocus()`, `<PetUpload />` (file input and button), `<PetCreation />`,
the presets section with `pet-preset-row` radios, `PetRow` rows,
`pets-loading` / `pets-empty` / `pets.activeHint`, `PetEditDialog`, `usePets()`
BFF round trips and all i18n. Only the header copy sits in a `relative` wrapper
with CSS var `--pets-settings-header-copy-seat` and an `aria-hidden="true"
pointer-events-none absolute inset-x-0 top-0
h-[var(--pets-settings-header-copy-seat)]` overlay that stops strictly before
the `gap-6` and the `<PetUpload />` button/file input. `seat` comes from
`petsSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `pets_settings_header_copy.rs`): 30 pt per
`text-xl font-semibold` heading line (`--text-xl--line-height` 1.875rem) over
14 conservative code-point columns, 4 pt `mt-1`, and 20 pt per `text-sm`
description line over 18 columns for the narrowest 288 pt settings column,
floored at 54 pt and capped at 240 pt. Both real en and de strings yield 154 pt
(1 heading line + 6 description lines in each locale); above 240 pt the host
returns `null`, mounts no island and keeps the visible `break-words` DOM copy.
The `.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_primary` heading and AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--pets-settings-header-copy` previews it natively with the real en strings.

`openchat-tasks-server-note-copy` paints the standalone `p role="note"
data-testid="tasks-server-note"` callout of `TasksPage`
(`apps/web/src/tasks/TasksPage.tsx`) from strict `{noteText, seat}` props, where
`noteText` is host-resolved `t("tasks.serverNote")` (no job/schedule id, cron
string, prompt or callback crosses the boundary). The React host keeps the
scroll column and `max-w-3xl px-4 py-6` wrapper, the `<header>` (`tasks.title`
+ `tasks.description`), `tasks-loading`, `ErrorBanner` + Retry +
`DiagnosticsLink`, `ScheduleList`, `tasks-activity-section` with `ActivityList`,
the 30 s silent poll, `stale` handling, waiting-approval cross-reference and all
i18n. Only the callout sits in a `relative` wrapper with CSS var
`--tasks-server-note-copy-seat` and a host
`min-h-[calc(var(--tasks-server-note-copy-seat)+2px)]`; the
`aria-hidden="true" pointer-events-none absolute inset-x-[1px] top-[1px]
h-[var(--tasks-server-note-copy-seat)]` overlay leaves the 1 px host
`rounded-row border-subtle` sole and covers `py-2` plus the wrapped lines
without painting over the bottom border, stopping above the `gap-5` status
sections. `seat` comes from `tasksServerNoteCopySeat(noteText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `tasks_server_note_copy.rs`): 20 pt per
`text-sm` line over 18 conservative code-point columns for the narrowest 262 pt
text column (320 px viewport − 32 pt parent `px-4` − 2 pt `border-subtle` −
24 pt `px-3`), plus 16 pt `py-2`, floored at 36 pt and capped at 240 pt. Real en
(66 chars → 4 lines = 96 pt) and de (79 chars → 5 lines = 116 pt) both mount;
above 240 pt the host returns `null`, omits the canvas and keeps the visible
`break-words` DOM note. The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints opaque `bg_surface` with `radius_sm() - 1.0` = 7 pt (8 pt
`rounded-row` inset 1 px) and `text_secondary` ink (WCAG AA in both themes),
and `clear_color()` is opaque. `--tasks-server-note-copy` previews it natively
with the real en strings.
`openchat-memory-shared-card-copy` paints the `h2` + two `p` honesty-rule copy
lines of the `data-testid="memory-shared-card"` section in
`MemoryDistinctionCards` (`apps/web/src/pages/memory/MemorySections.tsx`) from
strict `{headingText, bodyText, windowText, seat}` props, where the three
strings are host-resolved via `t("memory.shared.heading" | "memory.shared.body"
| "memory.shared.window")` (no memory facts, audit rows or ids cross the
boundary). The React host keeps the `mt-4 grid gap-3 md:grid-cols-3` grid, all
three `rounded-row border border-subtle p-3` section frames with their
`aria-label`s, the sibling `memory-own-notes-card` and `memory-context-card`
(including `<Link data-testid="memory-context-search">`), `AuditView`,
`OwnNotesSection`, `Th`, `boundRawText`, `statusLabel` and all i18n. Only the
shared card's three copy lines sit in a `relative` section with CSS var
`--memory-shared-card-copy-seat`, `min-h-[calc(var(--memory-shared-card-copy-seat)+26px)]`
(2 px host border + 24 px `p-3`) and an `aria-hidden="true"
pointer-events-none absolute inset-x-[12px] top-[12px]
h-[var(--memory-shared-card-copy-seat)]` overlay aligned with the host `p-3`
text edge; the host `rounded-row border-subtle` border and its 8 pt radius stay
sole and the overlay never reaches the `gap-3` gutter or sibling cards. `seat`
comes from `memorySharedCardCopySeat(headingText, bodyText, windowText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`memory_shared_card_copy.rs`): 20 pt per `text-sm` line over 15 heading / 20
body / 20 window conservative code-point columns for the narrowest 211 pt
column at `md` 768 px (736 − 2·12 gaps = 712 / 3 = 237.33 per card − 2 border
− 24 `p-3` = 211.33, narrower than the 332 pt single-column phone seat), plus
`mt-1` 4 pt and `mt-2` 8 pt, floored at 72 pt and capped at 400 pt. Real en
(13 / 148 / 76 chars → 1 / 8 / 4 lines = 272 pt) and de (22 / 179 / 89 chars
→ 2 / 9 / 5 lines = 332 pt) both mount; above 400 pt the host returns `null`,
omits the canvas and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `radius_sm() - 1.0` = 7 pt, `text_secondary` heading and
AA-darkened `text_muted` body/window inks
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--memory-shared-card-copy` previews it natively with the real en strings.

`openchat-pet-delete-confirm-copy` paints the two-line confirmation copy of
`PetRow` (`apps/web/src/settings/PetRow.tsx`) inside the conditional
`data-testid="pet-delete-confirm"` box from strict `{titleText, bodyText, seat}`
props: both strings are host-resolved via `t()` (`pets.delete.confirmTitle` and
`pets.delete.confirmBody`), and no pet id, pet name, sprite URL or delete
callback crosses the boundary. The React host keeps the `<li
data-testid="pet-row">` frame, active radio + `PetSprite` + `pet.description`,
the `actionsRef` menu with edit/download/`pet-menu-delete`, the `deleteFailed`
`role="alert"` (`pet-delete-error`), `cancelRef` `autoFocus` Cancel button
(`pet-delete-cancel`, focus restored to `actionsRef.current` on cancel), the
`pet-delete-confirm-button` BFF call and all i18n. The island mounts only in
the confirming state, inside the bordered `relative` confirm box with an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[calc(var(--pet-delete-confirm-copy-seat)+8px)]` overlay; because absolute
insets track the padding box, it starts 1 px inside the host
`rounded-row border border-error/40` (which stays sole, no red fill in Rune),
covers the host `p-2` top padding and the copy seat, and stops strictly before
the alert and `mt-2 flex gap-2` action row so focus rings stay untouched.
`seat` comes from `petDeleteConfirmCopySeat(titleText, bodyText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `pet_delete_confirm_copy.rs`): 17 pt per
`text-xs font-medium` title line over 18 conservative code-point columns, 4 pt
`mt-1`, and 17 pt per `text-xs text-muted` body line over 24 columns for the
narrowest 252 pt text column (320 px viewport − 32 pt `SettingsLayout` `px-4` −
2 pt `PetRow` `border` − 16 pt `p-2` − 2 pt `border-error/40` − 16 pt confirm
`p-2`), floored at 38 pt and capped at 220 pt. Real en (16/68 chars → 1/3 lines
= 72 pt) and de (24/91 chars → 2/4 lines = 106 pt) both mount; above 220 pt the
host returns `null`, mounts no island and keeps the visible `break-words` DOM
copy. The `.a11y_hidden()` root has no tab stops or scroll viewport, paints
opaque `bg_surface` with `radius_sm() - 1.0` = 7 pt, `text_primary` title and
AA-darkened `text_muted` body (`opaque_over(muted.alpha(0.60), text_primary)`
in both themes), and `clear_color()` is opaque. `--pet-delete-confirm-copy`
previews it natively with the real en strings.
`openchat-companion-entry-onboarding-card-copy` paints only the `text-sm
font-medium` title and `mt-0.5 text-xs text-muted` body of the
`data-testid="companion-onboarding-card"` inside `CompanionEntry`
(`apps/web/src/companion/CompanionEntry.tsx`), in the
`!loading && !failed && companions.length === 0` branch. Props are strictly
`{titleText, bodyText, seat}` — both strings host-resolved via
`t("companion.onboarding.cardTitle")` and `t("companion.onboarding.cardBody")`,
with no companion ids, display names, statuses or approvals crossing the
boundary. The React host keeps the `<nav aria-label={t("companion.entry.navLabel")}
data-testid="companion-nav" className="px-3 pt-2">` frame, loading/retry
branches, `companion-list` rows, the `mt-2` `companion-onboarding-start` button,
`companion-new`, `companion.entry.capHint`, `CompanionCreateDialog`,
`CompanionOnboarding`, `useCompanions` / `useSessions` /
`usePendingApprovals` and all i18n. The card is `relative` with CSS var
`--companion-entry-onboarding-card-copy-seat`; a copy wrapper reserves
`min-h-[var(--companion-entry-onboarding-card-copy-seat)]` so the `mt-2` start
button stays below the `aria-hidden="true" pointer-events-none absolute
inset-x-0 top-0 h-[calc(var(--companion-entry-onboarding-card-copy-seat)+8px)]`
overlay (padding-box origin, 1 px inside the host border; height adds the
`p-2` top padding so the painted copy aligns exactly with the host text), and
the island mounts/unmounts cleanly with the empty branch. `seat`
comes from `companionEntryOnboardingCardCopySeat(titleText, bodyText)` (mirrored
by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`companion_entry_onboarding_card_copy.rs`): 20 pt per `text-sm` title line over
16 conservative code-point columns, `mt-0.5` 2 pt, and 17 pt per `text-xs` body
line over 17 columns (13.5 pt each ≥ one full-width 13 px glyph advance, so
CJK/emoji body copy cannot be under-seated), on the narrowest 230 pt column (`SessionSidebar.tsx`'s
`w-[340px] max-w-[85vw]` → `min(340, 0.85·320) = 272 pt` at 320 px viewport −
24 pt nav `px-3` − 2 pt `border-subtle` − 16 pt `p-2`), floored at 39 pt and
capped at 240 pt. Real en (19 / 89 chars → 2 / 6 lines = 144 pt) and de (29 /
109 chars → 2 / 7 lines = 161 pt) both mount; above 240 pt the host returns
`null`, omits the canvas and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_surface` with `radius_sm() - 1.0` = 7 pt (8 pt `rounded-row` inset 1 px),
`text_primary` title and AA-darkened `text_muted` body, and `clear_color()` is
opaque. `--companion-entry-onboarding-card-copy` previews it natively with the
real en strings.
`openchat-models-settings-header-copy` paints only the `text-xl font-semibold`
h2 and `mt-1 text-sm text-muted` description of the
`data-testid="settings-models"` sub-view (`apps/web/src/settings/ModelsSettings.tsx`).
Props are strictly `{headingText, descriptionText, seat}` — both strings
host-resolved via `t("settings.navModels")` and
`t("settings.modelsDescription")`, with no model ids, provider names, context
limits, defaults or callbacks crossing the boundary. The React host keeps the
`flex flex-col gap-6` frame, the `useHeadingFocus()` lifecycle (the h2
`tabIndex={-1} outline-none` focus target is also the retry fallback),
`models-status` `role="status" aria-live="polite"`, the loading /
`role="alert"` + `models-retry` branch, the browser default `<select>` + hint,
`settings.hostDefault` h3 / hint / unavailable, provider groups and model rows,
`useModelsSettings()` BFF round trips and all i18n. The `relative` header
wrapper reserves `min-h-[var(--models-settings-header-copy-seat)]` so the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--models-settings-header-copy-seat)]` overlay stops strictly before the
`gap-6` / `models-status` live region. `seat` comes from
`modelsSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `models_settings_header_copy.rs`): 30 pt
per `text-xl` heading line over 14 conservative code-point columns (20.57
pt/col ≥ one full-width 20 px glyph advance), 4 pt `mt-1`, and 20 pt per
`text-sm` description line over 20 columns (14.40 pt/col ≥ one full-width 14 px
glyph advance), on the narrowest 288 pt settings column, floored at 54 pt and
capped at 240 pt. Real en (6 / 98 chars → 1 / 5 lines = 134 pt) and de (7 /
106 chars → 1 / 6 lines = 154 pt) both mount; above 240 pt the host returns
`null`, mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_primary` heading and AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)`), and `clear_color()` is opaque.
`--models-settings-header-copy` previews it natively with the real en strings.

`openchat-data-settings-header-copy` paints the `h2` (a `tabIndex={-1}`
`outline-none` programmatic focus target) + `p` description header of
`DataSettings` (`apps/web/src/settings/DataSettings.tsx`) from strict
`{headingText, descriptionText, seat}` props, where both strings are host-resolved
`t("settings.navData")` / `t("settings.dataDescription")` (no chat titles, export
payloads, deletion state or callbacks cross the boundary). The React host keeps
the `flex flex-col gap-6` `data-testid="settings-data"` frame,
`useHeadingFocus()`, the `data-status` `role="status" aria-live="polite"` /
`role="alert"` region, the loading / `data-retry` error branch,
`settings.dataEmpty`, the export buttons and `settings.dataNote`,
`<DataDeletionSection />` (Wave-10 island), `useDataSettings()` BFF round trips
and all i18n. Only the header copy sits in a `relative` wrapper with CSS var
`--data-settings-header-copy-seat` and an `aria-hidden="true"
pointer-events-none absolute inset-x-0 top-0
h-[var(--data-settings-header-copy-seat)]` overlay that stops strictly before
the `gap-6` and `data-status` live region. `seat` comes from
`dataSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `data_settings_header_copy.rs`): 30 pt per
`text-xl font-semibold` heading line (`--text-xl--line-height` 1.875rem) over
14 conservative code-point columns, 4 pt `mt-1`, and 20 pt per `text-sm`
description line over 20 columns for the narrowest 288 pt settings column,
floored at 54 pt and capped at 240 pt. Real en (4 / 36 chars → 1 / 2 lines =
74 pt) and de (5 / 48 chars → 1 / 3 lines = 94 pt) both mount; above 240 pt the
host returns `null`, mounts no island and keeps the visible `break-words` DOM
copy. The `.a11y_hidden()` root has no tab stops or scroll viewport, paints
opaque `bg_app` with `text_primary` heading and AA-darkened `text_muted`
description (`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted
already clears 4.5:1 in dark), and `clear_color()` is opaque.
`--data-settings-header-copy` previews it natively with the real en strings.
`openchat-notifications-settings-header-copy` paints only the `text-sm
font-semibold text-secondary outline-none` `h2` (a `tabIndex={-1}` programmatic
focus target) and `mt-1 text-sm text-secondary` description of
`data-testid="notifications-settings"` inside `NotificationsSettings`
(`apps/web/src/settings/NotificationsSettings.tsx`). Props are strictly
`{headingText, descriptionText, seat}` — both strings host-resolved via
`t("notifications.title")` and `t("notifications.description")`, with no push
endpoints, permission state or VAPID details crossing the boundary. The React
host keeps the `<section aria-label={t("notifications.title")}
data-testid="notifications-settings">` frame, `useHeadingFocus()`, the
`notifications-unsupported` branch, the master `notifications-master` `<Switch>`
and category switches (`turns`, `automations`, `permissions`) with `aria-*`,
busy/disabled state, `notifications-denied`, `notifications-error` /
`notifications-retry`, `notifications.backgroundHint`, `usePushSettings()` and
all i18n. The header wrapper is `relative` with
`min-h-[var(--notifications-settings-header-copy-seat)]`; the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--notifications-settings-header-copy-seat)]` overlay stops strictly
before the `mt-4` unsupported/controls branches, so every `role="switch"` stays
interactive. `seat` comes from `notificationsSettingsHeaderCopySeat(headingText,
descriptionText)` (mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`notifications_settings_header_copy.rs`): 20 pt per `text-sm` heading line over
20 conservative code-point columns (14.40 pt/col ≥ one full-width 14 px glyph
advance), `mt-1` 4 pt, and 20 pt per `text-sm` description line over 20 columns,
on the narrowest 288 pt settings column (`SettingsLayout` `px-4` at 320 px
viewport), floored at 44 pt and capped at 240 pt. Real en (13 / 47 chars → 1 / 3
lines = 84 pt) and de (18 / 64 chars → 1 / 4 lines = 104 pt) both mount; above
240 pt the host returns `null`, omits the canvas and keeps the visible
`break-words` DOM copy. The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints opaque `bg_app` with `text_secondary` inks (AA in both themes:
6.58:1 light, 7.96:1 dark; no darkening needed), and `clear_color()` is opaque.
`--notifications-settings-header-copy` previews it natively with the real en
strings.

`openchat-agents-browser-default-hint-copy` paints only the standalone `text-xs
text-muted` browser-default hint `<p>` of `AgentsSettings`
(`apps/web/src/settings/AgentsSettings.tsx`) from strict `{hintText, seat}`
props: `hintText` is host-resolved via `t("settings.agentsBrowserDefaultHint")`,
and no agent id, agent name, browser-default state or callback crosses the
boundary. The React host keeps the `<div data-testid="settings-agents"
class="flex flex-col gap-6">` frame, `useHeadingFocus(location.hash === "")`,
the `#custom-rules` deep-link effect, the `agents-status` live region, the
loading / `agents-retry` error branch, the agent rows with `agent-set-default`,
`agent-clear-default`, the `/approvals` `<Link>`, the Personalization section
(`MemorySettings` W11 island, `AgentInstructionsEditor`, `RulesEditor` W12
island), `useAgentsSettings()` and all i18n. Only the hint `<p>` sits in a
`relative min-h-[var(--agents-browser-default-hint-copy-seat)]` wrapper with an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--agents-browser-default-hint-copy-seat)]` overlay, so the 24 pt `gap-6`
on both sides keeps it clear of the clear-default button and the approvals link,
and the sibling islands are never covered. `seat` comes from
`agentsBrowserDefaultHintCopySeat(hintText)` (mirrored by `MIN_SEAT`/`MAX_SEAT`/
`host_seat` in `agents_browser_default_hint_copy.rs`): 17 pt per `text-xs` line
over 22 conservative code-point columns (13.09 pt/col ≥ one full-width 13 px
glyph advance on the narrowest 288 pt settings column; not the earlier 28-column
W12 number), floored at 17 pt and capped at 160 pt. Real en (79 / 22 = 4 lines =
68 pt) and de (90 / 22 = 5 lines = 85 pt) both mount; above 160 pt the host
returns `null`, omits the canvas and keeps the visible `break-words` DOM hint.
The `.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--agents-browser-default-hint-copy` previews it natively with the real en
strings.

`openchat-accounts-settings-header-copy` paints only the `text-sm
font-semibold text-secondary outline-none` h2 (`tabIndex={-1}` programmatic
focus target) and the `mt-1 text-sm text-secondary` description p of
`AccountsSettings` (`apps/web/src/settings/AccountsSettings.tsx`) inside an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0` overlay on a
`relative` header wrapper with matching `min-h`. Props are strictly
`{headingText, descriptionText, seat}` — both strings host-resolved via `t()`
(`accounts.title` and `accounts.description`), with no emails, roles, invite
URLs, credentials or callbacks crossing the boundary. The React host keeps the
`<section aria-label={t("accounts.title")} data-testid="accounts-settings">`
frame, `useHeadingFocus()`, the immediate `AccountsInviteCard` sibling island
(bearer one-time invite URL, never covered or intercepted),
`accounts-forbidden` / `accounts-loading` / `accounts-loadFailed` +
`accounts-retry`, account rows with `account-toggle-${email}` role select /
disable buttons and the confirm-disable flow, `useAccountsSettings()` BFF round
trips and all i18n. `seat` comes from
`accountsSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `accounts_settings_header_copy.rs`): 20 pt
per `text-sm` line at 20 conservative code-point columns for both heading and
description (14.40 pt/col ≥ one full-width 14 px glyph advance) on the narrowest
288 pt settings column, plus `mt-1` 4 pt, floored at 44 pt and capped at 240 pt.
Real en (8 / 56 chars → 1 / 3 lines = 84 pt) and de (6 / 67 chars → 1 / 4 lines
= 104 pt) both mount; above 240 pt the host returns `null`, omits the canvas
and keeps the visible `break-words` DOM copy. The `.a11y_hidden()` root has no
tab stops or scroll viewport, paints opaque `bg_app` with `text_secondary` on
both lines (AA in both themes: 6.42:1 light, 8.63:1 dark), and `clear_color()`
is opaque. `--accounts-settings-header-copy` previews it natively with the real
en strings.
`openchat-pet-creation-header-copy` paints the `h3` + `p` copy block inside
`PetCreation` (`apps/web/src/settings/PetCreation.tsx`) from strict
`{headingText, descriptionText, seat}` props, where both strings are
host-resolved `t("pets.creation.title")` / `t("pets.creation.description")` (no
session ids, creation ids, file names, sprite URLs or callbacks cross the
boundary). The React host keeps the `<section
aria-label={t("pets.creation.title")} data-testid="pet-creation">` frame, the
`mt-2` button row with `pet-creation-start`, `pet-creation-error` `role="alert"`,
the conditional `pet-creation-pending` card (`pets.creation.sessionHint`,
`pet-creation-open` `<Link>`, `pet-creation-name` `<input>`,
`pet-creation-import` / `pet-creation-dismiss` buttons and their alerts),
`pet-creation-imported` `role="status"`, `usePetCreation()` BFF round trips and
all i18n. Only the copy block sits in a `relative` wrapper with CSS var
`--pet-creation-header-copy-seat` and an `aria-hidden="true"
pointer-events-none absolute inset-x-0 top-0
h-[var(--pet-creation-header-copy-seat)]` overlay that stops strictly before the
`mt-2` `pet-creation-start` button and its `min-h-11` touch target. `seat` comes
from `petCreationHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `pet_creation_header_copy.rs`): 20 pt per
`text-sm font-semibold` heading line (`--text-sm--line-height` 1.25rem) over 20
conservative code-point columns (14.40 pt/col ≥ one full-width 14 px glyph
advance), 4 pt `mt-1`, and 20 pt per `text-sm` description line over 20 columns
for the narrowest 288 pt settings column, floored at 44 pt and capped at 260 pt.
Real en (25/118 chars → 2/6 lines = 164 pt) and de (29/121 chars → 2/7 lines =
184 pt) both mount; above 260 pt the host returns `null`, mounts no island and
keeps the visible `break-words` DOM copy. The `.a11y_hidden()` root has no tab
stops or scroll viewport, paints opaque `bg_app` with `text_secondary` heading
(WCAG AA in both themes) and AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque. `--pet-creation-header-copy`
previews it natively with the real en strings.
`openchat-library-page-header-copy` paints only the `text-lg font-semibold` `h1`
and `text-sm text-muted` description `p` of the `<header>` in `LibraryPage`
(`apps/web/src/artifacts/LibraryPage.tsx`) from strict
`{headingText, descriptionText, seat}` props, where both strings are host-resolved
`t("library.title")` / `t("library.description")` (no artifact ids, titles, URLs,
sizes or dates cross the boundary). Unlike `ImagesPage`, this `<header>` has no
sibling button or link, and the `h1` has no `id` / `aria-labelledby` pointing at
it: its dual ref callback is a `tabIndex={-1} outline-none` programmatic focus
target for arrival, pin-settle and retry focus, so the bounded header promotion
is justified. The React host keeps the `library-scroll` container with
`useScrollRestoration`, the `useRestoreFocus` / `useHeadingFocus` /
`usePinSettleFocus` lifecycle landing on the host `h1`, the `library-status`
live region, loading / `library-retry`, `LibrarySkeleton` / `LibraryError` /
`LibraryEmpty` and their `<Link>`s, `ArtifactSection` rows, `ImageGallery`,
`useArtifacts()` and all i18n. The `<header>` becomes `relative` with
`min-h-[var(--library-page-header-copy-seat)]` when mounted, carrying an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--library-page-header-copy-seat)]` overlay that stops strictly before the
`gap-5` and `library-status`. `seat` comes from
`libraryPageHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `library_page_header_copy.rs`): 28 pt per
`text-lg` heading line (`--text-lg--line-height` 1.75rem) over 16 conservative
code-point columns (18.00 pt/col ≥ one full-width 18 px glyph advance), 4 pt
`gap-1`, and 20 pt per `text-sm` description line over 20 columns (14.40 pt/col
≥ one full-width 14 px glyph advance) on the narrowest 288 pt column, floored at
52 pt and capped at 240 pt. Real en (7 / 63 chars → 1 / 4 lines = 112 pt) and de
(10 / 69 chars → 1 / 4 lines = 112 pt) both mount; above 240 pt the host returns
`null`, mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque `bg_app`
with `text_primary` heading (WCAG AA in both themes) and AA-darkened `text_muted`
description (`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted
already clears 4.5:1 in dark), and `clear_color()` is opaque.
`--library-page-header-copy` previews it natively with the real en strings.

`openchat-data-settings-note-copy` paints only the standalone `text-xs text-muted`
export note `<p>` of `DataSettings` (`apps/web/src/settings/DataSettings.tsx`)
inside a `relative` wrapper with CSS var `--data-settings-note-copy-seat` and an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--data-settings-note-copy-seat)]` overlay. Props are strictly
`{noteText, seat}` — `noteText` host-resolved via `t("settings.dataNote")`, with
no chat titles, export payloads or callbacks crossing the boundary. The React
host keeps the `<div data-testid="settings-data" class="flex flex-col gap-6">`
frame, `useHeadingFocus()`, the Wave-13 `data-settings-header-copy` island,
`data-status` live region, loading / `data-retry` branch, `data-export-all` and
`data-session-row` / `data-export-session` controls, `DataDeletionSection`
(Wave-10 island), `useDataSettings()` and all i18n. The 24 pt `gap-6` on both
sides keeps the overlay clear of the export controls above and the red deletion
section below. `seat` comes from `dataSettingsNoteCopySeat(noteText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `data_settings_note_copy.rs`): 17 pt per
`text-xs` line over 22 conservative code-point columns (13.09 pt/col ≥ one
full-width 13 px glyph advance on the narrowest 288 pt settings column; not the
earlier 28-column W12 number), floored at 17 pt and capped at 160 pt. Real en
(93 / 22 = 5 lines = 85 pt) and de (111 / 22 = 6 lines = 102 pt) both mount;
above 160 pt the host returns `null`, omits the canvas and keeps the visible
`break-words` DOM note. The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints opaque `bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--data-settings-note-copy` previews it natively with the real en string.
`openchat-connectors-settings-header-copy` paints only the `text-xl font-semibold`
h2 and `mt-1 text-sm text-muted` description of the
`data-testid="settings-connectors"` sub-view
(`apps/web/src/settings/ConnectorsSettings.tsx`). Props are strictly
`{headingText, descriptionText, seat}` — both strings host-resolved via
`t("settings.navConnectors")` and `t("settings.connectorsDescription")`, with no
server names, MCP statuses or URLs crossing the boundary. The React host keeps
the `flex flex-col gap-6` frame, `useHeadingFocus()`, `useSettleFocus([status])`,
the `connectors-status` `role="status" aria-live="polite"` region, the loading /
`role="alert"` + `connectors-retry` branch, `apps.unavailable` /
`apps.noServers`, the `connector-row` list with status badges, the `/apps`
`<Link>` (retry falls back to the heading), `api.apps()` round trips and all
i18n. The `h2` (`tabIndex={-1} outline-none`) stays host-owned as the
programmatic focus and retry fallback target. The `relative` header wrapper
reserves `min-h-[var(--connectors-settings-header-copy-seat)]` so the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--connectors-settings-header-copy-seat)]` overlay stops strictly before
the `gap-6` / `connectors-status` live region. `seat` comes from
`connectorsSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `connectors_settings_header_copy.rs`): 30 pt
per `text-xl` heading line over 14 conservative code-point columns (20.57
pt/col ≥ one full-width 20 px glyph advance), 4 pt `mt-1`, and 20 pt per
`text-sm` description line over 20 columns (14.40 pt/col ≥ one full-width 14 px
glyph advance), on the narrowest 288 pt settings column, floored at 54 pt and
capped at 240 pt. Real en (10 / 69 chars → 1 / 4 lines = 114 pt) and de (11 /
82 chars → 1 / 5 lines = 134 pt) both mount; above 240 pt the host returns
`null`, mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_primary` heading and AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--connectors-settings-header-copy` previews it natively with the real en
strings.

`openchat-agents-settings-header-copy` paints only the `text-xl font-semibold`
h2 (`tabIndex={-1} outline-none` programmatic focus target, also the retry
fallback) and `mt-1 text-sm text-muted` description of `AgentsSettings`
(`apps/web/src/settings/AgentsSettings.tsx`). Props are strictly
`{headingText, descriptionText, seat}` — both strings host-resolved via
`t("settings.navAgents")` and `t("settings.agentsDescription")`, with no agent
ids, names, browser-default state or callbacks crossing the boundary. The React
host keeps the `flex flex-col gap-6` `data-testid="settings-agents"` frame,
`useHeadingFocus(location.hash === "")`, the `#custom-rules` deep-link effect,
the `agents-status` `role="status" aria-live="polite"` region, the loading /
`role="alert"` + `agents-retry` branch, the `agent-row` list and
`agent-set-default` / `agent-clear-default` buttons, the separate Wave-13
`agents-browser-default-hint-copy` island, the `/approvals` `<Link>`, the
Personalization section (`MemorySettings`, `AgentInstructionsEditor`,
`RulesEditor`), `useAgentsSettings()` and all i18n. Only the header copy sits in
a `relative` wrapper with CSS var `--agents-settings-header-copy-seat` and an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--agents-settings-header-copy-seat)]` overlay that stops strictly before
the `gap-6` and `agents-status` live region. `seat` comes from
`agentsSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `agents_settings_header_copy.rs`): 30 pt
per `text-xl` heading line over 14 conservative code-point columns (20.57
pt/col ≥ one full-width 20 px glyph advance), 4 pt `mt-1`, and 20 pt per
`text-sm` description line over 20 columns (14.40 pt/col ≥ one full-width 14 px
glyph advance), on the narrowest 288 pt settings column, floored at 54 pt and
capped at 240 pt. Real en (6 / 64 chars → 1 / 4 lines = 114 pt) and de (7 / 61
chars → 1 / 4 lines = 114 pt) both mount; above 240 pt the host returns `null`,
mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_primary` heading and AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)`), and `clear_color()` is opaque.
`--agents-settings-header-copy` previews it natively with the real en strings.
`openchat-appearance-settings-header-copy` paints the `h2` + `p` copy block
inside `AppearanceSettings` (`apps/web/src/settings/AppearanceSettings.tsx`)
from strict `{headingText, descriptionText, seat}` props, where both strings are
host-resolved `t("settings.navAppearance")` / `t("settings.appearanceDescription")`
(no theme, locale, motion preference or callbacks cross the boundary). The React
host keeps the `<div className="flex flex-col gap-6"
data-testid="settings-appearance">` frame, the `useHeadingFocus()` lifecycle,
the three `<section aria-labelledby={...}>` blocks with `useId()` ids and
`ChoiceGroup` radio chips (`labelledBy` / `describedBy`), the `HINT`
descriptions, `theme-current` / `language-current` / `motion-hint` /
`motion-current` live values, `AppearancePreview`, `useTheme` / `useMotion` /
`useI18n` and all i18n. Only the copy block sits in a `relative` wrapper with
CSS var `--appearance-settings-header-copy-seat` and an `aria-hidden="true"
pointer-events-none absolute inset-x-0 top-0
h-[var(--appearance-settings-header-copy-seat)]` overlay that stops strictly
before the `gap-6` and the `aria-labelledby` sections. `seat` comes from
`appearanceSettingsHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `appearance_settings_header_copy.rs`):
30 pt per `text-xl font-semibold` line (`--text-xl--line-height` 1.875rem) over
14 conservative code-point columns (20.57 pt/col ≥ one full-width 20 px glyph
advance), 4 pt `mt-1`, and 20 pt per `text-sm` line over 20 columns (14.40
pt/col ≥ one full-width 14 px glyph advance) on the narrowest 288 pt settings
column, floored at 54 pt and capped at 240 pt. Real en (10 / 44 chars → 1 / 3
lines = 94 pt) and de (8 / 48 chars → 1 / 3 lines = 94 pt) both mount; above
240 pt the host returns `null`, mounts no island and keeps the visible
`break-words` DOM copy. The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints opaque `bg_app` with `text_primary` heading and AA-darkened
`text_muted` description (`opaque_over(muted.alpha(0.60), text_primary)` in
light; raw muted already clears 4.5:1 in dark), and `clear_color()` is opaque.
`--appearance-settings-header-copy` previews it natively with the real en
strings.

`openchat-models-host-default-copy` paints the `h3` + host-resolved status /
display-label `p` + honesty-rule hint `p` of the `data-testid="host-default"`
section in `ModelsSettings` (`apps/web/src/settings/ModelsSettings.tsx`). Props
are strictly `{headingText, modelText, hintText, seat}` — all three strings are
host-resolved (`t("settings.hostDefault")`, the already-rendered localized
loading / unavailable / unset string or `hostDefault.name` display label, and
`t("settings.hostDefaultHint")`), with no model ids, provider names, context
limits, default flags, credentials or callbacks crossing the boundary. The
React host keeps the `flex flex-col gap-6` `data-testid="settings-models"`
frame, `useHeadingFocus()`, the Wave-13 `models-settings-header-copy` island,
`models-status` `role="status" aria-live="polite"`, the loading /
`role="alert"` + `models-retry` branch, browser-default hint, provider groups
and model rows, the section `aria-label` with both `data-testid="host-default"`
and `data-testid="host-default-model"` as the sole accessible/DOM fallback,
`useModelsSettings()` BFF round trips and all i18n. The `relative` section
reserves `min-h-[var(--models-host-default-copy-seat)]` so the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--models-host-default-copy-seat)]` overlay stays strictly inside the
section (the last `gap-6` child) and never covers the model rows or the W13
header island. `seat` comes from
`modelsHostDefaultCopySeat(headingText, modelText, hintText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `models_host_default_copy.rs`): 20 pt per
`text-sm` heading line over 16 conservative code-point columns (18.00 pt/col ≥
one full-width 14 px glyph advance, extra conservative for arbitrary display
labels), 8 pt `mt-2`, 20 pt per `text-sm` model line over 16 columns, 4 pt
`mt-1`, and 17 pt per `text-xs` hint line over 22 columns (13.09 pt/col ≥ one
full-width 13 px glyph advance), on the narrowest 288 pt settings column,
floored at 69 pt and capped at 240 pt. Real en (18 / 7 / 99 chars → 2 / 1 / 5
lines = 157 pt) and de (24 / 13 / 100 chars → 2 / 1 / 5 lines = 157 pt) both
mount, as do the en/de unavailable labels (197 / 217 pt); above 240 pt the host
returns `null`, mounts no island and keeps the visible `break-words` DOM copy.
Dynamic `modelText` / `seat` changes update through `apply_props` on the same
`RuneSurface` without remount. The `.a11y_hidden()` root has no tab stops or
scroll viewport, paints opaque `bg_app` with `text_secondary` h3/model (WCAG AA
in both themes) and AA-darkened `text_muted` hint
(`opaque_over(muted.alpha(0.60), text_primary)` in light), and `clear_color()`
is opaque. `--models-host-default-copy` previews it natively with the real en
strings.

`openchat-image-gallery-heading-copy` paints only the `mb-2 text-sm font-semibold`
`h2` heading of `ImageGallery` (`apps/web/src/artifacts/ImageGallery.tsx`) from
strict `{headingText, seat}` props: `headingText` is host-resolved via
`t("artifacts.galleryTitle")`, and no artifact ids, titles or signed URLs cross
the boundary. The React host keeps the `<section data-testid="artifact-gallery">`
frame, the `images.length === 0` early return, `focusKey` / `saveFocusArtifact`
opener tracking, the thumbnail `<ul>` grid with BFF-signed `src`,
`referrerPolicy`, `aspect-[4/3]` tiles, `aria-label={t("artifacts.open", { title })}`,
`artifact-gallery-item` / `artifact-gallery-image` testids and all i18n. The
`/images` seat passes `showHeading={false}`, so the island never mounts there.
Only the `h2` sits in a `relative mb-2` heading wrapper with
`min-h-[var(--image-gallery-heading-copy-seat)]` when mounted, carrying an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--image-gallery-heading-copy-seat)]` overlay that stops before `mb-2` and
the first thumbnail link (whose `aria-label` and focus ring stay sole), and
never reaches the `library-view-all-images` link outside the section. `seat`
comes from `imageGalleryHeadingCopySeat(headingText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `image_gallery_heading_copy.rs`): 20 pt per
`text-sm font-semibold` line over 20 conservative code-point columns (14.40
pt/col ≥ one full-width 14 px glyph advance) on the narrowest 288 pt library
column (`LibraryPage`'s `max-w-[768px] px-4` at a 320 px viewport), floored at
20 pt and capped at 120 pt. Real en ("Image gallery") and de ("Bildergalerie")
both resolve to 13 chars → 1 line = 20 pt and mount; above the cap the host
returns `null`, omits the canvas and keeps the visible `break-words` DOM copy.
The `.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_primary` heading (WCAG AA in both themes), and `clear_color()`
is opaque. `--image-gallery-heading-copy` previews it natively with the real en
### `openchat-search-disabled-hint-copy`

`openchat-search-disabled-hint-copy` paints only the conditional `text-xs
text-muted` `search.disabledHint` `<p>` of a disabled `GroupSection` in
`SearchResults` (`apps/web/src/search/SearchResults.tsx`). Props are strictly
`{hintText, seat}`: `hintText` is host-resolved via `t("search.disabledHint")`
(static, no query interpolation) and `seat` is the exact integer from
`searchDisabledHintCopySeat(hintText)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `search_disabled_hint_copy.rs`): 17 pt per `text-xs` line over 22
conservative code-point columns (13.09 pt/col ≥ one full-width 13 px glyph
advance) on the narrowest 288 pt search column (`SearchPage` `max-w-3xl px-4` at
a 320 px viewport → full-width `SearchResults` / `GroupSection`), floored at 17
pt and capped at 160 pt. Real en (62 chars → 3 lines = 51 pt) and de (75 chars
→ 4 lines = 68 pt) both mount; above the cap the host returns `null`, mounts no
island and keeps the visible `break-words` DOM copy. The React host keeps the
`SearchResults` container with `resultsRef`, `onKeyDown` ArrowDown/ArrowUp
navigation over `[data-search-result]`, `aria-busy`, the `role="status"` count
line, idle/error/loading branches and retry button, `GroupSection`
`aria-label`/`h2`/status spans, `HitRow` links and unarchive controls, and all
i18n. Zero, one or several island instances may mount (one per disabled group),
each with its own `relative
min-h-[var(--search-disabled-hint-copy-seat)]` wrapper and
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--search-disabled-hint-copy-seat)]` overlay; the 8 pt `gap-2` above and
below keeps the overlay strictly inside the group gaps and clear of the heading
and hit links. The `.a11y_hidden()` root has no tab stops or scroll viewport,
paints opaque `bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light) and `clear_color()` is
opaque. `--search-disabled-hint-copy` previews it natively with the real en
`openchat-models-browser-default-hint-copy` paints the standalone
`text-xs text-muted` hint `<p>` (`settings.modelsBrowserDefaultHint`, 78/85
chars in en/de: browser-local choice vs. unchanged host default), the last
child of the models-list branch inside `data-testid="settings-models"` in
`ModelsSettings` (`apps/web/src/settings/ModelsSettings.tsx`). Props are
strictly `{hintText, seat}` — host-resolved `t("settings.modelsBrowserDefaultHint")`
plus the exact integer `seat`, with no model ids, provider names, default flags
or callbacks crossing the boundary. The React host keeps the
`flex flex-col gap-6` frame, `useHeadingFocus()`, the Wave-13
`models-settings-header-copy` island, `models-status` `role="status"
aria-live="polite"`, the loading / `models-retry` branch, provider groups and
model rows, `model-set-default` / `model-clear-default` buttons, the Wave-14
`models-host-default-copy` island,
`useModelsSettings()` BFF round trips and all i18n. The `relative` wrapper
reserves `min-h-[var(--models-browser-default-hint-copy-seat)]` only when the
ready-with-models branch renders and the seat is within the cap; the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--models-browser-default-hint-copy-seat)]` overlay stays strictly clear
of the 24 pt `gap-6` on both sides and never covers the clear-default button or
the Wave-14 host-default island. `seat` comes from
`modelsBrowserDefaultHintCopySeat(hintText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `models_browser_default_hint_copy.rs`):
17 pt per `text-xs` line (`--text-xs--line-height` 1.0625rem) over 22
conservative code-point columns (13.09 pt/col ≥ one full-width 13 px glyph
advance) on the narrowest 288 pt settings column, floored at 17 pt and capped
at 160 pt. Real en (78 chars → 4 lines = 68 pt) and de (85 chars → 4 lines =
68 pt) both mount; above 160 pt (or in loading/error/empty states) the host
returns `null`, mounts no island and keeps the visible `break-words` DOM copy.
The `.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with AA-darkened `text_muted` hint
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--models-browser-default-hint-copy` previews it natively with the real en
string.
`openchat-memory-page-header-copy` paints only the `text-xl font-semibold` `h1`
and `text-sm text-muted` description `p` of `MemoryPage`
(`apps/web/src/pages/MemoryPage.tsx`) from strict
`{headingText, descriptionText, seat}` props, where both strings are host-resolved
`t("memory.title")` / `t("memory.description")` (no fact ids, topics, counts,
dates or URLs cross the boundary). The React host keeps the
`mx-auto w-full max-w-[1100px] px-4 py-6` page frame, `MemoryDistinctionCards`
(its own `mt-4` and Wave-10 `memory-shared-card-copy` island), the
`memory-export` link, the deferred `memory-data-notice` + `/settings/data`
`<Link>` seam, `memory-showing` / `memory-jump-announcement` live regions,
loading / error / empty branches, archive search with facts/audit sections,
`useMemoryPage()` and all i18n. The `h1` and `p` sit in a `relative` header
wrapper with `min-h-[var(--memory-page-header-copy-seat)]` when mounted,
carrying an `aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--memory-page-header-copy-seat)]` overlay that stops strictly before the
16 pt `mt-4` gap and `MemoryDistinctionCards`. `seat` comes from
`memoryPageHeaderCopySeat(headingText, descriptionText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `memory_page_header_copy.rs`): 30 pt per
`text-xl` heading line (`--text-xl--line-height` 1.875rem) over 13 conservative
code-point columns (22.15 pt/col ≥ one full-width 21 px glyph advance of
`--text-xl` 1.3125rem — stricter than the 14-column / 20 px settings convention),
4 pt `mt-1`, and 20 pt per `text-sm` description line over 20 columns (14.40
pt/col ≥ one full-width 14 px glyph advance) on the narrowest 288 pt column,
floored at 54 pt and capped at 240 pt. Real en (6 / 60 chars → 1 / 3 lines =
94 pt) and de (10 / 68 chars → 1 / 4 lines = 114 pt) both mount; above 240 pt
the host returns `null`, mounts no island and keeps the visible `break-words`
DOM copy. The `.a11y_hidden()` root has no tab stops or scroll viewport, paints
opaque `bg_app` with `text_primary` heading (WCAG AA in both themes) and
AA-darkened `text_muted` description
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), and `clear_color()` is opaque.
`--memory-page-header-copy` previews it natively with the real en strings.
`openchat-subagent-run-list-heading-copy` paints only the uppercased section
`<h3>` of `SubagentRunList` (`apps/web/src/chat/SubagentRunList.tsx`) from strict
`{headingText, seat}` props: `headingText` is the host-localized,
host-uppercased `t("chat.subagents.sectionLabel")` (JS `toUpperCase()` mirrors
the host h3's CSS `uppercase` transform, exactly as `ShortcutsHelp.tsx:129`
does for `shortcuts-help-group`; en "SUBAGENT RUNS" 13 chars, de
"SUBAGENTEN-LÄUFE" 16 chars — `ä` uppercases to a single `Ä` in both JS and
Rust), with no job ids, titles, durations, session ids or events crossing the
boundary. The React host keeps `<section data-testid="subagent-runs"
aria-labelledby={headingID} class="flex flex-col gap-2">`, `useId()` with the
`id` on the host `<h3>` as the sole accessible label target,
`selectSubagentRuns(jobs, sessions, sessionID)`, the `runs.length === 0` early
return, the dynamic `SubagentRunRow` `<ul>`, `SubagentStatus` / `Transcript`
integration, host `whitespace-nowrap` and all i18n. Only the h3 sits in a
`relative` wrapper with `min-h-[var(--subagent-run-list-heading-copy-seat)]`
when mounted, and an `aria-hidden="true" pointer-events-none absolute inset-x-0
top-0 h-[var(--subagent-run-list-heading-copy-seat)]` overlay that stops before
the 8 pt `gap-2` and the run-row `<ul>`. `seat` comes from
`subagentRunListHeadingCopySeat(headingText)` (mirrored by `MIN_SEAT`/`MAX_SEAT`
and `host_seat` in `subagent_run_list_heading_copy.rs`): 17 pt per `text-xs`
line (`--text-xs--line-height` 1.0625rem) over 22 conservative code-point
columns (13.09 pt/col ≥ one full-width 13 px glyph advance) on the narrowest
288 pt transcript column (`Transcript.tsx:231` `max-w-[768px] px-4` at a
320 px viewport; wider with the session rail open), floored at 17 pt and capped
at 120 pt. Real en and de copy both need 1 line = 17 pt and mount; above the
cap the host returns `null`, mounts no island and keeps the visible
`break-words` DOM copy. The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints opaque `bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), uses `.wrap_anywhere()` and `Align::Start` with no
`center_y()`, and `clear_color()` is opaque. `--subagent-run-list-heading-copy`
previews it natively with the real en strings.
`openchat-server-list-heading-copy` paints only the `h2#apps-servers-heading`
of the `<section aria-labelledby="apps-servers-heading"
class="flex flex-col gap-2">` in `ServerList`
(`apps/web/src/apps/ServerList.tsx`). The `id` stays on the host `<h2>` (the
sole `aria-labelledby` target), never on the `aria-hidden` wrapper, exactly as
in the proven `first_run_header.rs`, `email_card_copy.rs` and
`shortcuts_help_group.rs` precedents, so the section keeps its accessible name
("Servers"). The React host keeps that section and `id`, `ServerList` props,
the `apps.noServers` empty note, `actionFor` / `isUserManaged` helpers,
`ServerRow` buttons and status badges, `server.error` /
`apps.disabledNote` / `apps.hostOwnedNote`, `ServerTools`, `AppsPage`,
`RemoveServerDialog` and all i18n. The `relative` h2 wrapper reserves
`min-h-[var(--server-list-heading-copy-seat)]` while the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--server-list-heading-copy-seat)]` overlay stays strictly above the 8 pt
`gap-2` and the empty note / server `<ul>`. Props are strictly
`{headingText, seat}` — `headingText` is host-resolved `t("apps.servers")` and
`seat` comes from `serverListHeadingCopySeat(headingText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `server_list_heading_copy.rs`): 20 pt per
`text-sm font-semibold` heading line over 20 conservative code-point columns
(14.40 pt/col ≥ one full-width 14 px glyph advance) on the narrowest 288 pt
`/apps` column (`AppsPage`'s `max-w-3xl px-4` at 320 px), floored at 20 pt and
capped at 120 pt. Real en "Servers" (7 chars) and de "Server" (6 chars) both
need 1 line = 20 pt and mount; above 120 pt the host returns `null`, mounts no
island and keeps the visible `break-words` DOM copy. The `.a11y_hidden()` root
has no tab stops or scroll viewport, paints opaque `bg_app` with `text_primary`
heading (WCAG AA in both themes), and `clear_color()` is opaque.
`--server-list-heading-copy` previews it natively with the real en strings.
### `openchat-search-idle-prompt-copy`

`openchat-search-idle-prompt-copy` paints only the idle `py-6 text-sm text-muted`
`search.prompt` `<p>` of `SearchResults`
(`apps/web/src/search/SearchResults.tsx`), mounted exclusively in the
`status === "idle" || query.trim().length === 0` branch. Props are strictly
`{promptText, seat}`: `promptText` is host-resolved `t("search.prompt")` (static,
no query interpolation) and `seat` is the exact integer from
`searchIdlePromptCopySeat(promptText)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `search_idle_prompt_copy.rs`): 24 pt `py-6` top, 20 pt per
`text-sm` line over 20 conservative code-point columns (14.40 pt/col ≥ one
full-width 14 px glyph advance) on the narrowest 288 pt search column
(`SearchPage` `max-w-3xl px-4` at 320 px), plus 24 pt `py-6` bottom; floored at
68 pt (the formula minimum) and capped at 200 pt. The seat includes the 48 pt
vertical padding, and the Rune root mirrors `py-6` with `.pt(24.0)` / `.pb(24.0)`
so the text y-aligns with the host paragraph; in headless tests the root rect
height equals `seat` exactly. Real en (19 chars → 1 line = 68 pt) and de
(26 chars → 2 lines = 88 pt) both mount; above the cap the host returns `null`,
mounts no island and keeps the visible `break-words` DOM copy. The React host
keeps `resultsRef`, `onKeyDown` ArrowDown/ArrowUp navigation over
`[data-search-result]`, `aria-busy`, the `role="status" aria-live="polite"`
count line, error/loading/ready branches, `GroupSection`, `HitRow` links and
unarchive controls, the W15 `search-disabled-hint-copy` island and all i18n.
Only the idle `<p>` sits in a `relative` wrapper with
`min-h-[var(--search-idle-prompt-copy-seat)]` when mounted, and an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--search-idle-prompt-copy-seat)]` overlay that stays clear of the 20 pt
`gap-5` and search `<form>` above. The `.a11y_hidden()` root has no tab stops or
scroll viewport, paints opaque `bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light), uses
`TextStyle::new(14.0, 400.0).lh(20.0)`, `.wrap_anywhere()` and `Align::Start`
with no `center_y()`, and `clear_color()` is opaque.
`--search-idle-prompt-copy` previews it natively with the real en string.
`openchat-tool-policy-write-default-note-copy` paints only the conditional
`text-xs text-muted` write-default note of `ToolPolicyRow`
(`apps/web/src/apps/ToolPolicyRow.tsx`), shown when
`!tool.pending && tool.classification === "write" && tool.mode === "ask"`. The
React host keeps the `data-testid="apps-tool"` `<li>` with `useId()` mode/rule/
runPanel ids, `classificationKey`/`MODE_LABELS`/`RULE_KEYS`, `closeRunForm`
focus restore, the enable toggle, the permission `<select aria-describedby={ruleID}>`,
`tool.description`, dynamic `apps-tool-rule` copy, conditional
`apps.toolReadAskNote` (reserve for W17), `data-testid="apps-tool-run-open"`,
`ToolRunForm` and all i18n. Only the note `<p>` sits in a `relative` wrapper
with `min-h-[var(--tool-policy-write-default-note-copy-seat)]` when mounted, and
an `aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--tool-policy-write-default-note-copy-seat)]` overlay inside the `<li>`
content box (12 pt `px-3` inset from the host border, whose `rounded-row border
border-subtle bg-surface` stays sole). The exact 4 pt `gap-1` above and below
keeps the overlay strictly clear of `apps-tool-rule` and the Run button /
`ToolRunForm`. Props are strictly `{noteText, seat}` — `noteText` is
host-resolved `t("apps.toolWriteDefault")` and `seat` comes from
`toolPolicyWriteDefaultNoteCopySeat(noteText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `tool_policy_write_default_note_copy.rs`):
17 pt per `text-xs` line (`--text-xs--line-height` 1.0625rem) over 18
conservative code-point columns (13.11 pt/col ≥ one full-width 13 px glyph
advance) on the narrowest 236 pt policy-row column (`AppsPage` `px-4` 288 pt −
`ServerRow` 2 pt border − 24 pt `px-3` − `ToolPolicyRow` 2 pt border − 24 pt
`px-3` at a 320 px viewport), floored at 17 pt and capped at 160 pt. Real en
"Write tools ask before acting by default." (41 chars → 3 lines = 51 pt) and
de "Schreibende Werkzeuge fragen standardmäßig vor jeder Ausführung." (64
chars → 4 lines = 68 pt) both mount; above the cap the host returns `null`,
mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, has no `pt`/`pb`
drift, paints opaque `bg_surface` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in both themes), uses
`.wrap_anywhere()` and `Align::Start` with no `center_y()`, and
`clear_color()` is opaque. `--tool-policy-write-default-note-copy` previews it
natively with the real en string.

### `openchat-search-no-sources-copy`

`openchat-search-no-sources-copy` paints only the conditional `text-sm
text-muted` `search.noSources` `<p>` of `SearchPage`
(`apps/web/src/search/SearchPage.tsx`), rendered when
`query.trim().length > 0 && requestable.length === 0`. Props are strictly
`{noteText, seat}`: `noteText` is host-resolved via `t("search.noSources")`
(static, no query interpolation) and `seat` is the exact integer from
`searchNoSourcesCopySeat(noteText)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `search_no_sources_copy.rs`): 20 pt per `text-sm` line over 20
conservative code-point columns (14.40 pt/col ≥ one full-width 14 px glyph
advance) on the narrowest 288 pt search column (`max-w-3xl px-4` at a 320 px
viewport), floored at 20 pt and capped at 160 pt. Real en (38 chars → 2 lines =
40 pt) and de (43 chars → 3 lines = 60 pt) both mount; above the cap the host
returns `null`, mounts no island and keeps the visible `break-words` DOM copy.
The React host keeps the page frame, `role="search"` `<form>` with `autoFocus`
input and `onSearchKeyDown`, the `sr-only` label, `<fieldset>` / `<legend>` and
source checkboxes (`data-testid="search-source-*"`, conditional
`search.webHint`), the `session.unarchiveFailed` `role="alert"`, `resultsRef`
and unarchive wiring, `<SearchResults>` and all i18n (the header and
autoFocus-form deferral stays). The `relative` wrapper reserves
`min-h-[var(--search-no-sources-copy-seat)]` while the
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--search-no-sources-copy-seat)]` overlay stays strictly below the 20 pt
`gap-5` and clear of the source checkbox `<fieldset>`. The `.a11y_hidden()`
root has no tab stops or scroll viewport, paints opaque `bg_app` with
AA-darkened `text_muted` ink (`opaque_over(muted.alpha(0.60), text_primary)` in
light) and `clear_color()` is opaque. `--search-no-sources-copy` previews it
natively with the real en string.
`openchat-tool-inventory-empty-copy` paints only the static empty-inventory
`<p className="text-sm text-muted">` of `ToolInventory`
(`apps/web/src/apps/ToolInventory.tsx`) when `detail.tools.length === 0`. The
React host keeps `ToolInventory`'s props and `runViewFor` fingerprint check,
the `sr-only` `<h3>` and `data-tool-control="refresh:"` button, `ToolReview`
diff and pending approvals, `apps-tools-list` with every `ToolPolicyRow`,
`ServerTools.tsx` (399 lines, untouched), `ServerList.tsx` and all i18n. No
server name, tool name, fingerprint, diff or callback crosses the boundary.
Only the `<p>` sits in a `relative` wrapper with
`min-h-[var(--tool-inventory-empty-copy-seat)]` when mounted, and an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--tool-inventory-empty-copy-seat)]` overlay that stays clear of the
refresh button / `ToolReview` above and the tools `<ul>` below via the 8 pt
`gap-2` on both sides. Props are strictly `{emptyText, seat}` — `emptyText` is
host-resolved `t("apps.tools.empty")` and `seat` comes from
`toolInventoryEmptyCopySeat(emptyText)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `tool_inventory_empty_copy.rs`): 20 pt per `text-sm` line over
18 conservative code-point columns (14.56 pt/col ≥ one full-width 14 px glyph
advance) on the narrowest 262 pt tools-panel column (`AppsPage`'s `px-4` at
320 px − 2 pt `ServerRow` `border` − 24 pt `ServerRow` `px-3`), floored at
20 pt and capped at 160 pt. Real en (39 chars) and de (49 chars) both need
3 lines = 60 pt and mount; above the cap the host returns `null`, mounts no
island and keeps the visible `break-words` DOM copy. The `.a11y_hidden()` root
has no tab stops or scroll viewport, paints opaque `bg_surface` matching the
`ServerRow` `<li>` (not `bg_app`) with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in both themes), uses
`.wrap_anywhere()` and `Align::Start` with no `center_y()`, and `clear_color()`
is opaque. `--tool-inventory-empty-copy` previews it natively with the real en
strings.
`openchat-shared-chat-readonly-note-copy` paints only the standalone
`text-xs text-muted` read-only note `<p>` of `SharedChatPage`
(`apps/web/src/pages/SharedChatPage.tsx`) — a bounded static paragraph exception
to the page-shell deferral (cf. `library-page-header-copy`). The React host
keeps the `useParams` share token and `client.sharedChat(token)` effect, the
`State` union, `attempt` retry, `title` / `document.title`,
`Intl.DateTimeFormat` expiry date, the loading / `shared-chat-loading`,
unknown/failed / `shared-chat-unavailable` branches with the `share.retry`
button, the ready `shared-chat` frame, the `header` with its dynamic `<h1>`,
the dynamic `shared-chat-expiry` note, `border-b` and the `shared-message-*`
`<ol>` with `<Markdown>`, plus all i18n. The note sits in a `relative` wrapper
carrying `mt-1` and `min-h-[var(--shared-chat-readonly-note-copy-seat)]` when
mounted, with an `aria-hidden="true" pointer-events-none absolute inset-x-0
top-0 h-[var(--shared-chat-readonly-note-copy-seat)]` overlay that starts 4 pt
below the expiry line and stops 16 pt above the header border. Props are
strictly `{noteText, seat}` — `noteText` is host-resolved `t("share.readOnly")`
(no share token, signed URL, title, expiry date or message text crosses the
boundary), and `seat` comes from `sharedChatReadonlyNoteCopySeat(noteText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`shared_chat_readonly_note_copy.rs`): 17 pt per `text-xs` line
(`--text-xs--line-height` 1.0625rem) over 22 conservative code-point columns
(13.09 pt/col ≥ one full-width 13 px glyph advance) on the narrowest 288 pt
column (`max-w-[768px] px-4` at 320 px, `py-10` vertical only), floored at 17 pt
and capped at 160 pt. Real en (72 chars → 4 lines = 68 pt) and de (91 chars →
5 lines = 85 pt) both mount; above 160 pt (or in loading/unknown/failed
branches) the host returns `null`, mounts no island and keeps the visible
`break-words` DOM copy. The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints opaque `bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), uses `.wrap_anywhere()` and `Align::Start` with no
`center_y()`, and `clear_color()` is opaque.
`--shared-chat-readonly-note-copy` previews it natively with the real en string.
`openchat-subagent-status-heading-copy` paints only the `<h2
class="text-sm font-semibold">` of `SubagentStatusPanel`
(`apps/web/src/chat/SubagentStatusPanel.tsx`) from strict `{headingText, seat}`
props: `headingText` is host-resolved `t("chat.subagents.heading")` (en
"Running subagents" 17 chars, de "Laufende Subagenten" 19 chars), with no job
ids, child session ids, titles, statuses or events crossing the boundary. The
React host keeps `<div data-testid="subagent-status-content" class="flex
flex-col gap-2">`, that `<h2>` with its visible `break-words` fallback, all
state and focus maps (`stopRefs` / `confirmRefs` / `cancelRefs` / `noticeRef` /
`pendingFocus`), `stopRun`, spinner, `ErrorBanner` + retry, stale notice,
`role="status"` notice, empty state, dynamic rows/buttons and all i18n. The
separate `SubagentStatus.tsx` keeps the `role="dialog"` shell (`aria-label`,
focus-on-open, Escape, outside-click close and the `overflow-y-auto` scroll
viewport) untouched; the `aria-hidden` overlay sits on a `relative` wrapper
inside that scrolling content, so it scrolls with the heading and creates no
second viewport. `seat` comes from `subagentStatusHeadingCopySeat(headingText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`subagent_status_heading_copy.rs`): 20 pt per `text-sm font-semibold` line
(`--text-sm--line-height` 1.25rem) over 18 conservative code-point columns
(14.56 pt/col ≥ one full-width 14 px glyph advance) on the narrowest 262 pt
popover column (`SubagentStatus.tsx:89` `w-80
max-w-[calc(100vw_-_2rem)] ... border border-subtle bg-elevated p-3` at a
320 px viewport: 288 − 2 border − 24 `p-3`), floored at 20 pt and capped at
120 pt. Real en copy needs 1 line = 20 pt and de 2 conservative lines = 40 pt
(real German glyph advance fits one line; the `min-h` reserve is deliberate);
both mount, and above the cap the host returns `null`, mounts no island and
keeps the visible `break-words` DOM heading. The `.a11y_hidden()` root has no
tab stops or scroll viewport, paints opaque `bg_elevated` (matching the
popover, not `bg_app`) with `text_primary` heading (WCAG AA in both themes:
17.83:1 light, 13.45:1 dark), uses `.wrap_anywhere()` and `Align::Start` with
no `center_y()`, and `clear_color()` is opaque.
`--subagent-status-heading-copy` previews it natively with the real en strings.
`openchat-apps-no-skills-copy` paints only the static empty-skills note `<p
class="text-sm text-muted">` of `SkillList`
(`apps/web/src/apps/SkillList.tsx`) when `skills.length === 0`. The React host
keeps `<section aria-labelledby="apps-skills-heading" class="flex flex-col
gap-2">`, its `<h2 id="apps-skills-heading">`, the skills `<ul>` with
`data-testid="apps-skill"` and dynamic `skill.description`, the existing
`openchat-skill-auto-badge` island (non-empty branch only),
`title={t("apps.autoHint")}`, and all i18n. No skill ids, names, descriptions
or autoinvoke flags cross the boundary. Only the `<p>` sits in a `relative`
wrapper with `min-h-[var(--apps-no-skills-copy-seat)]` when mounted, and an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--apps-no-skills-copy-seat)]` overlay that starts 8 pt below the host
`<h2>` via `gap-2` and stops before that gap and heading. Props are strictly
`{emptyText, seat}` — `emptyText` is host-resolved `t("apps.noSkills")` and
`seat` comes from `appsNoSkillsCopySeat(emptyText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT` and `host_seat` in `apps_no_skills_copy.rs`): 20 pt per
`text-sm` line over 20 conservative code-point columns (14.40 pt/col ≥ one
full-width 14 px glyph advance) on the narrowest 288 pt skills-section column
(`AppsPage`'s `px-4` at 320 px, full width through `AppsPage`'s `serversRef`
column and `SkillList`), floored at 20 pt and capped at 160 pt. Real en (24 chars) and de
(31 chars) both need 2 lines = 40 pt and mount; above the cap the host returns
`null`, mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(0.60), text_primary)` in light) and `clear_color()` is
opaque. `--apps-no-skills-copy` previews it natively with the real en string.

`openchat-tasks-activity-description-copy` paints only the `mt-1 text-sm
text-muted` description `<p>` of the activity section in `TasksPage`
(`apps/web/src/tasks/TasksPage.tsx`) inside a `relative mt-1
min-h-[var(--tasks-activity-description-copy-seat)]` wrapper with an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--tasks-activity-description-copy-seat)]` overlay. Props are strictly
`{descriptionText, seat}` — `descriptionText` host-resolved via
`t("tasks.activity.description")`, with no job ids, sessions, schedules or
callbacks crossing the boundary. The React host keeps the poll interval /
`load` / `readyRef` / `stale`, `ErrorBanner`, `DiagnosticsLink`, retry button,
the Wave-14 `tasks-server-note-copy` island, `ScheduleList`, the `<section
aria-labelledby="tasks-activity-heading" data-testid="tasks-activity-section">`
frame with its `<h2 id="tasks-activity-heading">`, dynamic `ActivityList` and
all i18n. The `mt-1` (4 pt) above and `mt-2` (8 pt) below keep the overlay
strictly clear of the host heading and the `ActivityList` rows and controls.
`seat` comes from `tasksActivityDescriptionCopySeat(descriptionText)` (mirrored
by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
`tasks_activity_description_copy.rs`): 20 pt per `text-sm` line over 20
conservative code-point columns (14.40 pt/col ≥ one full-width 14 px glyph
advance on the narrowest 288 pt tasks column), floored at 20 pt and capped at
160 pt. Real en (53 / 20 = 3 lines = 60 pt) and de (67 / 20 = 4 lines = 80 pt)
both mount; above 160 pt the host returns `null`, omits the canvas and keeps
the visible `break-words` DOM description. The `.a11y_hidden()` root has no tab
stops or scroll viewport, paints opaque `bg_app` with AA-darkened `text_muted`
ink (`opaque_over(muted.alpha(0.60), text_primary)` in light; raw muted already
clears 4.5:1 in dark), uses `.wrap_anywhere()` and `Align::Start` with no
`center_y()`, and `clear_color()` is opaque.
`--tasks-activity-description-copy` previews it natively with the real en string.
`openchat-shared-chat-unknown-body-copy` paints only the `text-sm
text-secondary` unknown-link body `<p>` of `SharedChatPage`
(`apps/web/src/pages/SharedChatPage.tsx`), in the `state.kind === "unknown"`
branch (404 `ApiError` or missing `token` param) — a bounded static paragraph
exception to the page-shell deferral (cf. `shared-chat-readonly-note-copy`).
The React host keeps the `useParams` token and `client.sharedChat(token)`
effect, the `State` union, `attempt` retry, `title` / `document.title`,
`Intl.DateTimeFormat` expiry date, the loading / `shared-chat-loading`,
unknown/failed / `shared-chat-unavailable` frame with `share.unknownTitle` and
the `share.retry` button, the ready `shared-chat` frame with its `<h1>`,
`shared-chat-expiry`, W16 read-only note island, `<ol>` of `shared-message-*`
`<Markdown>` messages, and all i18n. The body sits in a `relative` wrapper
carrying `mt-2` and `min-h-[var(--shared-chat-unknown-body-copy-seat)]` when
mounted, with an `aria-hidden="true" pointer-events-none absolute inset-x-0
top-0 h-[var(--shared-chat-unknown-body-copy-seat)]` overlay that starts 8 pt
below the `<h1>` and stops 40 pt above the frame edge. It is mutually
exclusive with the W16 ready-branch note island and with the failed-branch
retry button. Props are strictly `{bodyText, seat}` — `bodyText` is
host-resolved `t("share.unknownBody")` (no share token, signed URL, title,
expiry date or message text crosses the boundary), and `seat` comes from
`sharedChatUnknownBodyCopySeat(bodyText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `shared_chat_unknown_body_copy.rs`): 20 pt
per `text-sm` line (`--text-sm--line-height` 1.25rem) over 20 conservative
code-point columns (14.40 pt/col ≥ one full-width 14 px glyph advance) on the
narrowest 288 pt column (`max-w-[768px] px-4` at 320 px, `py-10` vertical only),
floored at 20 pt and capped at 160 pt. Real en (61 chars → 4 lines = 80 pt) and
de (88 chars → 5 lines = 100 pt) both mount; above the cap the host returns
`null`, mounts no island and keeps the visible `break-words` DOM body. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with `text_secondary` ink (WCAG AA directly in both themes: 6.42:1
light, 8.63:1 dark), uses `.wrap_anywhere()` and `Align::Start` with no
`center_y()`, and `clear_color()` is opaque.
`--shared-chat-unknown-body-copy` previews it natively with the real en string.
`openchat-apps-unavailable-copy` paints only the standalone
`text-sm text-muted` unavailable `<p>` of `AppsPage`
(`apps/web/src/apps/AppsPage.tsx`) when `data && !data.available` — the single
allowed island in that 357-line host (the `apps.addUnsupported` and
`apps.description` blocks remain host DOM alternates). The React host keeps the
outer `gap-5` column, `<header>` with `headingRef` `<h1>` and `apps.description`,
`apps-add-open`, `apps.addUnsupported`, `ErrorBanner`, `DiagnosticsLink`,
`apps-notice` live region, `apps-loading` spinner, error/retry branch,
`load`/`runAction`/`retry`, `alive`, `serversRef`, focus-restore refs,
`openAdd`/`closeAdd`, `openRemove`/`cancelRemove`/`confirmRemove`,
`GoogleConnectCard`, `EmailCard`, `ServerList`, `SkillList`, both dialogs and
all i18n. No capability flags, server data, notice text or callbacks cross the
boundary. The `<p>` sits in a `relative` wrapper carrying
`min-h-[var(--apps-unavailable-copy-seat)]` when mounted, with an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--apps-unavailable-copy-seat)]` overlay that stays 20 pt below the
`apps-notice` live region (the `gap-5` above) and has `apps-add-open` absent in
this branch. Props are strictly `{noteText, seat}` — `noteText` is host-resolved
`t("apps.unavailable")` and `seat` comes from `appsUnavailableCopySeat(noteText)`
(mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` in
`apps_unavailable_copy.rs`): 20 pt per `text-sm` line over 20 conservative
code-point columns (14.40 pt/col ≥ one full-width 14 px glyph advance) on the
narrowest 288 pt full-width column (`max-w-3xl px-4` at a 320 px viewport),
floored at 20 pt and capped at 160 pt. Real en (42 chars) and de (49 chars)
both need 3 lines = 60 pt and mount; above the cap the host returns `null`,
mounts no island and keeps the visible `break-words` DOM copy. The
`.a11y_hidden()` root has no tab stops or scroll viewport, paints opaque
`bg_app` with AA-darkened `text_muted` ink (`opaque_over(muted.alpha(0.60),
text_primary)` in light; raw muted already clears 4.5:1 in dark), uses
`.wrap_anywhere()` and `Align::Start` with no `center_y()`, and `clear_color()`
is opaque. `--apps-unavailable-copy` previews it natively with the real en
string.
`openchat-tool-policy-read-ask-note-copy` paints only the conditional
`text-xs text-muted` read-ask note of `ToolPolicyRow`
(`apps/web/src/apps/ToolPolicyRow.tsx`), shown when
`!tool.pending && tool.classification === "read" && tool.mode === "ask"`. This
condition is mutually exclusive with the W16 `openchat-tool-policy-write-default-note-copy`
(`classification === "write"`), so at most one of the two note overlays mounts
per row. The React host keeps the `data-testid="apps-tool"` `<li>` with
`useId()` mode/rule/runPanel ids, `classificationKey`/`MODE_LABELS`/`RULE_KEYS`,
`closeRunForm` focus restore, the enable toggle, the permission `<select
aria-describedby={ruleID}>`, `tool.description`, dynamic `apps-tool-rule` copy,
the W16 `apps.toolWriteDefault` island, `data-testid="apps-tool-run-open"`,
`ToolRunForm` and all i18n. Only the note `<p>` sits in a `relative` wrapper
with `min-h-[var(--tool-policy-read-ask-note-copy-seat)]` when mounted, and an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--tool-policy-read-ask-note-copy-seat)]` overlay inside the `<li>`
content box (12 pt `px-3` inset from the host border, whose `rounded-row border
border-subtle bg-surface` stays sole). The exact 4 pt `gap-1` above and below
keeps the overlay strictly clear of `apps-tool-rule` and the Run button /
`ToolRunForm`. Props are strictly `{noteText, seat}` — `noteText` is
host-resolved `t("apps.toolReadAskNote")` and `seat` comes from
`toolPolicyReadAskNoteCopySeat(noteText)` (mirrored by
`MIN_SEAT`/`MAX_SEAT`/`host_seat` in `tool_policy_read_ask_note_copy.rs`):
17 pt per `text-xs` line (`--text-xs--line-height` 1.0625rem) over 18
conservative code-point columns (13.11 pt/col ≥ one full-width 13 px glyph
advance) on the narrowest 236 pt policy-row column (`AppsPage` `px-4` 288 pt −
`ServerRow` 2 pt border − 24 pt `px-3` − `ToolPolicyRow` 2 pt border − 24 pt
`px-3` at a 320 px viewport), floored at 17 pt and capped at 160 pt. Real en
"A read tool set to ask still needs approval before it runs." (59 chars →
4 lines = 68 pt) and de "Ein lesendes Werkzeug mit „Erst fragen“ braucht vor
jeder Ausführung eine Freigabe." (83 chars → 5 lines = 85 pt) both mount;
above the cap the host returns `null`, mounts no island and keeps the visible
`break-words` DOM copy. The `.a11y_hidden()` root has no tab stops or scroll
viewport, has no `pt`/`pb` drift, paints opaque `bg_surface` with AA-darkened
`text_muted` ink (`opaque_over(muted.alpha(0.60), text_primary)` in both
themes), uses `.wrap_anywhere()` and `Align::Start` with no `center_y()`, and
`clear_color()` is opaque. `--tool-policy-read-ask-note-copy` previews it
natively with the real en string.

### `openchat-settings-nav-group-label-copy`

`openchat-settings-nav-group-label-copy` paints only the host-uppercased static
`<h2>` text of each non-empty group from the 6 `SETTINGS_GROUPS` in
`apps/web/src/settings/sections.ts` in `SettingsNav`
(`apps/web/src/settings/SettingsNav.tsx`), in both the desktop sidebar mount
(`SettingsLayout.tsx`, `bg-app`) and the mobile drawer mount
(`SettingsIndexDrawer.tsx`, `bg-sidebar`). Strict props are `{labelText, seat}`:
`labelText` is host-resolved `t(group.label).toUpperCase()` (the host `uppercase`
class remains idempotently on the `<h2>`), and `seat` comes from
`settingsNavGroupLabelCopySeat(labelText)` (mirrored by `MIN_SEAT`/`MAX_SEAT` and
`host_seat` in `settings_nav_group_label_copy.rs`): 17 pt per `text-xs
font-medium uppercase tracking-wide` line (`--text-xs--line-height` 1.0625rem,
`TextStyle::new(13.0, 500.0).lh(17.0).tracking(0.325)`) over 16 conservative
code-point columns (223/16 = 13.9375 pt/col ≥ 13 + 0.325 = 13.325 pt/col for a
full-width glyph plus `tracking-wide`; 17 cols is unsafe) plus 4 pt `pb-1`,
floored at 21 pt and capped at 120 pt. The narrowest 223 pt text column comes
from the 320 px mobile drawer (`w-[340px] max-w-[85vw]` → 272 px − 1 `border-e`
− 24 `p-3` = 247 pt overlay − 24 `<h2>` `px-3` = 223 pt; desktop `lg:w-64`
gives 232 pt). Real en (max 14 chars, e.g. "ADMINISTRATION", "DATA & PRIVACY")
→ 1 line = 21 pt and de (max 19 chars, "DATEN & DATENSCHUTZ") → 2 lines = 38 pt
both mount; above 120 pt the host returns `null`, mounts no island and keeps the
visible `break-words` DOM copy. The React host keeps `useId`, query state and
case-insensitive filtering, the `sr-only` label +
`input[data-testid="settings-search"]` + `searchRef`, the dynamic
`settings-search-empty`, `<nav aria-label data-testid>`, the `<section>` frames
and `aria-labelledby` ids (the `<h2>` `id` is the sole accessible label target
and stays host-side), the `<ul>`/`NavLink` rows with `LINK`/`LINK_ACTIVE`,
`onNavigate` and all i18n. Each group wrapper is
`relative min-h-[var(--settings-nav-group-label-copy-seat)]` with an
`aria-hidden="true" pointer-events-none absolute inset-x-0 top-0
h-[var(--settings-nav-group-label-copy-seat)]` overlay that stops strictly
before the 2 pt `gap-0.5` `<ul>` and the 16 pt `gap-4` between `<section>`s.
`px-3 pb-1` stays on the host `<h2>`; the Rune root mirrors `px-3` with
`.px(12.0)` and no `pt`, leaving the 4 pt `pb-1` as blank fill at the root
bottom. Host CSS defines `--oc-bg-app == --oc-bg-sidebar` in both themes, so
one opaque `bg_app` fill matches both mounts (Rune's `assets/theme.json` dark
`bg-app` `#0f1115` vs `bg-sidebar` `#0b0d11` retains a 4/255 token delta; no
surface prop crosses). The `.a11y_hidden()` root has no tab stops or scroll
viewport, paints AA-darkened `text_muted` ink
(`opaque_over(muted.alpha(step/20), text_primary)` in light) with opaque
`clear_color()`, uses `.wrap_anywhere()` and `Align::Start` with no `center_y()`,
and `apply_props` updates each group surface in place without remount.
Preview it natively with the real en string using
`cargo run --manifest-path apps/web-rune/Cargo.toml -- --screen=settings-nav-group-label-copy`.
The dispatcher accepts one `--screen=<name>` argument; valid names from
`main.rs::preview` are:

```text
settings appearance connectors notifications models data instructions memory rules rule-form pets pet-creation agents accounts
attachment-chips message-actions error-card error-banner reasoning-block tool-card code-block session-row-label composer-edit-notice history-section-toggle banner-notice chrome-icon system-message transcript-skeleton unknown-part queued-turns session-search-row approvals-badge update-notice install-hint
compaction-notice standing-rule-text request-age diagnostics-link connection-notice subagent-status-badge subagent-status-trigger not-found-copy usage-panel session-link companion-status-line skill-auto-badge palette-icon library-empty-copy document-conflict-copy first-run-header server-status-rows fallback-settings-rows pending-share-chip archive-dialog-copy subagent-run-detail shortcuts-help-group schedule-row-copy remove-worktree-copy accounts-invite-copy
companion-onboarding-copy permission-request-copy artifact-card-copy email-card-copy google-connect-header-copy data-deletion-copy memory-prune-copy remove-server-dialog-copy dictation-consent-copy tools-review-copy google-disconnect-dialog-copy chat-files-delete-dialog-copy add-server-created-copy companion-activity-header-copy memory-settings-copy worktrees-note-copy tasks-server-note-copy pets-settings-header-copy rules-editor-header-copy memory-shared-card-copy pet-delete-confirm-copy
companion-entry-onboarding-card-copy models-settings-header-copy data-settings-header-copy notifications-settings-header-copy agents-browser-default-hint-copy accounts-settings-header-copy pet-creation-header-copy data-settings-note-copy connectors-settings-header-copy library-page-header-copy agents-settings-header-copy appearance-settings-header-copy models-host-default-copy image-gallery-heading-copy search-disabled-hint-copy models-browser-default-hint-copy memory-page-header-copy subagent-run-list-heading-copy server-list-heading-copy search-idle-prompt-copy
tool-policy-write-default-note-copy search-no-sources-copy tool-inventory-empty-copy shared-chat-readonly-note-copy subagent-status-heading-copy tasks-activity-description-copy apps-no-skills-copy shared-chat-unknown-body-copy apps-unavailable-copy tool-policy-read-ask-note-copy settings-nav-group-label-copy
```

The web build uses Rune's own `scripts/web-build.sh`, which needs the
`wasm32-unknown-unknown` target and a `wasm-bindgen-cli` matching Rune's
`Cargo.lock` (0.2.129 at the pinned revision).

## Layout notes

- All UI state lives in one owned struct (`State`), the view is a pure
  `fn(&State, &mut Cx<State>) -> El`. There are no hooks and no component
  instances: repeated UI is a plain Rust function returning `El`, retained
  identity comes from `.key(..)`.
- `El::test_id(..)` is the `data-testid` contract the Playwright suites already
  use; the web accessibility mirror carries it into the DOM.
