# 52 — Long-transcript performance (#92)

Status: implemented on issue #92; decision recorded in
[`docs/decisions/0010-transcript-windowing.md`](../decisions/0010-transcript-windowing.md).
Spec: `docs/spec/03-chat-lifecycle.md` (scroll position), `05-rendering.md`,
`09-accessibility.md` (log semantics, reduced motion, keyboard).

## Measurement first

A deterministic fake fixture seeds 500 complete messages alternating user turns
and `rich:` assistant Markdown (heading, paragraph with bold/code/math, list,
table, TypeScript code block, and a Mermaid diagram every 10th assistant turn).
The fake-only control is `POST /api/__fake/transcript` with
`{ sessionID, count }` (integer 1–500, auth-guarded, 400 on invalid bodies,
404 on unknown session); `FakeBackend.seedTranscript` appends messages with
unique deterministic ids under the next fake message prefix.

Before windowing, opening the fixture mounted all 500 messages: 26,756 DOM
nodes, 25 Mermaid diagrams, ~239 MB heap, ≈5.2 s navigation-to-ready at the
Playwright default 1280×720 viewport, and scrolling 120 px/frame through the
middle averaged ≈448 ms/frame with a ≈4.1 s worst frame. The full table
(before vs after at 390×844 and 1440×900) is in ADR 0010.

## What shipped

- **Windowing math (`apps/web/src/chat/transcript-window.ts`).** Pure helpers:
  estimate a message height from role and text length; compute a tail window
  (at least 24 rows and enough rows for the viewport plus buffer); compute the
  visible index slice from `scrollTop`/viewport with 8-row overscan; centre a
  deep-link target; derive top/bottom spacer heights from stride sums including
  the 24 px flex gap. No new dependency.
- **Window hook (`apps/web/src/chat/useTranscriptWindow.ts`).** Caches measured
  heights per message id, resets on session arrival/switch, computes the
  current slice and spacers, observes scrolling only when the slice changes,
  anchors the first visible row across measurement/window changes, keeps the
  tail window when pinned, and reveals a deep-linked target outside the slice.
  `layoutTick` retriggers settle when any row height changes (including a
  streaming last row).
- **Transcript integration.** `TranscriptRow` measures each mounted message
  with `ResizeObserver` (no-op estimate fallback in jsdom). `MessageItem` is
  memoized and receives stable edit/branch callbacks, position and set size
  (`aria-posinset`/`aria-setsize`). Spacers are `aria-hidden`; the `role="log"`
  live semantics, pinned/unpinned 64 px rule, jump-to-latest, deep-link
  scroll/focus and completion announcement stay intact. `MessageItem` is now
  the only consumer of the edit/branch callback signature `(message) => void`.
- **Bundle placement.** The extra logic pushed `ChatPage` over the 500 kB gate
  (504,459 bytes), so the chat-only Markdown math renderer (`rehype-katex` and
  its KaTeX copy) is split into a named `renderer-markdown` group (≈289 kB)
  imported synchronously by `ChatPage` (≈215 kB), alongside
  `renderer-highlight` (≈162 kB). No lazy Suspense boundary wraps the
  transcript; chat opening and unit tests stay synchronous. Mermaid's own
  KaTeX copy remains in its lazy diagram graph.
- **Explicit limitation.** Off-window messages are not in the DOM: browser
  find-in-page and selection/copy across an unmounted boundary only cover the
  mounted slice until the target is scrolled into view. Per-message copy, chat
  export, search, session folding and completion announcements still use the
  full `Message[]`. Documented in ADR 0010 and here; no fake hidden DOM copy is
  rendered.
- **Fake fixture control.** `POST /api/__fake/transcript` in
  `apps/server/src/fake-controls.ts`, `longTranscriptMessages` in
  `packages/opencode/src/fake-seed.ts`, `FakeBackend.seedTranscript` in
  `packages/opencode/src/fake.ts`.

## After measurements (same fixture, Chromium via Playwright)

| Width | Mounted messages | DOM nodes | Heap | Ready | Avg frame | Max frame |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 390×844 | 40 | 2,267 | ≈53–86 MB | ≈1.7–2.2 s | ≈35 ms | ≈367 ms |
| 1440×900 | 40 | 2,358 | ≈53 MB | ≈1.6–4.5 s | ≈26 ms | ≈217 ms |

The remaining worst-frame spikes come from mounting a newly visible rich
message/diagram while scrolling; steady-state frame cost is down by roughly an
order of magnitude. Streaming a short turn at the bottom of the fixture
(1440×900) completed in ≈1.2 s wall-clock including the fake host's streamed
chunks.

## Tests

- `apps/web/test/transcript-window.test.ts` (3) — tail/scroll/around bounds,
  spacer arithmetic reconstructing total extent, estimates.
- `apps/web/test/transcript-windowing.test.tsx` (2) — 300-message jsdom
  transcript mounts a bounded slice with `aria-posinset`/`aria-setsize` and
  moves the window on scroll/jump-to-latest; a deep link outside the tail
  reveals and focuses its target.
- `apps/web/e2e/long-transcript.spec.ts` (1) — seeds 500 messages through the
  fake control at 390px, asserts bounded mounted rows, top/bottom spacers, no
  page horizontal overflow, scroll-to-top reveals first, jump-to-latest restores
  the tail, middle scroll keeps both spacers bounded, and `/c/:session/:message`
  deep link to the first message reveals/focuses it (`[data-highlighted]`) while
  remaining bounded.
- `apps/server/test/fake-transcript.test.ts` (2) — auth/validation bounds and
  unknown session; seeding 500 rich messages with deterministic unique ids and
  Mermaid at turn 10.
- Existing transcript, subagent, chat-branch, compaction and E2E render/stop
  suites stay green; `pnpm run gates:fast` green (ratchet `test-count` 3012 →
  3020 with these 8 declared tests).
