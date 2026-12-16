# 43 — Composer add-menu panel and mobile attachments sheet

Status: wave F8 on issue #79 (MV-02). Implemented truthfully with the row set
every host can serve today (Add files only); optional capability rows are
deferred with the exact contract/port work they need — see Deferrals.
Spec: `04-composer.md` (Add menu, Mobile composer), `09-accessibility.md`,
`15-missing-views.md` MV-02. Code: `apps/web/src/chat/AddMenu.tsx` (new),
picker extracted out of `AttachmentChips.tsx` (chips only there now),
one-line seat change in `Composer.tsx`.

## Surface map (verified before building)

| Surface | Today (before F8) | Truth found |
| --- | --- | --- |
| Attach trigger | Paperclip icon button (`data-testid="attach-button"`, `btn-ghost btn-sm btn-circle`) in `AttachmentPicker`, rendered only when the composer has a `sessionID` (chat page); landing composer has none and shows no attach control | Click invoked the hidden file input directly (`input.click()`); no menu, no `aria-expanded` |
| Picker | Hidden `<input type=file multiple accept=…>` in the same component; `onChange` → `useAttachments.addFiles` (immediate upload, chips) and clears the input value | No explicit focus restore after picker cancel/complete existed; focus behaviour was whatever the browser did with the programmatic input click |
| Drag/drop, paste | `Composer` dropzone (`onDrop`) and textarea `onPaste` call the same `addFiles` | Unchanged by F8 |
| Attachment chips | `AttachmentChipList`: name, size, uploading state, mapped i18n error, remove button | Unchanged by F8 |
| Model popover | `ModelPicker.tsx`: button + panel (`aria-haspopup=menu`, `aria-expanded`), pointerdown-outside closes, Escape and choice return focus to the trigger, arrows wrap | A menu precedent anchored **below** its trigger (`top-full`) |
| Session menu | `ChatMenu.tsx`: `role=menu`, focus first item on open, Arrow/Home/End wrap, Tab-out closes `close(false)`, Escape `close(true)`, outside pointerdown/focusin `close(false)` (displaced-only, focus not stolen) | The menu contract F8 reuses verbatim |
| Dialogs | `ArchiveSessionDialog` (modal `alertdialog`, Tab trap, Escape=cancel, caller restores focus); `UsagePanel` (non-modal `role=dialog` popover) | The sheet's modal-dialog + trap precedent is `ArchiveSessionDialog`; there is **no bottom-sheet precedent anywhere in the app** (searched `apps/web/src`) |
| Breakpoints | Tailwind `sm` = 640px (spec 08). `ChatPage` uses `(min-width: 640px)`; the shell/code surfaces use 1024px. Coarse pointers: `Composer` itself reads `(pointer: coarse)` and enlarges its action targets to 44px; `mobile-flow.test.tsx` stubs both queries | F8 uses the same two queries: wide ≥640px → panel, below → sheet; coarse → 44px rows/trigger |

## Capability adjudication (per host)

A further row may appear only when the capability is **shipped, supported by
the active agent/model, and configured on the current host**, and activating
the row does something real (a toggle that changes the send, or a working
panel). Search of `packages/contracts`, `packages/opencode` (port +
fake/hans/live adapters), `apps/server` routes and `apps/web` composer code:

