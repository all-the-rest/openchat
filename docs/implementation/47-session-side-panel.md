# 47 — Session side panel (MV-09)

Status: wave F12 on issue #84. The chat-files block moves out of its inline
seat between header and transcript into a toggleable panel beside/over the
thread; the list, quota and delete confirmation keep their markup.
Spec: `02-information-architecture.md` (shell, header),
`09-accessibility.md` (overlays restore focus), `15-missing-views.md` MV-09.
Code: `apps/web/src/chat/useSessionSidePanel.ts` (hook, static),
`apps/web/src/chat/SessionSidePanel.tsx` (toggle/error-strip/view, lazy),
`apps/web/src/chat/useChatFiles.ts` (the shared files read),
`apps/web/src/chat/ChatFiles.tsx` (content + load-error strip),
`apps/web/src/chat/ChatComposerDock.tsx` (extracted footer, see Bundle),
`apps/web/src/pages/ChatPage.tsx` (wiring).

## Surface map (verified before building)

| Surface | Today (before F12) | Truth found |
| --- | --- | --- |
| (a) Inline seat | `ChatPage` rendered `<ChatFiles sessionID version>` directly under the 52 px chat header; the component fetched `GET /api/sessions/:id/files`, rendered nothing while loading or empty, and an error strip with retry on failure | Transcript height shrank by the block (capped list `max-h-40` with its own scroll) whenever a chat owned a file — MV-09's stated cost on small screens |
| (b) Content | Quota row (`progress` + "x of y used (z%)"), per-file rows (name, archive badge, origin badge, size, download link, Delete button) and a daisy `modal-open` `alertdialog` (autoFocus Cancel, Escape cancels, no Tab trap, focus dropped to `<body>` on cancel) | Rows/quota are the truthful signal the toggle count reuses (`data.files.length`); the delete dialog's missing trap/restore is fixed in the shared content (below) |
| (c) Header | Title block (flex-1, truncating `h1`), secondary controls inline ≥640 px or behind `ChatHeaderActions` below it, then the lazy `ChatMenu` trigger — all icon-buttons are `btn-ghost btn-sm btn-square` with `aria-expanded`/`aria-controls`; `UsagePanel` is the text-button precedent | A visible icon+label toggle fits beside the icon-only menu trigger and stays reachable below 640 px (it is not part of `secondaryControls`, so the overflow menu never swallows it) |
| (d) Transcript scroll | `Transcript` owns the scroller (`data-testid="transcript"`, `overflow-y-auto`, `flex-1 min-h-0`); it re-pins to bottom only when `messages` change and pin state holds. The body column is `max-w-[768px]` centred | Opening a sibling panel cannot reset it as long as the element is not remounted and nothing scrolls it — the panel module never touches it (pinned exactly in E2E, incl. the ≥1024 px reflow) |
| (e) Shell/breakpoints | Tailwind v4 defaults are in force (no breakpoint tokens in `styles.css`): `sm` 640 px and `lg` 1024 px, already read via `useMediaQuery` in `ChatPage` (640), `AppShell`/`AppBarMenu` (1024) and `AddMenu` (640 sheet) | MV-09's three seats map 1:1 onto the existing queries; the sidebar is a static 340 px column at ≥1024 px, so the rail coexists by pushing (see Layout math) |
| (f) Dialog/sheet precedents | `AddMenu` sheet: modal `role="dialog"` + backdrop, Tab trap, Escape/backdrop/close restore to trigger, breakpoint crossing refocuses; `ArchiveSessionDialog`: modal trap owned by the dialog, caller restores to its trigger; `ChatHeaderActions`: non-modal revealed panel focuses the panel on open; `ChatMenu`/`UsagePanel`: popovers close on outside interaction | Sheets follow AddMenu/Archive; the rail follows none of the popovers (it is layout, not an overlay — adjudicated below) |

## What was built

- **One read, three seats.** `useChatFiles` is the former `ChatFiles` load/
  delete logic extracted verbatim (status/data/`loadedSession` guard,
  reload token, confirm-delete, retry); `ChatFilesContent` is the former
  list/quota/delete markup, with the outer section chrome and its `h2`
  dropped only in the panel seat (`embedded`, `showHeading={false}` — the
  panel supplies the heading) and the list's own `max-h-40` scroll dropped
  there too (the panel is the scroller). The former standalone `ChatFiles`
  inline component was mounted nowhere in production and is removed: its
  suite now drives the hook + `ChatFilesContent` through a harness that
  replicates only its chrome/guards (the session-panel pattern), so the
  panel is the single production seat and cannot drift from a test-only
  copy. The content is identical apart from the dialog trap/restore and
  in-flight focus parking it now carries everywhere. A session switch
  clears `pendingDelete`/`deleting`/`deleteFailed` in the hook and
  invalidates any in-flight delete (a flight generation), so no dialog —
  and no Confirm — can leak from one chat into the next.
