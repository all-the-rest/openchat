# 48 — PWA safe-area insets, uniform 44 px coarse targets, 360 px + keyboard E2E

Status: wave F13 on issue #85 (FR-33, spec 09; stays `Refs`, not `Closes` —
the manual notch-device check below is still outstanding). `viewport-fit=cover`
is now live with safe-area padding on every edge-to-edge surface;
coarse-pointer 44 px targets are uniform across shell chrome, menus,
pickers, the session panel and the decision cards; 360 px and keyboard-open
behaviour are E2E pinned. Two Step-4 delta rounds (accessibility + general
review of the committed wave) extended the sweep to the palette, banners on
the Code surface, dialog/form primaries and search rows, and corrected
several overclaims in this doc — the audit below is the post-delta state.
A final accessibility micro round fixed the MemoryFactRow expanded-panel
primaries, the default-size `.btn` sites the earlier grep missed, the
shortcuts-card height bound and the banner side insets; the general
delta's doc nits (tall-dialog residual, grep arithmetic, exemption
labels) are folded in below.
Two carry-in flakes are hardened with root causes below (compaction
E2E wait race — test-only; settings-policy delete-focus race — genuine
product sequencing bug, fixed). Spec: `01-product-scope.md` FR-33,
`09-accessibility.md` (touch targets), `08-design-tokens.md` (`touch-target`
44 px). Code: `apps/web/index.html`, `AppShell`, `SessionSidebar`/`SessionRows`,
`AppBarMenu`, `ChatHeaderActions`, `ChatMenu`, `ChatPage`/`ChatComposerDock`,
`SessionSidePanel`, `AddMenu`, `LandingPage`, `CommandPalette`,
`ShortcutsHelp`, `CodePage`, plus the coarse class pass listed in the audit.

## Mechanisms (verified before building)

- **Coarse mechanism.** The composer already enforces 44 px via JS:
  `useMediaQuery("(pointer: coarse)")` → conditional `min-h-11`/`min-w-11`
  (`Composer.tsx:104,333`, passed into `AddMenu`). Width-gated
  `min-h-11 lg:min-h-0` was the settings/panel pattern (44 px below `lg`,
  dense at `lg`+ regardless of pointer — the F12 deferral). This wave uses
  Tailwind 4.3.5's `pointer-coarse:` variant, whose existence and output
  were verified against the installed compiler: it emits
  `@media (pointer: coarse)`, and the stacked `lg:pointer-coarse:min-h-11`
  sorts **after** `lg:min-h-0` in the generated CSS (probe: compound rule
  at byte 4961 vs `lg:min-h-0` at 4732), so at ≥1024 px + coarse the 44 px
  rule wins at equal specificity while fine pointers keep the dense height.
  The composer's JS mechanism is left untouched (proven, E2E-pinned); the
  CSS variant is the uniform mechanism for every other audited surface —
  no per-button exceptions, no new JS plumbing.
- Safe-area pattern everywhere: `max(<existing padding>, env(safe-area-inset-*))`
  (or bare `env(...)` where the surface had no padding on that side), so
  desktop/non-notch rendering is pixel-identical (env() resolves to 0).

## (a) Viewport meta and env() sites

Before: `width=device-width, initial-scale=1.0` — no `viewport-fit`, so
both existing `env(safe-area-inset-bottom)` declarations resolved to 0
forever: the AddMenu sheet (`AddMenu.tsx:274`) and the session panel
full-screen scroll area (`SessionSidePanel.tsx:185`). After:
`width=device-width, initial-scale=1.0, viewport-fit=cover,
interactive-widget=resizes-content`, and those two sites become live with
no code change. The `interactive-widget` token (delta round) asks Chromium
to resize the layout viewport above the software keyboard — the dock is the
bottom child of the `h-dvh` column, so it rides up with the shrunk viewport
exactly as the E2E stand-in assumes. iOS Safari ignores the token; see the
platform caveat in (c). No iOS behaviour change (BASE-identical there).