| Candidate row | Contract / port signal | fake | hans | live | Verdict |
| --- | --- | --- | --- | --- | --- |
| Web search | `PromptRequest` (`packages/contracts/src/index.ts:212`) carries only `text, delivery?, model?, variant?, agent?`, and `PromptInput` (`packages/opencode/src/index.ts:57-74`) adds only `id?`/`modelRef?` to the same fields — **no per-prompt tool/Web-search toggle exists to send on either shape**. `InfoResponse` has no web-search flag. The only web signal is `GET /api/search` `available[]` for the Search page (live: `websearch.providers()` length > 0, `packages/opencode/src/live-search.ts:150`; hans: web explicitly absent, `HANS_SEARCH_SOURCES = [chats, workspace]`; fake: reported available unless scenario-disabled) | Search page only | never | Search page only | **Omit.** A composer row could not change the send; navigating to Search or inserting hint text would fake a mode. Needs a `PromptRequest`/`PromptInput` field + adapter semantics on all three hosts + an `InfoResponse` (or equivalent) availability signal that costs no web query to read |
| Image generation | No port method, no contract type, no BFF route. Architecture (`02-opencode-integration.md` §Image generation) describes the host API (`experimental.generate.image`, needs an explicit image model + artifact persistence) and says to hide the feature when `model.list({types:["image"]})` is empty — that list is not in our model contract (`ModelInfo.capabilities.image` is image **input**) | absent | absent | host API exists upstream, unexposed | **Omit.** Needs a port method + contract + persistence/gallery surface first |
| Deep research | Nothing in contracts, port, adapters, routes or UI | absent | absent | absent | **Omit.** No signal exists at any layer |

Result: on **every** host today the truthful row set is exactly one row —
Add files — so the desktop panel and the mobile sheet both render that row
alone (no empty section headers, no fake-disabled placeholders). The rows are
rendered from one shared row element, so the same-rows acceptance holds by
construction and is pinned by tests at both breakpoints; a future capability
row joins that one list only with its contract/port/signal shipped.

## What was built

- **Seat**: `ComposerAddMenu` (`chat/AddMenu.tsx`, new module so the composer
  stays small) replaces `AttachmentPicker` in `Composer`'s action row,
  still gated on `sessionID`. The hidden input, `accept` list and
  change→`addFiles` handling moved identical apart from the added refocus
  line in the change handler (`triggerRef.current?.focus()` after a
  completed pick — see Keyboard/focus below); invocation is now the menu
  row, which refocuses the trigger before `input.click()`, instead of the
  old paperclip click. Drag/drop and paste still call the same `addFiles`,
  and chip rendering is unchanged apart from the picker extraction from
  its former file. The trigger keeps `data-testid="attach-button"` and its
  "Attach files" name, gains `aria-haspopup`/`aria-expanded`, and
  `aria-controls` **only while open** (omitted when closed — no dangling
  IDREF to a panel that is not rendered), and its icon becomes `PlusIcon`
  per spec 04's plus button (the paperclip moved onto the Add files row).
- **Desktop panel (≥640px)**: `role=menu` anchored above the trigger,
  `bottom-full`, composer-column geometry measured from the
  `composer-dropzone` owner on open/resize (panel width = min(768px,
  composer width), right edge aligned to the composer's right edge;
  a viewport-capped CSS fallback covers the pre-measure frame and
  zero-rect environments — see the fallback residual under Deferrals),
  max-height
  378px with an inner scroll area (spec 15), `rounded-composer` +
  `border-subtle` + `bg-elevated` + `shadow-lg` tokens. The single row is a
  `menuitem` here, `min-h-9` (36px) on fine pointers, `bg-hover` highlighted
  as the default target, `rounded-card` (the spec 08 add-menu `radius-md`
  band, 16px), label + one-line muted description, paperclip icon.
- **Mobile sheet (<640px)**: `role=dialog` + `aria-modal=true` +
  `aria-labelledby` on its own heading ("Add to message"), fixed bottom
  sheet full width (`inset-x-0 bottom-0`), rounded top corners, safe-area
  bottom padding, a visual drag handle, a labelled close button, and a
  scrim backdrop (`bg-scrim`). The same visual row renders as a plain
  `<button>` here — no `menuitem` role, since the dialog has no menu
  ancestor (an orphan menuitem would be invalid owned-element semantics);
  desktop keeps `menuitem` under its `role=menu`. Rows and the
  trigger/close targets are `min-h-11` (44px) on coarse pointers.
