# Handover — Rune Migration Status, Analyses, and Continuation Plan

**Status:** historical handover snapshot (2026-12-26), supersedes no ADR;
reads with [ADR-0012](0012-rune-frontend.md). Tracking:
[#165](https://github.com/all-the-rest/openchat/issues/165),
PR [#285](https://github.com/all-the-rest/openchat/pull/285) (merged 2026-12-30).
The owner authorized a React restoration on 2026-12-31, effective when its
pull request merges. This document retains the original migration planning
and measurements; its continuation steps and old branch statuses describe
that historical snapshot, not active work for the restored frontend.

## 1. State at handover (verified 2026-12-26)

- Branch tip `origin/rune` = `89cb4a9`; PR #285 open at that tip.
- Full CI on the tip is green: run `51918107643` on `89cb4a9`, 6/6 jobs
  (`hans-image`, `ratchet`, `fast`, `sso`, `rune`, `e2e`).
- Waves 1–17 are complete. Each wave: 6 slices in parallel isolated
  worktrees (RAM-neutral prep + targeted Vitest only, no cargo), general +
  accessibility R1 review per slice on #261, one serial local verification
  slot (`cargo test`, wasm build, `ratchet check --tier fast`, typecheck,
  `git diff --check`), one `ratchet.baseline.json` test-count bump commit,
  push, exactly one full CI run. Locally never the full suites.
- Inventory at handover: 115 `register_json_island` registrations
  (`apps/web-rune/src/islands.rs`, 361 lines; `lib.rs` is the wasm start
  boundary; `Cargo.toml` pins Rune
  `62e6d897…`); 852 Rust `#[test]`s; `apps/web/src` has 196 `.tsx`
  (35,915 lines), 105 import `RuneSurface` (117 mounts), 91 have no island;
  251 Vitest files, 63 Playwright e2e specs.

## 2. What the 115 islands are — and are not

Every shipped island paints one bounded, static, `aria-hidden` copy block
inside a React DOM host: strict flat props `{...texts, seat}`, opaque
host-matched fill (`bg_app`/`bg_surface`/`bg_elevated`), AA ink, host
`relative` wrapper with `min-h-[var(--<slug>-seat)]` + overlay, `null` seat
above cap → visible DOM fallback. The host keeps every control, input,
link, focus trap, scroll viewport, route, BFF call, live region and i18n
resolution. Conservative seat columns must cover full-width glyph
advances at the narrowest column @320px (14px ≥14pt/col, 13px ≥13pt/col,
`text-xl` 21px ≥21pt/col, plus tracking where applied).

Registration mechanics that must be preserved in any continuation:
`islands::register_all` owns the registrations, one per line, and returns
`Result<(), String>`: the final registration is its tail expression and every
earlier line ends `?;`. `lib.rs::start()` maps that owned error to
`JsValue` with a closure borrowing the `String`, and keeps its
`Result<(), JsValue>` return type. Merging parallel slice branches requires
the dedupe-aware tail resolver (dedupe by island name keeping first
occurrence, incoming-only registrations move to the end, then renormalize
the `?;` chain); verify afterwards: no conflict markers, exactly one
no-`?` line (the tail), no duplicate names, count == unique names.

## 3. Analysis results (durable record)

### 3.1 End of the top-left pattern (Wave 17 scout)

The copy-overlay pattern is exhausted. Remaining surfaces need new
patterns: dynamic rows/lists/tables; centered/alert geometry;
modal/drawer/popover shells; dual-surface fills; form/credential blocks;
full pages/header rows with controls; editor/media (`Markdown`,
`DocumentEditorPanel`, `PdfPreview`, sprite artwork). ~10 verified
"thin notes" still fit the old pattern but were deliberately deferred.

### 3.2 Wave 18 surface-declared proposal (scouted, not built)

One contract extension — always-present `surface: "app"|"sidebar"|"surface"|"elevated"`
prop with an AA ink step-loop against the resolved fill — plus lifting
the top-left-only ban via the already-shipped centered geometry
(`col().center_y()` + `Align::Center`, never mixed alignment; vertical
centering stays host-side). Five verified slices were proposed
(`artifact-panel-copy`, `document-versions-heading-copy`,
`companion-page-missing-copy`, `pet-selection-empty-copy`,
`login-header-copy`). **Superseded by the owner direction in §4**; the
surface enum and centered helpers fold into the component plan as
foundations F2/F3 instead of spending a wave on copy overlays.

### 3.3 Upstream Rune analysis (checkout @ `62e6d897`, same rev as pinned)

| Claim | Verdict |
|---|---|
| "OpenCode's web UI has been migrated to Rune" | **Refuted upstream.** No OpenCode app source exists in the Rune repo; `demo/opencode/` is screenshots, `rune-kit-core` mirrors `@opencode/ui` names, `themes/opencode` supplies the look. |
| "Routing is solved inside Rune" | **Confirmed as framework capability, unexercised upstream.** `App::on_url_change`, `same_tab_router`, `Cx::current_url`, `Tx::push_url/replace_url`, `El::href` (+ `platform.js` history bridge, headless history tests). `www` is a single no-route document in `web_document()` mode; a chat/settings SPA needs full-window app mode. |
| "Everything Rune except PWA registration" | **Partly confirmed.** Zero JS UI components upstream, but JS remainder is more than PWA: loader `<script type="module">`, wasm-bindgen `app.js` glue + snippets, ~23 framework JS bridge modules, optional loaders. Upstream `www` ships **no** service-worker registration; Rune offers SW *update* handling from Rust (`App::on_service_worker_update`), registration itself stays JS. |

Useful upstream facts for continuation: `www/app` is a real full-app
Rune web app (`App::web_document()`, `#[wasm_bindgen(start)]` →
`try_run()`); `rune-kit-core` ships buttons/inputs/selects/dialogs/shells/
virtual lists/markdown/math/mermaid at the pinned rev (gallery deployed
from `examples/kit-gallery`); **no HTTP client in Rune** — documented
pattern is `web_sys::fetch` + `spawn_local` + `AppHandle::update_if`
(`examples/fetch`); current `apps/web-rune/Cargo.toml` enables default
features (JSPI) on wasm32, which breaks non-JSPI browsers per `WEB.md`;
documented web limits include no browser page translation, canvas a11y
mirror proof still thin, no real-device keyboard/autofill verification.

### 3.4 Component inventory and capability gaps

Split of the current frontend (see owner goal in §4):

- **Bucket A (must be rebuilt in Rune):** all 196 `.tsx` except
  `rune/RuneSurface.tsx` and `i18n/provider.tsx`, plus ~140 React-bound
  `.ts` hooks/state modules. The 115 islands cover none of their
  interactive/dynamic parts.
- **Bucket B (stays JS, no React, no UI):** service worker
  (`apps/web/public/sw.js`), PWA manifest/icons, SW registration/offline/
  share-target glue, Web Push client, local-dictation ONNX worker
  (ADR-0012 §6), sandboxed artifact host (separate origin, ADR-0012 §5),
  Vite/build scripts, Playwright harness, `@openchat/contracts`.
- **Bucket C (glue needing a decision):** `RuneSurface` mounting
  (M5-0b4: `index.html` → `native.ts` → `rune/boot.ts` installs the bridge
  and initializes wasm, then calls `mountOpenchatApp` once for all routes;
  M5-1 removes the app's island registrations),
  `api/client`+transport+events (no app-level `fetch` in Rune at the
  pinned rev → thin non-React JS bridge recommended), routing
  (**in Rune**: `current_url`/`push_url`/`same_tab_router`),
  i18n runtime (**solved in Rune**: catalogs embedded at build time,
  `set_locale`), theme/motion/locale persistence (small bridge +
  FOUC bootstrap), auth session (Rust state via bridge; cookie stays
  BFF-owned), the 3 sandboxed iframe slots (non-React DOM host, Rust-side
  origin pin — Rune canvas cannot embed iframes).

Capability verdict at the pinned rev: text/tokens/centered geometry
done (a); surface enum, seat/layout helpers, row adapters, inputs,
dialogs, virtual lists, markdown/mermaid/math via pinned `rune-kit`/
`rune-markdown` need packaging as OpenChat components (b); browser
`fetch`/storage/document APIs and iframe DOM are framework gaps (c) —
recommend a minimal non-React JS bridge over forking Rune. Event
contract Rust→JS uses the validated `{action, payload}` boundary
(`events::emit_action_event` → `IslandHost::emit_value`, then strict
`RuneSurface` decoding to the React host). Producers share the secret-key
preflight and emission helper; flat or extended event details are rejected.
**Long pole is not drawing**: it is replacing
~140 hook modules with Rust `State` + pure `view`, the bridge, and
testid/ARIA parity across 63 e2e specs.

## 4. Owner decisions and constraints (binding for continuation)

1. **Component-first:** rebuild ALL missing components in Rune first,
   then migrate step-by-step to a complete Rune frontend.
2. **JS stays only as non-React infrastructure** (PWA/service worker/
   manifest, build, and the minimal Bucket-C bridge if approved).
   **React must be completely removed** — no React runtime, no
   `.tsx`/`.jsx`, no React fallbacks/overlay architecture in the end
   state; the 105 island hosts are deleted with their screens.
3. Credentials/secrets never cross props, events, logs, testids or a11y
   labels; iframe URLs are origin-pinned in Rust, fail-closed.
4. ADR-0012 stands: tokens semantic only, Lingui catalogs source of
   truth, iframe surfaces stay DOM islands, dictation engine stays JS,
   browser support = desktop+mobile Chrome required.

## 5. Continuation plan (from the component inventory)

**Component-build waves** (47 named components ≈52 Rust files ≤600
lines; Rune has no component instances — plain `fn view(...) -> El` +
owned `State` + `.key(..)`):

- **C1 Foundation (5 builders):** F0 `rune-kit`/`rune-markdown` deps at
  the same pinned rev + `Kit` token adapter; F1 full-app harness +
  Rust router + JS bridge; F2 surface/ink resolution; F3 layout/seat/
  centered helpers; F4/F5 event/state contract + i18n/theme wiring.
  Blocks everything; shared files (`Cargo.toml`, `lib.rs`, `main.rs`,
  `bridge.rs`, `surface_tokens.rs`, `layout_seat.rs`, `events.rs`) get
  one coordinating owner.
- **C2 Primitives I:** button/link, text input, select/combobox,
  checkbox/switch/radio, spinner/badge feedback.
- **C3 Primitives II + base composites:** scroll/virtual rows,
  dialog/sheet/drawer/popover/menu, form fields, typography/cards,
  page header, data list/table.
- **C4 Composites:** confirm dialogs, secret form, app shell/sidebar,
  chat composer, transcript/markdown views.
- **C5 Remaining composites:** tool/permission/form renderer, settings,
  command palette/model picker, iframe host, document editor, pets,
  notice stacks.

**Migration waves** (screens S1–S12 composed from C1–C5):

- **M1** shell/auth/static/settings; **M2** chat/sessions/composer;
  **M3** apps/tasks/approvals/worktrees/search/memory;
  **M4** artifacts/documents/companion/pets/dictation/browser/palette;
  **M5** endgame: purge `react`, `react-dom`, `react-router-dom`,
  Lingui React and the JS markdown stack from `apps/web/package.json`.
  The native host retains Tailwind/daisyUI (see §10). Retire the React
  suites and rebaseline only the test-count floor. End state: zero
  `.tsx`/`.jsx` in `apps/web/src`.

Per wave (unchanged discipline): 4–6 parallel builders in isolated
worktrees, 2 review rounds per slice, targeted tests only locally,
one serial verification slot, exactly one full CI run on the
integrated wave tip. `lib.rs` gets restructured in C1 (target ≤80
lines: `pub mod app/bridge/components/screen/theme/i18n`, single
`openchat-app` registration or `mount_canvas`); `main.rs` preview arms
become a small `--screen=<name>` dispatcher.

## 6. Owner decisions (recorded 2026-12-26)

All six continuation questions were put to the owner and approved as
recommended; builders may rely on these without re-asking:

1. **JS bridge approved:** minimal non-React JS bridge for fetch,
   storage/document, push, dictation worker and iframe slots; Rust owns
   types, state and errors. No Rune framework fork.
2. **Dependencies approved:** add pinned-rev `rune-kit` (markdown/
   syntax/mermaid/math features) and `rune-markdown` to
   `apps/web-rune/Cargo.toml` in C1.
3. **Event/credential contract approved:** `{action, payload}` events;
   no-secret invariant (secrets only in bridge request bodies — never
   props, events, logs, testids or a11y labels) as a security gate.
4. **Host deletion:** per-screen at flip (recommended option chosen).
5. **iframe-host confirmed:** non-React `iframe-host.ts` as sole DOM
   slot, Rust `isTrustedArtifactUrl` origin pin, fail-closed.
6. **Test endgame approved:** replace 251 Vitest-React files with Rust
   headless tests + Playwright at M5, with ratchet rebaseline at M5.
7. **React goldens (addendum to 6):** commit per-branch regenerated
   React screenshot sets at `apps/web/screenshots/goldens/react/` as
   the before/after baseline. `rune`: 201 PNGs + 70 JSONs from CI run
   `51921861260` (tip `d3060e3`). `main`: its own set regenerated from
   its CI run `51921885346` (131 PNGs + 70 JSONs; the `main` harness
   captures full pages where `rune` captures sections — same 70
   states). `main` carries goldens only, with a neutral README and no
   migration content. The UI-review screenshot harness
   (`apps/web/screenshots/`, CI artifact `ui-review-screenshots`)
   previously wrote only to gitignored `test-results/`; these goldens
   are the durable baseline. Regenerate with
   `pnpm --filter @openchat/web run test:screenshots` and refresh the
   committed set before M1.

## 7. Verification record for this handover

- Tip `89cb4a9`: full CI `51918107643` green (6/6) — see §1.
- This document is a docs-only commit on top of `89cb4a9`; it is pushed
  to `rune` and its own full CI run is verified green before sign-off
  (run id recorded on #261).
- Analyses summarized in §3 were read-only scouts on `89cb4a9` /
  rune-checkout `62e6d897`; this file is their durable record in-branch.
- §6 decisions and the §6.7 goldens are committed on `rune` on top of
  `353d0ed`; `main` received its own regenerated goldens set (run
  `51921885346`) with a neutral README and stays otherwise rune-free.
  CI run ids for both branch tips are recorded on #261 at sign-off.

## 8. C1 boundary security register

| Risk | Guard | Regression proof |
| --- | --- | --- |
| A fetch body could be sent to another origin directly or through a redirect, or a request/body read could remain pending without bound. | `apps/web-rune/src/bridge.js::openchatFetch` resolves against the page origin, rejects other origins, refuses redirects, and applies a 30-second aborting timeout across fetch and streamed body reads. | `apps/web-rune/src/bridge.test.mjs`: cross-origin and redirect rejection cases; `apps/web-rune/src/bridge-timeout.test.mjs`: pending fetch/read timeout, abort/cancel, generic error, and timer cleanup. |
| A response body could expose a signed artifact URL or another secret through Rust `Debug` formatting. | `FetchResponse` keeps status visible but formats its body as `[REDACTED]`. | `apps/web-rune/src/bridge_tests.rs`: `fetch_response_debug_redacts_signed_body_values`. |
| Secret-like payload keys could bypass the event key-name gate using spaces or mixed separators, secret-like action names could cross the boundary, a producer could skip validation, or event debug output could expose action/payload contents. Nested React props could otherwise serialize secret-like names to Rune. | Every island event uses `events::emit_action_event`, which validates the `{action, payload}` envelope through `ActionEvent`; action names use the same normalized name gate and `ActionEvent` redacts both action and payload in `Debug`. `RuneSurface` recursively validates serializable property names before mount/update, fails closed on cycles, accessors, and proxy errors, and does not inspect scalar values for secret content. Its duplicated ASCII-alphanumeric normalization and secret-name list match Rust. The code-block's visual syntax `tokens` prop is named `spans` at the boundary so it remains valid without weakening the gate. | `apps/web-rune/src/events_tests.rs`: `secret_key_matching_rejects_space_and_mixed_separator_variants`, Tear PBT `shared_event_helper_rejects_secret_keys_across_ascii_separators`, `action_is_required_non_empty_and_bounded` (including secret-like action rejection), and `action_event_debug_never_formats_payload_secrets`; `apps/web/test/rune-events.test.ts` pins nested separators, normal props, cycles, proxy traps, and that rejected props never reach mount/update. |
| Deep, sparse, or oversized Rune props could consume excessive validation/serialization work or memory before reaching the island. | The React-to-Rune props preflight bounds nesting, total nodes (counting sparse-array holes), and serialized JSON to 4 MiB; it rejects oversize props before mount/update and does not log prop contents. | `apps/web/test/rune-events.test.ts`: sparse-array, combined-size, and single-value oversize cases; rejected initial props do not load or mount the runtime, and rejected updates unmount without forwarding props. |
| Deep or oversized event values could consume unbounded validation/serialization work. | Iterative event preflight caps depth, node count, and serialized bytes before cloning or serialization. | `apps/web-rune/src/events_tests.rs`: depth/size regressions and `event_preflight_size_matches_rune_serializer_for_generated_strings`. |

## 9. C1 iframe-host implementation status

The non-React iframe host registry/API and regression coverage are in place.
C1 has not migrated Artifact, PDF, or Email screens, so it registers no
production slots: each screen registers its dedicated DOM slot and lifecycle
when that screen flips, while its React iframe renderer remains until then.
The current URL-origin bridge covers Artifact/PDF URLs; Email's sandboxed
`srcDoc` preview needs a separate screen-specific host operation when Email
migrates. This records implementation sequencing under the approved boundary;
it does not change the owner decision.

The C1 fetch bridge is JSON-only (`FetchRequest.body` and `FetchResponse.body`
are bounded strings). Binary upload/download/export transport is deliberately
not specified here: React keeps those BFF calls until a consuming screen flips.
Before any such flip, define a typed same-origin bridge operation with explicit
byte limits and regression coverage; do not tunnel binary data through JSON or
move a BFF call into the iframe host.

The dictation start/stop bridge adapters are currently boundary plumbing only:
no Rune island calls them today. `DictationButton` registers the React-owned
controller, but its capture, permission, and transcription flow remains React
owned; do not claim Rune dictation end-to-end coverage until a Rune caller is
added and verified.

## 10. M5-1 acceptance: native entry, not feature parity

The C1 ownership notes above are historical. The native entry installs the
bridge and mounts one Rune app; no React shell remains. Tailwind and daisyUI
still style the host DOM: `apps/web/src/styles.css` loads them for the PWA
update notice (`pwa/native.ts`) and boot failure/retry UI (`rune/boot.ts`).

**Test-count exception.** Before merging the purge, reset the floor from
4,763 to 2,921. At `7c9c6c32` the counter reported 4,830 declarations.
Removing 222 TSX suites (1,674 declarations) and 27 legacy TS suites (220),
then retaining three catalog tests in `apps/web/test/i18n.test.ts`, gives
4,830 − 1,674 − 220 + 3 = 2,939. The merged cutover (`ac5291e7`) also
removed 18 skipped Playwright declarations (#368), leaving 2,921.
All other limits stay at zero. Before the cutover merge, 1,126
Rust library tests and 169 web Vitest tests passed locally; Playwright runs
in CI. Ratchet counts TS declarations, not Rust tests or executed scenarios.
Related native suites do not establish case-by-case replacement.

**Gaps even where related tests pass** (deleted tests below refer to
`apps/web/test` at `7c9c6c32`):

- Owner-side chat sharing: `apps/web/e2e/share.spec.ts:5–7` mints the link
  through the BFF, bypassing the missing button. Anonymous reading and
  incoming share targets do not test owner creation, one-time URL reveal
  and copy, status without redisclosure, revoke, retry or focus return
  (`share-chat.test.tsx:101–150`).
- Pet creation and transfer: `apps/web-rune/src/pets_screen_tests.rs:166–173`
  asserts that create/upload/download controls and sheet URLs are absent.
  Listing and editing do not cover starting, resuming or dismissing a
  generation session, validating its ID and importing a named sheet, or
  bounded PNG upload/download, cancellation and mutual exclusion
  (`pet-creation.test.tsx`, `rune-pet-transfer.test.ts`). The absence
  check also does not test sprite rendering or atlas geometry.
- Under `apps/web/e2e`, `landing-suggestions.spec.ts:16–23` checks absence,
  `completion.spec.ts:109–110` excludes favorites, and
  `composer-add-menu.spec.ts:66` notes missing Escape dismissal.
  `render.spec.ts:5–9` and `part-cards.spec.ts:5–10` check content, not
  rich Markdown, math, diagrams, card disclosures or their accessibility.
  Native equivalents for form-card replies, branch/edit flows, install
  hints, cross-tab sign-out and all legacy focus/race cases remain unproven.

**Historical coverage gaps from M5-0b4:** #368 removed the 18 skipped
Playwright cases listed below from `apps/web/e2e` (tracked in #363–#371).
Upstream `rune` had already deleted `message-actions.spec.ts` before the
purge. Its sole test is recorded in #368, not a remaining gap in this tree.

| Spec | Removed cases | Historical coverage gap |
| --- | ---: | --- |
| `browser` | 1 | Viewer, controller lease and pane lifecycle |
| `subagents` | 3 | Delegated runs, Status controls and narrow layouts |
| `session-panel` | 4 | Files rail, mobile dismissal, scroll/focus and fit |
| `uploads` | 2 | Drop and clipboard paste, not picker uploads |
| `long-transcript` | 1 | Windowing and navigation |
| `message-actions` | 1 | Message actions and edit notice |
| `palette-export-usage` | 2 | Chat download and usage panel |
| `approvals` | 1 | Pause/resume and badge |
| `compaction` | 3 | Compact now, failure/retry and neutral context meter |