| Surface | Insets added | Why |
| --- | --- | --- |
| App bar (`AppShell`, `min-h-12` now) | top `pt-[max(0px,env)]`, left/right `max(0.5rem, env)` | Viewport-top surface; `h-12` could not stay fixed (portrait top inset ≈47 px would crush the content box), so it grows by the inset |
| Skip link (`AppShell`, focus-disclosed) | top/left `max(0.5rem, env)` | Appears at the physical top-left corner |
| Chat header (`ChatPage`, `min-h-[52px]`) | left/right `max(1rem, env)` | Sits below the app bar (no top inset needed); spans the main column to the left edge in landscape when the drawer is closed |
| Composer dock (`ChatComposerDock`) | bottom `max(0.75rem, env)`, left/right `max(1rem, env)` | Bottom-anchored, full-width; home indicator / landscape notch |
| Mobile drawer (`SessionSidebar` aside) | left/right/top/bottom `env(...)` | Full-height edge surface; the sidebar is static at ≥1024 px where env() is 0 |
| Session panel full-screen (pre-existing bottom) | header top `max(0.625rem, env)` + left/right `max(1rem, env)` | Header is at the viewport top in the full-screen seat; landscape side notch must not underlap the back button |
| Session panel sheet + rail scroll areas | left/right `max(1rem, env)`, bottom `max(0.75rem, env)` | Sheet is full-height at both edges; first content line clears a landscape notch. Rail included (its `pe` guards the close/back buttons at tablet-landscape widths, consistent with the drawer's `pe`) |
| Banners wrapper (`AppShell`, Code surface only) | top `env(...)`, `empty:pt-0` | On Code there is no app bar, so offline/host/update/install banners are the viewport-top surface. Conditional on surface — no double-inset under the bar on Chat; collapses entirely while no banner shows |
| Banner side insets (each banner root, both seats) | left/right `max(1rem, env)` replacing the `px-4` sides | Micro round (low observation): traced each banner — background, border and `px-4` sit on the banner root itself, so the side inset belongs there (the `max(<existing padding>, env)` pattern above), not on the wrapper: bare wrapper `env()` would strand the tinted banner background inset from the viewport edge, and `max(1rem, env)` on the wrapper stacked on the banners' `px-4` would double-count 1rem. Both seats — the app bar's side padding does not propagate to banners below it (on either surface a landscape notch could underlap the 16 px side padding); the wrapper's Code-only top conditional is unchanged |
| Tall dialog wrappers (add/remove server, remove worktree, archive) | all sides `max(1rem, env)` | Only the AddServer (`AddServerDialog.tsx:311`) and RemoveServer (`RemoveServerDialog.tsx:90`) cards carry `max-h-[calc(100dvh-2rem)]` + scroll; the other two wrappers (remove-worktree, archive-session) are short centered cards with no cap, and never reach max-height at realistic sizes. Residual (general delta, stated honestly): at max-height on a portrait-notch device the padded content box (`100dvh` − top − bottom insets) is smaller than the `100dvh-2rem` cap, so centered overflow can still place the card top edge inside the top inset (~23 px from the viewport top vs 16 px before — improved, not guaranteed). Without the wrapper insets the card top sits 16 px from the top and slides under a ≈47 px portrait inset |
| Artifact draft dock (`DraftPanel`) | left/right/bottom `max(0.75rem, env)` | Bottom-docked panel in the artifact viewer; home indicator / landscape notch |
| Add-menu sheet | left/right `max(0.5rem, env)` (bottom pre-existing) | Full-width bottom sheet; landscape sides |
| Landing column | left/right/bottom `max py-10` | In-flow scroll content at 360 px is full-width; last element must clear the home indicator at scroll end |
| Command palette + shortcuts help | side/top `max(1rem/12vh, env)`; shortcuts card `max-h-[calc(100dvh-max(12vh,env(top))-1rem)]` + `overflow-y-auto` | Top-anchored overlays; 12vh already exceeds portrait insets, sides did not in landscape. Micro round (low observation): the shortcuts card had no height bound, so under a keyboard-shrunk viewport its bottom could clip — the cap (fix chosen over documenting the residual) tracks the shrunk `dvh` and scrolls the card instead; desktop unchanged (cap far above the ~4-row content) |
| Code bar (`CodePage`) | top + sides | It is the viewport-top surface on the Code surface (app bar hidden there) |

Audited and deliberately unchanged: short centered daisyUI modals
(chat-file delete confirm, dictation consent — small `modal-box` cards;
their top edge sits mid-viewport at any realistic size and cannot reach a
cutout; the tall-card wrappers above are the ones that needed insets); the
palette/shortcuts **content** (centred card, container padding moved
instead). Banners needed the conditional treatment in the table: the
earlier "they sit under the app bar" justification was wrong on the Code
surface, where there is no bar. Their side insets are per-banner (table
above) precisely because each banner's background and padding are on its
own root element.

JS-positioned popovers with `cover`: spot-checked per brief. The only
`getBoundingClientRect` geometry in the app is `AddMenu`'s desktop panel,
which uses **relative** differences (zone right − trigger right,
`AddMenu.tsx:125-134`) — viewport-independent and unaffected by cover.
`ChatMenu`, `ModelPicker`, `AppBarMenu`, `UsagePanel` and the completion
pickers are CSS-anchored (`top-full`/`bottom-full`/`end-0` against their
triggers); with cover the layout viewport only grows by the insets, which
the host surfaces above now absorb as padding, so anchors keep working.

## (b) Coarse-target audit (44 px, spec 09)

Heights before are from the token/DaisyUI sizes in source (`btn-sm` 32 px,
`btn-xs` 24 px, `py-1.5` + `text-sm` ≈30 px single-line; two-line session
rows ≈46 px by content but with no floor guarantee). "FIXED" = coarse
44 px via `pointer-coarse:min-h-11` (+`min-w-11` on square icons), or the
`lg:pointer-coarse:min-h-11` append to the existing width-gated pattern.

| Surface | Before (coarse) | Verdict |
| --- | --- | --- |
| Composer actions/send/stop/attach/dictation | 44 px (JS mechanism) | Already compliant; left as-is |
| Composer edit-cancel, attachment-chip remove, queued-turn cancel | 24 px | FIXED (coarse min-h, +min-w on chip ×) |
| Sidebar nav links (tasks/search/memory/approvals/apps/worktrees/library) | ≈30 px `py-1.5` | FIXED — including `ApprovalsNavLink` (delta round: the committed wave claimed this row fixed while that component was untouched; now pinned by DOM test) |
| Sidebar new-chat (`btn-sm`) | 32 px | FIXED |
| Sidebar session rows + child rows + search rows (`linkClass`) | ≈46 px content, no floor | FIXED (min-h floor) |
| Sidebar children toggle, unarchive (`btn-xs`) | 24 px | FIXED |
| Sidebar filter input, pinned-section toggle, sign-out, locale select, theme toggle | 24–32 px | FIXED |
| App-bar trigger, app-bar menu items, surface switch buttons | 32 px / ≈30 px | FIXED |
| Header icon buttons: palette-open, app-settings, sidebar toggle | 32 px at every width | FIXED — this is the F12-deferred ≥1024 coarse header pass |
| Chat header: chat-menu trigger, usage trigger, model trigger + picker rows + favourite stars + picker search, agent select | 24–32 px | FIXED (rows/stars 44 px coarse; trigger uniform) |
| ChatHeaderActions overflow trigger | 32 px | FIXED; its panel children are the header controls above |
| Session menu items (rename/pin/compact/download/pause/archive/delete), rename input + save/cancel, delete/pause confirm buttons, archive dialog buttons | 36 px items / 24 px buttons | FIXED |
| Session panel: header toggle, rail close/back, retry; ChatFiles download/delete/retry/dismiss + delete-dialog buttons | 44 px below `lg`, 24–32 px at `lg`+ coarse ("done F12" for narrow) | FIXED for coarse at `lg`+ (`lg:pointer-coarse:min-h-11`); narrow behaviour unchanged |
| Settings/preferences controls on the `min-h-11 lg:min-h-0` pattern (30 sites: settings sub-nav, sub-view buttons/selects, rules retry + apps link, library retry, fallback, appearance selects) | 44 px below `lg`, dense at `lg`+ coarse | FIXED uniformly by appending `lg:pointer-coarse:min-h-11` (12 files) |
| Permission card (allow once/always/deny), form-card submit, approvals queue decisions + retry, tasks schedule/run row actions, activity row toggle, code-bar buttons (incl. new-tab link) | 24–32 px | FIXED (primary decision/queue actions on phones) |
| Command palette + shortcuts help: close buttons, palette option rows | 24 px close / ≈36 px single-line rows | FIXED (delta round) — palette is a primary touch surface opened from the 44 px header button; shortcuts card height bound FIXED (micro round, see (a)) |
| In-context primaries: transcript jump-to-latest + retry, compaction retry (sole recovery action), recording-pill stop/cancel, dictation feedback actions (delete-model/retry/dismiss) | 24–36 px | FIXED (delta rounds; floating/in-context sole actions, like the composer dictation button) |
| Dialog/form primaries: rule form save/cancel + rule-row edit/delete/confirm/cancel; remove-server + remove-worktree dialog buttons; steer stop/confirm/cancel/redirect-send; onboarding submits (OAuth, first-run, provider key); add-server flow (form submit/cancel, test, done); tool run submit/close + review approve/approve-all + inventory refresh; memory export/retry/prune-preview/filter-clear; worktree create submit + page retry; schedule create submit + list-events + servers retry; artifact viewer/card/chrome buttons; banner install/reload/dismiss/retry (install, update, host, error, connection); App boot-failure retry | 24–32 px | FIXED (delta systematic sweep) |
| Default-size `.btn` primaries (40 px, `--size-field*10`) | Login submit; dictation consent download (plus server/cancel companions) | FIXED (micro round): `pointer-coarse:min-h-11` on all three consent-dialog actions and the sole login submit. Full default-size enumeration in the grep paragraph below — the earlier sweep counted only `btn-xs`/`btn-sm` and missed these |
| MemoryFactRow expanded-panel primaries: save, cancel-edit, delete-confirm (`btn-error`, the only untreated `btn-error` in src before), cancel-delete, delete-reason input | 24 px buttons / ≈30 px input | FIXED (micro round, accessibility Major governing over the general side's row-category exemption): coarse `min-h-11` on save/confirm/companions (`MemoryFactRow.tsx:277,289,345,358`) and the reason input (`:336`). Expanded-panel actions are sole actions once the panel is open, not dense row toggles — the collapsed-row Edit/Delete toggles (`:302`/`:314`) stay exempt below |
| Context meter | non-interactive `span` (title/aria only) | Exempt: not a control |
| Search result rows | chat hits can be title-only ≈36 px (no snippet) | FIXED (delta round): interactive hit rows (chat/web/library branches) carry a coarse `min-h-11` floor; unarchive + retry buttons fixed. Non-interactive workspace hits are not controls and are unchanged. (The committed wave's "≈50 px by content" claim was wrong for snippet-less hits and is withdrawn.) |
| In-chat content controls: ToolCard detail expand (full-width header button, `ToolCard.tsx:47`, ~28 px `py-1.5` — dense in-content, outside the `btn` grep), ToolCard showFull/showLess (`:67`), CodeBlock wrap + copy (square ×2), MessageItem actions ×5 (copy/continue/retry/edit/branch), markdown inline links | 24–28 px buttons / inline text | Exempt (documented): dense secondary controls inside rendered content; WCAG 2.2 AA 2.5.8 floor is 24 px and is met. Named exhaustively so the exemption cannot silently grow; primary controls above never rely on this floor |
| Desktop-first administration list-row actions: MemoryFactRow collapsed-row edit/delete toggles ×2 (`:302`/`:314`; panel primaries FIXED above), ServerList connect/test/reconnect/remove ×4, ServerTools toggle + sync/load retries ×3, ToolPolicyRow run-open, WorktreesPage row-remove | 24–32 px | Exempt (documented): secondary actions beside the primary row content (the row itself/page-level primary actions are fixed — see dialog/form rows above), ≥24 px AA floor met |

Post-sweep grep (delta round, extended to default-size `btn` in the micro
round; `btn-xs`/`btn-sm` lines in `apps/web/src`): 73 + 108 lines total
(unchanged counts — classes were appended, not replaced). Raw lines
carrying neither `pointer-coarse:` nor `min-h-11` numbered **29** before
the micro round, and the 15 `btn-xs` + 8 `btn-sm` exemption count holds
only after excluding the 6 already-compliant lines named next:
`min-h-[44px]` unconditional ×3 (library/images empty actions) and
SessionSidePanel `touchTarget` ×3 (44 px via the shared variable —
coarse-gated in the rail seat, unconditional `min-h-11` in
sheet/full-screen seats). The micro round fixes 4 of the 15 (MemoryFactRow
save, cancel-edit, delete-confirm, cancel-delete — `btn-xs` lines now
carrying `pointer-coarse:min-h-11`; the delete-reason input is not a
`btn` line). Final xs/sm state: 25 neither-token lines = 11 `btn-xs` +
8 `btn-sm` named exemptions (MemoryFactRow toggles 2, MessageItem 5,
ServerList 4, ServerTools 3, CodeBlock 2, ToolCard showFull/showLess 1,
ToolPolicyRow 1, worktree row-remove 1) + the same 6 compliant lines.

Default-size enumeration (micro round; grep now covers `btn` without a
`btn-xs|sm|lg|xl` suffix — no `btn-lg`/`btn-xl` sites exist in src;
daisyUI default `.btn` is 40 px, under 44): 9 sites. Primaries: Composer
send (`btn-primary btn-circle`, `Composer.tsx:372` — already JS-coarse
`min-h-11 min-w-11`), NotFound new-chat (`btn-primary min-h-[44px]`,
unconditional), login submit (`LoginPage.tsx:131`, FIXED micro round),
dictation consent download (`DictationFeedback.tsx:102`, FIXED). Secondaries
and dialog companions: Composer stop (ghost circle, JS-coarse as send),
DictationButton mic (`btn-circle min-h-9` — inside the composer actions
container, whose coarse JS `[&>button]:min-h-11` parent selector
(`Composer.tsx:333`) already raises it to 44 px on coarse pointers),
NotFound search chats (`btn-ghost min-h-[44px]`), dictation consent
server/cancel (plain `btn`, FIXED micro round as companions of the
consent primary). Final untreated default-size enumeration: **none** —
every primary is FIXED or was already 44 px; the only sites carrying no
same-line coarse class are the named already-compliant ones (NotFound ×2
unconditional `min-h-[44px]`, DictationButton via the composer parent
selector, Composer send/stop via their own conditional JS classes).

Spec 09 gained one clarifying paragraph recording the coarse-at-every-width
rule and the dense-secondary floor, so the exemptions are spec text, not
tribal knowledge.

## (c) E2E evidence and emulation limits

New `apps/web/e2e/mobile-safe-area.spec.ts` (4 tests):
360 px sweep (landing → chat → settings sub-nav → library → images → tasks,
`scrollWidth ≤ innerWidth` at each, plus the `viewport-fit=cover` meta
assert) — pass; keyboard-open at 390 px — pass; coarse ≥44 px measured at
1280 px with touch (palette/app-settings/chat-menu/usage/new-chat/nav-tasks/
current session row) — pass; fine-pointer 1280 px density unchanged
(header buttons <44 px) — pass.

True cutout insets **cannot** be emulated in this harness, verified by
inspection of the available APIs: Playwright device descriptors have no
safe-area field, and CDP `Emulation.setDeviceMetricsOverride` accepts only
width/height/scale-factor/mobile/screen-orientation — no inset parameter.
Fallback evidence, by design: (1) meta presence asserted in E2E, (2) every
inset declaration site pinned in the unit audit test (DOM assertions for
shell surfaces, source-declaration pins for dialogs/panel/dock seats),
(3) the named manual device check: *on a notched phone in landscape, open
the sidebar drawer — no row under the notch; at the composer, no button
under the home indicator; in the full-screen files panel, the back button
clears the status area; with the software keyboard open, the composer sits
above it.* That check remains for a human with hardware: (1)+(2) evidence
the declarations, but no-underlap *proof* is still owed by that check —
hence `Refs #85`, not `Closes`.

Keyboard check mechanism (no harness precedent existed): focus the composer
at 390×844, then CDP `Emulation.setDeviceMetricsOverride` {390×500,
mobile:true} shrinks the layout+visual viewport as Chromium does for the
software keyboard. The dock is the bottom child of the `h-dvh` column, so
it rides up: E2E asserts composer and send bottoms ≤ `visualViewport.height`
and send height ≥44 px after the shrink.

**Platform caveat (delta round):** that CDP override is an Android-class
stand-in — Chromium resizes the *layout* viewport above the keyboard (and
`interactive-widget=resizes-content` now requests exactly that in the meta).
iOS Safari instead shrinks only the *visual* viewport: the layout viewport
and the `h-dvh` dock do not move, so on iOS the dock stays behind the
keyboard and `env()` insets do not fix that. iOS ignores
`interactive-widget`, so this wave changes nothing there (BASE-identical);
a visualViewport-driven dock offset would be the iOS remedy and is deferred
(not trivial: it fights the composer's own focus/scroll management). The
manual device check above must include an iOS keyboard observation.

## Carry-in 1 — compaction.spec attempt-1 visibility flake

Root cause (code-traced, three links): the UI renders the optimistic user
bubble **before** the prompt POST returns (`useChatSession.ts:234`), so the
spec's `send()` helper passed while the turn had not started; the follow-up
`chat-status` "Ready" assertion could then pass on the **pre-send** Ready
text (status only flips after the same flush), i.e. before the fake turn
streamed. Sending the next prompt inside that window either queues it
(`queue` delivery, `useChatSession.ts:223`) or trips the soft-cap guard's
`streaming` reason (`context-cap.ts:92`) — in both cases no compaction
happens, the "Context was compacted…" notice never appears, and its
visibility assertion times out. Attempt-1/cold-CPU widens the window
(lazy chunks + parallel workers); warm retries pass. This matches the
recurring attempt-1 symptom exactly; no product bug — the client correctly
queues/Guards, the test mistook an optimistic bubble for a settled turn.

Hardening (test-only, `compaction.spec.ts`): `send()` now additionally
waits for a **new** assistant message (count grows by one when this turn
starts streaming — a repeat `send()` cannot pass on the previous turn's
text, which the first version of this hardening could) carrying the fake's
final streamed sentence ("finishes with a completed message.") — text that
exists only once this turn has actually streamed, after which "Ready" can
only mean this turn finished. Timeout stayed at the suite default (no
inflation). Per the
718cd9a shared-fake lesson, the compaction notice and all
`compaction-*` locators are now scoped to this chat's `transcript` instead
of page-wide text/testid searches. Re-run serial `--workers=1`: 3/3 pass.

## Carry-in 2 — settings-policy delete-focus flake (CI run 49722276443)

Symptom (orchestrator-quoted from the run; the fast job later completed
green on retry — the run's final conclusion is success): test
"focuses the next row Delete button after a confirmed removal"
(`settings-policy.test.tsx:310`) timed out in `waitFor(toHaveFocus)` with
focus on the "Custom rules" `h4`. Verified: `ee19d80..5ed8f18` touches
neither `RulesEditor` nor this test, and the suite passes locally — this
is a load-ordering race, not a regression.

Root cause is **product code**, not merely a tight test wait — a longer
`waitFor` would not have helped, because focus settles *wrongly and
permanently*. `remove()` settled focus with `afterRender` =
`requestAnimationFrame` (`RulesEditor.tsx`, `finally` → `focusDeleteFallback`).
rAF is a paint deadline, not a commit guarantee: under CI load it can fire
before the reload commit lands. At that moment the deleted row is still in
its confirming state (no `rule-delete` button inside it), so the fallback's
else-branch fires and focuses the heading — and nothing ever re-focuses.
The retry-settle-interleave hypothesis does not apply: `remove()` never
registered a `useSettleFocus` intention (only `retryRules` does), and the
received `h4` matches `focusDeleteFallback`'s own fallback line exactly.

Fix (product-code change in this wave, explicitly): `remove()` now
settles through the file's existing `useSettleFocus` machinery — the same
pattern `retryRules` and the sibling editors already use ("post-commit
settle, no rAF": `ScheduleList`, `AgentInstructionsEditor` comments). The
load-bearing guarantee is **registration timing**, not the ready
predicate: the settle intention is registered in `finally`, i.e. only
after `await reload()` has settled, and the accompanying `deleteTick`
state update flushes in the same batch as the reloaded list — so the
settle effect necessarily runs post-commit, displaced-only, to the
successor row's Delete (or the heading when the last row was deleted —
unchanged semantics). The `() => !deleteInFlightRef.current` predicate
mirrors `retryRules`' signature but is vacuously true at registration
(the ref is already cleared there); it is belt-and-braces, not the
guarantee, and an earlier draft of this doc overstated it. The success
test is **unchanged**: the settle now lands in the same commit the test
already awaits via `findByText("read_file")`, so the default waitFor
timeout is sufficient by construction. Evidence: settings-policy 24/24
isolated ×4 runs and 60/60 in a 7-file settings batch; neighbours
(settings-editor-retry etc.) green in the same runs.

Delta-round addition (same flake family, pre-existing): on delete
*failure* the confirm dialog stays open with the error shown, but the
focused Confirm button is `disabled={busy}` during the flight — dropping
focus to `<body>` — and nothing restored it. `remove()` now registers a
displaced-only settle on the failure path too, landing on the dialog's
Cancel (heading only if the row vanished). Pinned in
`settings-editor-retry.test.tsx`: "rules delete failure: focus stays
inside the confirm dialog, never on body" (the success-path test in
settings-policy is untouched). Known unchanged semantics: if the delete
succeeds server-side but the reload fails, focus lands on the stale
row's Delete (the local list is unchanged; re-activating it surfaces the
delete error visibly) — pre-existing, left as-is.

## Tests and gates

- Unit: `test/safe-area-targets.test.tsx` (13 tests after the delta
  rounds; 7 at commit) enumerating the acceptance surfaces by name —
  composer (JS coarse, behavioural), sidebar drawer + nav-approvals +
  session rows, app-bar menu (+ surface switch), header overflow
  (`ChatHeaderActions`), session menu (`ChatMenu`), app-bar safe-area
  classes, viewport meta (cover + interactive-widget) + dock/header
  declaration pins; delta additions pin the palette close/options,
  shortcuts close, Code-surface banner wrapper (DOM), recording pill,
  jump-to-latest, representative dialog/steer/submit declarations, and
  the remaining inset sites (AddMenu, landing, palette/shortcuts
  containers, code bar, skip link, sidebar right, tall dialogs,
  DraftPanel). Committed-wave neighbour batches: 147/147, 105/105, 60/60.
  Delta-round re-runs: safe-area + settings-editor-retry +
  settings-policy + command-palette + approvals-page 68/68; onboarding +
  tasks (activity/schedule-form/page) + apps (page/tools/tool-run) +
  worktrees + search (page/archived) 110/110; memory-page + artifact
  viewer/draft + drafts + install-hint + update-notice + dictation +
  dictation-consent + code-surface + code-parity 96/96. Micro round:
  safe-area (declaration pins for MemoryFactRow panel, login, dictation
  consent, four banner side insets; shortcuts card bound) + memory-page /
  memory-accessibility (DOM pins in the expanded edit/delete panels) +
  login (submit) + dictation + dictation-consent (dialog actions) +
  install-hint + update-notice + offline-state + host-status + app-shell
  99/99. No new test declarations (assertions extend existing cases).
  The host-status batch surfaced one pre-existing failure at HEAD (the
  "directly under the bar" assertion predates the F13 banner wrapper —
  verified failing on the clean tree); its assertion now pins the
  wrapper directly under the bar containing the banner, intent unchanged.
- E2E serial (`--workers=1`): `mobile-safe-area.spec.ts` 4/4 (re-run
  after delta class/meta changes); `compaction.spec.ts` 3/3 (re-run
  after the repeat-send hardening); `mobile-reduced-motion.spec.ts` 1/1
  (the 390 px reduced-motion acceptance).
- Typecheck clean; `lint-i18n` count 0 (no copy changed); build + bundle
  check pass — entry 332,681 bytes, ChatPage 495,982 bytes, both under
  the 500,000 gate (committed wave: 331,350 / 495,810; delta:
  332,192 / 495,982). Long-file count 0 (`RulesEditor` 399/400,
  `safe-area-targets.test.tsx` 399/400 — micro pins added, four header
  expects joined to one line each to stay under the cap). Ratchet 4/4
  PASS; test-count baseline 2762 → 2773 (committed) → 2780 (delta: +6
  safe-area pins, +1 rules delete-failure pin); micro round adds no
  declarations, baseline unchanged at 2780.

## Deferrals and deviations

- **Manual notch check** (named above) needs hardware; declarations are
  pinned instead. Revisit when a device lab exists — the check then
  becomes a screenshot pair, not new code.
- **iOS keyboard**: the dock does not ride up on iOS Safari (visual-viewport
  only shrink; see (c) caveat). A `visualViewport`-driven offset is the
  remedy; deferred as non-trivial against composer focus management.
- **Generic in-flow scroll pages** (settings, library, …) keep their
  `py-6` (24 px) bottom padding: at scroll-end on a home-indicator device
  the last ≈10 px can sit under the indicator. No control is fixed-position
  there (content scrolls clear), so this is cosmetic; edge-to-edge surfaces
  (dock, sheets, panels, dialogs, landing) all carry explicit insets.
- **Dense secondary floors** (audit table) stay at the WCAG 24 px AA
  minimum; raising the named list-row actions to 44 px coarse is possible
  later per-surface without mechanism changes (the variant is in). The
  MemoryFactRow expanded-panel primaries were raised in the micro round
  (sole actions once expanded, not row toggles); its collapsed-row
  toggles stay on the floor.
- **Tall-dialog centered-overflow residual**: at max-height on a
  portrait-notch device the Add/RemoveServer cards can still sit ~23 px
  from the viewport top (vs 16 px before the wrapper insets) — improved,
  not guaranteed; see the (a) table. The other two tall wrappers are
  short centered cards with no cap.
- **Code-surface banner/code-bar double top gap** (general delta N5,
  accepted, no behavior change): while a banner shows on Code, the
  wrapper's top `env()` and the Code bar's own top `env()` stack, leaving
  a cosmetic extra gap — the `empty:pt-0` collapse keeps it to showing
  banners only.
- **Composer `lg:pointer-coarse` for `min-h-11 lg:min-h-0` sites that are
  not class-on-the-same-line** — none exist (verified: all 30 sites carry
  `min-h-11`), so the uniform append covers the whole pattern.
- No deviation from the brief's acceptance list: no-underlap evidence as
  achievable (declaration pins + meta assert + named manual item), audit
  test covers composer/sidebar/app-bar/header-overflow, 360 px E2E green,
  reduced-motion E2E passes.