- **Keyboard/focus** (the `ChatMenu` contract, both presentations):
  Enter/Space on the trigger opens natively; focus moves to the first row;
  ArrowUp/Down/Home/End wrap between rows. Escape closes and returns focus
  to the plus button; an outside pointerdown/focusin closes displaced-only
  (focus stays where the user put it — never stolen back). Close-by-action
  (Add files) focuses the plus button **before** `input.click()`, the change
  handler refocuses it after a completed pick, and a native `cancel`
  listener (React has no typed `onCancel` for file inputs) refocuses it
  after a cancelled pick — on the action path focus does not drop to
  `<body>` except in a browser that neither restores focus to the
  pre-focused trigger after its picker closes nor fires the input
  `cancel` event (residual, not pinned on such a browser).
  Crossing the 640px breakpoint while open remounts the row in the other
  presentation; the focus effect therefore also depends on the presentation
  signal (`sheet`), so focus lands on the new row instead of dropping to
  `<body>` (Escape recovery already existed). The trap and menu statements
  above therefore hold across a crossing, not just at open: after crossing
  into the sheet, focus is on the sheet row and Tab is trapped inside the
  sheet; after crossing back, focus is on the desktop `menuitem` and the
  desktop menu contract (edge-Tab closes displaced-only) resumes. The sheet
  additionally traps Tab between its close button and rows
  (`ArchiveSessionDialog` pattern), and its backdrop dismissal restores
  focus to the trigger (spec 15 acceptance; the backdrop is a dismissal
  target, not a displaced-to control). Backdrop dismissal listens to
  `click`, not `pointerdown`: the mousedown focus default that follows a
  pointerdown would otherwise undo the restore (found by the 390px E2E).
- **i18n**: four new keys in `composer.*` (`addFiles`, `addFilesHint`,
  `addMenuTitle`, `addMenuClose`), en source + de translations shipped
  through extract/compile (1111 messages, parity clean).

## Bundle

The ChatPage chunk is unchanged at 495,280 bytes (verified before/after):
`Composer` is shared with the eager landing route, so the new module rides
the entry chunk, which grew 321,841 → 326,160 bytes (+4,319). Both chunks
stay under the 500,000-byte gate (`check-bundle` exit 0). No lazy split was
needed; making `AddMenu` lazy would have left the trigger unmounted until
its chunk arrived.

## Deferrals and deviations

- **Web search / image generation / deep research rows**: deferred until
  each has a shipped contract + port/adapters + host configuration signal
  and a real send-affecting (or otherwise working) activation — table
  above names the exact missing pieces per capability.
- **Landing-page attach**: the landing composer has no `sessionID`, so it
  still shows no add button (pre-existing behaviour; uploads are keyed to a
  session). MV-02's "(landing + chat)" route note is met for chat; adding
  pre-session attachment would change the send/create flow and is out of
  scope here.
- **Sheet drag-to-dismiss gesture**: the handle is visual; dismissal is by
  close button, backdrop, Escape or action. No pointer-drag physics was
  invented for a one-row sheet.
- **Panel width on the desktop**: spec 15 measures to the composer column;
  the measured-right-edge implementation matches that at ≥640px in real
  browsers (width = min(768px, composer width), right offset aligning the
  panel's right edge to the composer's right edge, re-measured on resize).
  Residual, confined to the fallback: before that measurement lands (the
  pre-measure frame after open) and in zero-rect environments (tests/SSR),
  the panel is right-anchored to the trigger (`end-0`) with width
  `min(48rem, calc(100vw - 2rem))`. The trigger sits left of the composer's
  right edge (the send button is beyond it), so at viewports where that
  width is viewport-capped (roughly 640–800px, where the composer column
  fills the width) the fallback's left edge can extend past the viewport's
  left edge for that one frame; in zero-rect environments it simply stays
  trigger-anchored because there is no layout to measure. The measured
  path is unaffected and lands the panel exactly on the composer column.
  No clean CSS-only clamp exists: guaranteeing a non-negative left edge
  while right-anchored to the trigger would need the trigger's own
  viewport inset, which CSS cannot read (percentages resolve against the
  trigger wrapper, `vw` against the viewport width alone), and a guessed
  fixed reserve would either still overflow with a wider action row
  (dictation, coarse 44px targets) or push the panel past the right edge.
  Deviation risk is therefore confined to that fallback frame/environment,
  as recorded here rather than papered over with a guessed clamp.