- **Hook + lazy presentation** (the `PermissionCard value={...}` and
  `ChatMenu` lazy precedents): `useSessionSidePanel` (static) owns open
  state, the seat, the files read and every focus seat rule; `ChatPage`
  passes the controls object to `SessionSidePanelToggle` (header),
  `SessionSidePanelLoadError` (the old strip seat under the header) and
  `SessionSidePanelView` (beside its main column), all lazy from
  `SessionSidePanel.tsx`. The composer footer moved to
  `ChatComposerDock.tsx` unchanged so `ChatPage` stays under the 400-line
  gate (399 → 393 lines after the lazy wiring; the 1024px squeeze fix
  below brings it back to 399).
- **Toggle.** Rendered only when the loaded read for the current session
  has files — honest absence while loading, when empty, and when the read
  failed with nothing stale (then the error strip shows instead, as
  before). Icon + visible label (`files.title`) + count badge from the
  same loaded list (no extra fetch); accessible name is the visible text,
  e.g. "Files 2". `aria-expanded` always; `aria-controls` only while open
  (the F8 lesson); `aria-haspopup="dialog"` in the sheet seats, omitted
  for the rail.
- **Hosts.** `ChatPage`'s root became a row: the main column (header,
  error strip, transcript, composer dock) keeps its `min-w-0 flex-1`
  shape and the 768 px centred transcript/composer columns; the panel
  view is its sibling. The `h1` gained `tabIndex={-1}` + `outline-none`
  as the panel's focus fallback target (the NotFound heading precedent).
  Switching sessions closes the panel (the next chat's count decides the
  toggle), and a stale response can never resurrect it (`loadedSession`
  guard carried over). The force-close settles focus displaced-only (see
  Focus contracts): focus inside the closing panel lands on the new chat's
  `h1` — adjudicated over the new toggle, which may honestly be absent
  while the new chat's read is in flight — and live focus elsewhere
  (composer, sidebar) is never stolen.

## Layout math (pinned)

- **Rail ≥1024 px:** `w-[320px]` (`w-80` band) static `aside` with
  `border-s`. Shell math at the breakpoints: sidebar 340 px + rail 320 px
  leave the main column 364 px at exactly 1024 px viewport, 620 px at
  1280 px, and the full 768 px thread cap only from 1428 px up. The
  transcript body is `w-full max-w-[768px]`, so it reflows narrower —
  never wider than the column, never overflowing (E2E asserts body
  ≤768 px, transcript right edge ≤ rail left edge, no document
  horizontal overflow at 1280 px). The header squeezes with the column:
  below 1428 px with the rail open, the inline secondary controls
  (context meter, usage, model/agent selects) plus the toggle and
  session menu exceed the main column and overflow under the rail
  (verified at exactly 1024 px), so they move behind the existing
  `ChatHeaderActions` overflow trigger — the narrow-width seat — until
  1428 px (or rail close) restores the inline seat. Sheet/full-screen
  seats overlay, so they never squeeze the header and keep the inline
  seat. Unit pins (`mobile-flow`) cover both: rail-open at wide widths
  turns the inline rendering off and close restores it, sheet-open leaves
  it inline. The 1024px E2E pins
  toggle/menu/composer boxes left of the rail, transcript body ≤768 px,
  no horizontal overflow, and the inline seat's return on close.
