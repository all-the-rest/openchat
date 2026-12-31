# ADR 0012 — Rune as the Frontend Target (supersedes ADR-0007)

**Status:** historical — accepted 2026-12-22, cut over on Main 2026-12-30.
The owner authorized restoring React on 2026-12-31; that change takes effect
when the restoration pull request merges. [ADR-0007](0007-styling.md) records
the reinstated styling decision for the restored frontend.
**Deciders:** owner, orchestrator
**Originally superseded:** [ADR-0007](0007-styling.md) (Tailwind 4 + daisyUI 5)

The original decision below is preserved as the migration record, not as a
new instruction to resume the Rune migration.

## Context

ADR-0007 chose Tailwind 4 + daisyUI 5 for the React frontend. The owner has
since decided that the frontend should move to **Rune**, Rune's own UI
framework, compiling the UI to WebAssembly. Rune is pre-1.0 (pinned to one
`dev` revision), its web target is experimental, and rendering on the web
needs WebGPU with a CPU fallback. The migration therefore cannot be a single
rewrite: the React shell keeps running while surfaces move over one at a time.

Constraints found while planning ([#165](https://github.com/all-the-rest/openchat/issues/165)):

- Rune draws into a canvas; it cannot embed an iframe.
- Sandboxed Artifacts, PDF and E-Mail views need real iframes for isolation.
- Local dictation (transformers.js/ONNX) and the PWA service worker are
  JavaScript by nature.
- The design tokens in [`08-design-tokens.md`](../spec/08-design-tokens.md)
  and the Lingui message catalogs must survive the move unchanged in meaning.

## Decision

1. **Rune is the target UI framework for `apps/web`.** React, Tailwind and
   daisyUI remain only in the not-yet-migrated shell and are removed when the
   last surface flips. Migration is incremental: a Rune island mounts inside
   the React shell, each surface is flipped only after its parity suite is
   green.
2. **Pin one Rune `dev` revision** in `Cargo.toml`/`Cargo.lock` and bump it
   deliberately in its own verified step. `wasm-bindgen` must match Rune's own
   lock (the web build uses Rune's `scripts/web-build.sh`).
3. **Design tokens live in Rune's theme format** (`apps/web-rune/assets/theme.json`)
   with the same semantic names for light and dark; components read semantic
   tokens only, never hex, exactly as ADR-0007's token rule required.
4. **The Lingui PO catalogs stay the source of truth for messages.** A
   converter emits `rune-i18n`'s JSON layout; `t!` resolves keys in a `const`
   block so a typo fails the build.
5. **iframe surfaces stay DOM islands.** Sandboxed Artifacts, PDF and E-Mail
   viewers keep their plain-DOM iframe host; the definition of done covers
   them as islands, not as Rune canvas content.
6. **Local dictation stays JavaScript** and is bridged from Rust through a
   narrow interface; its engine is not re-implemented in Rune.
7. **The PWA service worker and manifest stay JavaScript.** Only the UI
   migrates.
8. **Browser support:** desktop Chrome and mobile Chrome are required; other
   modern browsers are best effort under the usual policy (current versions
   plus the previous two), following Angular's official browser-support
   policy. WebGPU-first with Rune's CPU fallback is acceptable.
9. **CI runs `cargo test` and the wasm build** for `apps/web-rune`, so the Rune
   e2e specs run instead of skipping.

## Cost

- The Rune wasm bundle is large: a dev build is ~42 MB; the release bundle is
  gzip-compressed and cached like any static asset, but it dwarfs ADR-0007's
  14 KB of CSS.
- The Rust toolchain (rustc/cargo, `wasm32-unknown-unknown`, matching
  `wasm-bindgen-cli`) becomes a build prerequisite alongside Node/pnpm.
- Pre-1.0 churn: Rune API breaks are absorbed by the pinned revision and
  deliberate bumps, not by floating upgrades.

## Consequences

- `AGENTS.md`'s stack list is updated when the first production surface
  flips, not before; until then React remains the live frontend.
- `apps/web-rune` is a pnpm-independent Rust crate with its own tests; the
  server's app-boundary scan skips app directories without a JS manifest.
- The Settings index and Appearance views are the first real surfaces; the
  `/settings` routes stay React-owned until the parity suite covers every
  sub-view.
- ADR-0007's artifact rule survives: artifacts never see the app's UI
  framework.

## Execution workflow (wave pipeline)

Owner decision 2026-12-25 to shorten the migration without lowering quality:

1. **Parallel, RAM-neutral work.** Analysis, per-slice code preparation and
   independent reviews (general + accessibility, two rounds per slice with
   `nach-verify`) run concurrently. Each builder works in its own git worktree
   on its own branch from `origin/rune` with a fixed file list and does not
   commit or push.
2. **Targeted tests by builders.** A builder may run its own focused tests
   (one `cargo test` module filter, one Vitest file, one focused Playwright
   spec) for immediate feedback. Full suites, the wasm build and CI stay with
   the orchestrator.
3. **One sequential RAM slot for full gates.** `cargo test`, the wasm build,
   `pnpm run lint`, typecheck, the full Vitest suite, targeted Playwright
   batches and CI never run concurrently.
4. **Wave merges.** Several reviewed slices are merged into `rune` as a wave;
   full CI runs **once per wave** on the integrated state rather than after
   every single slice. A red CI blocks the wave until fixed — never merge the
   next wave on top of a broken one, and never merge into `main` before the
   migration is complete.
5. **Quality invariants.** Flip each surface only after its own green gates
   and two independent review rounds; 600-line first-party Rust ceiling and
   no-growth ratchet stay in force; no Playwright retries, fix flakes at cause;
   all user-visible strings through i18n (`en`, `de`).

## Alternatives rejected

- **Big-bang rewrite of `apps/web`** — no usable app for the duration of the
  migration and no way to verify parity surface by surface.
- **Keep React and reject Rune** — contradicts the owner's decision.
- **Wait for Rune 1.0** — postpones the migration indefinitely; the pinned
  revision contains the churn instead.
- **Rune for everything including iframes/STT/service worker** — technically
  impossible or a re-implementation of working JavaScript.