- **Roving tabindex (desktop menu)**: deferred, deliberately. There is a single
  row today, so a roving index can never leave 0: the wiring would be
  unprovable scaffolding beside `tabIndex=0`, and the hand-rendered row
  element (not a data-driven list) must be revisited when a second row
  arrives anyway. It would also diverge `AddMenu` alone from the pinned
  `ChatMenu`/`AppBarMenu` contract (every menuitem naturally tabbable;
  edge-Tab closes displaced-only, outside focusin closes) without a
  cross-menu decision on Tab-from-active semantics. Revisit trigger: when
  a second row ships — convert the rows to a list, make only the active
  menuitem tabbable, update it together with arrow/Home/End focus, and pin
  the multi-row behaviour (ideally aligned across menus). Sheet buttons
  keep natural tab order regardless (the dialog tab trap owns Tab there).
- **Spec 04 wording**: the Add-menu focus bullet now spells out the
  displaced-only outside-close and the sheet backdrop/Tab behaviour this
  wave shipped (docs/spec/04-composer.md).

## Tests

- Unit (`composer-add-menu.test.tsx` desktop + `composer-add-sheet.test.tsx`
  sheet/crossing — split so neither crosses the 400-line ratchet ceiling;
  15 tests total): desktop
  open/`aria-expanded` flip/first-row focus/highlight, Add files invokes the
  picker input click + closes + focus back on the trigger, pick-after-action
  still uploads and refocuses, Escape focus return, outside-click displaced
  focus (textarea keeps focus), trigger toggle + arrow wrap (Home/End
  pinned as no-ops on the single row: focus and open state unchanged),
  sheet dialog
  semantics + heading name, same row set desktop-vs-sheet (rendered at both
  matchMedia stubs and compared), coarse sheet row `min-h-11`, sheet Escape,
  backdrop click focus restore, Tab trap both directions, close button,
  German catalogue. Fix-round pins added: `aria-controls` omitted while
  closed and present while open (both presentations, pointing at the open
  panel/sheet); the sheet row queried by button role/name with **no**
  menuitem anywhere in the sheet (desktop still pins `menuitem`), both rows
  at `rounded-card`; picker `cancel` refocus (focus moved away, native
  `cancel` dispatched on the hidden input, trigger refocused); desktop Tab
  out of the row closes displaced-only (focus not forced to the trigger,
  mirroring the `ChatMenu` pin); and a live-matchMedia breakpoint crossing
  while open in both directions, each time landing focus on the remounted
  row (menuitem on desktop, plain button in the sheet). Existing suites
  pass unmodified: `composer-attachments` (pick/drop/paste/chips),
  `composer`, `mobile-flow`.
- E2E (`apps/web/e2e/composer-add-menu.spec.ts`, 4 tests + updated
  `uploads.spec.ts`): 1280px panel rows/bounds incl. right-edge alignment
  with the composer, keyboard-only Enter→row→Escape→trigger focus, real
  `filechooser` from the Add files row → chip + trigger focused, 390px touch
  sheet same rows (queried as a button by name, zero menuitems), row height
  ≥44px, no horizontal overflow, backdrop tap closes with focus restored.
  `uploads.spec.ts` picker tests now open the picker through the menu row
  (the one legitimate invocation change); drop/paste/reject/in-flight tests
  are unmodified.
- Gates: web typecheck, lint-i18n parity, bundle check (above),
  long-file count unchanged at 0 (new module is 310 lines; the sheet tests
  were split into `composer-add-sheet.test.tsx` so neither test file crosses
  the 400-line ceiling as the fix-round pins landed;
  `AttachmentChips.tsx` shrank 114 → 78 by the picker extraction).