- **Sheet 640–1023 px:** full-height right sheet `w-[min(368px,100vw)]`
  over a `bg-scrim` backdrop (the AddMenu sidebar-sheet seat, at the
  sidebar's `min(340px…)`-adjacent width band).
- **Full-screen <640 px:** `fixed inset-0` dialog, back button leading
  the header row, content scrolled in its own container with safe-area
  bottom padding. At 360 px the panel box is exactly the viewport width;
  no horizontal overflow (E2E).

## Focus and scroll contracts (adjudicated)

- **Open** focuses the panel heading (`tabIndex={-1}`) in every seat —
  the `ChatHeaderActions` revealed-panel precedent, aimed at the heading
  rather than a download/delete control — and re-seats it on a breakpoint
  crossing while open (the AddMenu sheet precedent; the hook state,
  including a pending delete confirmation, survives the crossing because
  the read lives above the seats).
- **Sheets** are modal: `role="dialog" aria-modal="true"
  aria-labelledby` the heading, Tab trapped inside the panel element
  (links included — the panel contains download anchors, so the trap
  selector is the AppShell `FOCUSABLE` set, not buttons-only; the
  `indexOf(active) <= 0` wrap also catches Shift+Tab from the initial
  heading focus, which is inside the panel but outside that set), backdrop
  click (sheet only), Escape, close/back all restore focus to the toggle.
  The toggle carries `min-h-11 lg:min-h-0` (the F7 settings pattern):
  44 px below `lg` — it fits the 52 px header at 390 px with the title
  truncating (E2E-pinned rendered height) — and the dense `btn-sm`
  height at `lg`+, matching every other header control there: the
  session-menu trigger beside it stays `btn-sm` at ≥1024 px even on a
  coarse pointer, and the `pointer: coarse` sizing remains the
  composer's primary-input exception, so the header row stays uniform
  rather than singling this button out.
- **Rail** is a layout column, not a popover: no trap, no outside-close
  (clicking or tabbing into the thread keeps it open — the popover
  precedents `ChatMenu`/`UsagePanel` do not apply to a persistent
  complementary landmark), and Escape closes it only when focus is
  inside the panel, so composer Escape keeps its meaning there. Close
  restores focus to the toggle.
- **Delete confirmation** keeps its markup and gains the modal contract
  it lacked: Tab wraps between Cancel/Confirm, Escape/cancel return
  focus to that file's Delete button (its invoker), and confirming parks
  focus on the dialog container so Tab stays trapped while the write is
  in flight (both buttons disabled). `aria-describedby` associates the
  body naming the file with the dialog (the ArchiveSessionDialog
  precedent). A crossing-displaced invoker is re-resolved by the stored
  file name recorded on activation (`data-focus-artifact`), never by
  accessible name — two files can share a displayName, and a unit pin
  de-duplicates exactly that case. The row Download/Delete controls and
  the dialog Cancel/Confirm carry the same `min-h-11 lg:min-h-0`
  treatment as the toggle (44 px below `lg` in the panel seat; dense
  heights at `lg`+). While a delete is in flight (both buttons disabled)
  Tab/Shift+Tab are `preventDefault`-parked on the dialog container
  (`tabIndex={-1}`) instead of escaping behind the modal — the panel trap
  defers to the dialog, so the dialog must own that case itself.
  Inside a sheet the
  panel defers Escape/Tab to the dialog while it is up, so the stack
  settles dialog-first. A confirmed delete that leaves files behind
  settles focus on the panel heading; deleting the **last** file closes
  the panel with the toggle and lands focus on the chat heading (never
  `<body>`) — displaced-only: the heading takes focus only when focus
  was lost to the unmounting panel/dialog (or sits on `<body>`), never
  stolen from live focus elsewhere. Pinned both ways: focus parked in
  the dialog lands on the `h1`, and focus moved to the composer during
  the delete flight stays in the composer through completion.
- **Session switch** force-closes the panel under the same displaced-only
  rule (adjudicated in Hosts): focus on the dialog/panel heading lands on
  the new chat's `h1`; focus in the composer (or anywhere live outside
  the panel) is untouched. The hook clears the old chat's pending delete
  in the same flush, and a delete already in flight settles to a no-op
  generation — it cannot resurrect a dialog, reload, or wedge
  `deleting` in the new chat (all pinned, incl. Confirm being absent for
  the stale file and a fresh delete working normally after reopening).
- **Scroll:** the transcript element is never remounted and the panel
  never scrolls it; at 390 px (overlay) and 1280 px (pushing rail with
  reflow) E2E pins `scrollTop` exactly equal before open, while open,
  and after close. The panel scrolls its own content area in every seat.

## Bundle

