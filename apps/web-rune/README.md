# web-rune

The Rune target for the OpenChat web frontend (issue #165). The React app in
`apps/web` stays the live frontend until a surface is flipped over; this crate
grows surface by surface (see the slice plan in #165).

## Stack

- Rune pinned to one `dev` revision in `Cargo.toml` (pre-1.0, no released API
  stability yet).
- `rune` core plus `rune-i18n` from the same revision. `rune-kit`
  (components) joins in a later foundation slice.

## Design tokens

- `assets/theme.json` carries `docs/spec/08-design-tokens.md` in Rune's theme
  format: identical semantic names under `light` and `dark`, shared `numbers`
  (radius, spacing, type, layout, motion).
- `src/theme.rs` exposes `Tokens::resolve(dark)` with typed accessors and a
  WCAG contrast helper; tests assert that both appearances define every token
  and that body text reaches AA on the app and surface backgrounds.
- Unmeasured light values (elevated surface, strong border, focus) reuse the
  dark defaults until the spec assigns them; a change there is a spec change.

## Messages

- `catalogs/` is generated from the Lingui PO sources by
  `pnpm --filter @openchat/web i18n:rune` (never edit it by hand;
  `i18n:rune:check` catches drift).
- `build.rs` runs `rune_i18n::codegen::generate_with(.., icu(true))`, which
  validates ICU MessageFormat at build time. On wasm only the source locale
  is embedded; the others load at run time (not wired yet).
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
(the token field is island-local, the BFF call stays in React).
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