Entry chunk 329,738 bytes (F11 reported ~329,670; +3 catalogue keys).
ChatPage chunk **495,233 bytes** (limit 500,000; headroom 4,767) with the
panel as its own lazy chunk of 8,903 bytes (`SessionSidePanel-*.js`),
measured on the current tree after the accessibility + F1–F6 fix rounds
(the removed standalone wrapper's markup no longer rides the lazy chunk).
Honest iteration note: the first build with statically imported panel
components measured 502,031 bytes and failed `check-bundle`; splitting
the hook static / components lazy (and the content out of the static
chunk via `useChatFiles.ts`) brought it back under — the F11 "~495 kB"
was approximate; the exact pre-wave number was not recorded, so no delta
smaller than the 502,031 → 495,233 recovery is claimed.

## Deferrals

- **No default-open rail.** Spec 15 MV-09 left keeping the inline block as
  the ≥1024 px default-open state conditional on profiling; no profiling
  was run, so the panel is closed by default in every seat behind one
  uniform toggle (predictable, and the transcript keeps its height
  everywhere). Revisit only with measured evidence.
- **Artifacts are not in the panel.** MV-09's "(files/artifact rail)" is
  scoped by its own layout text to the existing `ChatFiles` content; the
  artifact surfaces stay in `/library`, `/images` and message cards
  (F11). The seat can host them later without changing the toggle.
- **No global files signal.** The toggle count is per-chat by necessity
  (the per-session read is the only files endpoint, F11 deferral);
  sidebar-level file counts would need that endpoint first.
- **Panel width is a product token, not a reference measurement** (no
  OBS-020 values are claimed or reused; the 320 px rail and 368 px sheet
  follow the app's own width bands).
- **Viewport safe-area fit** stays with #85; referenced here only.

## Tests

- Unit (`test/session-side-panel.test.tsx` 11 + `session-panel-harness.tsx`
  shared seats — since extended with a session-switch rerender and a
  composer stand-in — `test/session-side-panel-delete.test.tsx` 11): toggle
  absence while loading/empty and count/`aria-controls`-only-when-open
  wiring; load-error strip + retry recovery; rail complementary naming,
  heading focus, close/Escape restore, toggle-click displaced-only close,
  no trap/outside-close/Escape-from-outside; sheet dialog semantics,
  backdrop, Tab wrap incl. Shift+Tab from the initial heading focus,
  Escape/backdrop restore; full-screen back
  affordance (no backdrop/close) incl. Shift+Tab from the heading
  wrapping past the leading back button (first in the full-screen seat);
  delete-dialog trap + invoker restore in
  sheet and full-screen seats, last-file close with heading fallback,
  non-last delete settling on the panel heading and Shift+Tab wrapping
  from that refocus, breakpoint crossing
  with the dialog open keeping focus in it (and cancel re-resolving the
  invoker in the new seat by stored file name — pinned with two rows
  sharing one displayName), Tab parked in the dialog while a delete
  write is in flight; session switch with the dialog open (dialog gone,
  panel closed, displaced focus on the chat `h1`, no dialog/Confirm
  resurrecting in the new chat), session switch with focus in the
  composer (never stolen), a delete in flight across the switch settling
  as a no-op, and last-file completion after the user moved focus to the
  composer during the flight (no steal to the `h1`); breakpoint crossing
  re-seat/refocus; German toggle/heading/back copy.
- Existing suites: `chat-files.test.tsx` (13 total) is ported from the
  removed standalone wrapper to a hook + `ChatFilesContent` harness
  replicating its chrome/guards, retaining the dialog trap/invoker pin
  and the `aria-describedby` linkage, `min-h-11 lg:min-h-0` classes and
  `data-focus-artifact` pins, plus a session-switch pin discarding an
  open dialog; neighbours `chat-session`, `session-actions`,
  `a11y-focus`, `chat-branch`, `compaction-ui`, `composer-add-sheet`,
  `composer-add-menu` pass unmodified, and `mobile-flow` (6 total) gains
  the two F1 header pins above (53 tests across the neighbour set).
  `uploads` E2E opens the panel before its row assertions (the only E2E
  seat change, both byte-exact download tests).
- E2E (`e2e/session-panel.spec.ts`, 4 tests, fake backend): at 390 px
  with touch the toggle (rendered ≥44 px tall) tap opens the full-screen
  panel (heading focused, file row visible, Download/Delete rendered
  ≥44 px tall), back tap and keyboard Enter/Escape
  open/close with focus on the toggle and transcript `scrollTop`
  byte-identical across all three states; at 360 px no horizontal
  overflow with the panel open and the panel fits the viewport; at
  1280 px the rail opens beside the thread (≤768 px body, edges pinned,
  no overflow), scroll preserved, close restores toggle focus; at
  exactly 1024 px the rail-open header fits without overflow or
  clipping (toggle/menu/composer boxes left of the rail, secondary
  controls in the overflow seat, inline seat restored on close).
- Gates run for the fix rounds: web typecheck, `lint-i18n` (1130 messages,
  +3 keys, parity), targeted unit suites above, `session-panel` E2E
  re-run (4 tests), full web build + bundle check (numbers above),
  long-file count 0, ratchet test-count baseline 2730 → 2760 (+26 unit
  including the inline dialog pin, the duplicate-displayName invoker pin
  and the F1–F3/F6 pins, +4 E2E).
