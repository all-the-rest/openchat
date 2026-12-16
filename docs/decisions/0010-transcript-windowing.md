# ADR 0010 — Transcript Windowing

**Status:** accepted (owner decision 2026-12-15; implemented #92, 2026-12-16)
**Deciders:** owner, orchestrator

## Context

The chat transcript rendered every message in the session. Long sessions
(hundreds of rich messages with tables, code, math and Mermaid) multiplied DOM
nodes, heap and Markdown/diagram work during initial render and scrolling. The
owner confirmed that virtualization is wanted regardless of the numbers: only
the visible slice of the transcript plus a buffer should be mounted. The step-1
measurement was still required to size the implementation and record the
before/after evidence, and the browser scroll/selection/focus behaviour had to
be pinned first. Because the owner made true windowing mandatory regardless of
the numbers, the issue's `content-visibility: auto` intermediate trial was not
a decision gate; the required measurements are recorded below.

## Measurements (deterministic fake fixture)

Fixture: 500 alternating user/assistant messages reusing the `rich:` Markdown
shapes (headings, lists, tables, code blocks, math, and a Mermaid diagram every
10th assistant turn), seeded through the fake-only
`POST /api/__fake/transcript` control. Measurement ran in Chromium against the
fake BFF via Playwright; "scroll frame" samples 60 animation frames while
scrolling 120 px per frame through the middle of the transcript.

| Metric | Before (full mount, 1280×720) | After (390×844) | After (1440×900) |
| --- | ---: | ---: | ---: |
| Mounted messages | 500 | 40 | 40 |
| Mermaid diagrams mounted | 25 | 2 | 2 |
| Total DOM nodes | 26,756 | 2,267 | 2,358 |
| JS heap (`performance.memory`) | ≈239 MB | ≈53–86 MB | ≈53 MB |
| Ready time (navigation → last message visible) | ≈5.2 s | ≈1.7–2.2 s | ≈1.6–4.5 s |
| Average scroll frame | ≈448 ms | ≈35 ms | ≈26 ms |
| Worst scroll frame | ≈4.1 s | ≈367 ms | ≈217 ms |
| Streaming a new short turn (send → completed) | not re-measured after | ≈1.2 s | — |

The before numbers were captured with the same fixture before the windowing
change. Ready time includes navigation and Vite dev serving, so it varies
between runs; the DOM/heap/mounted counts are deterministic.

## Decision

1. **Custom message window, no virtualization dependency.** The transcript keeps
   the full `Message[]` in state (session folding, completion announcements,
   export and search continue to see the complete list) but mounts only the
   visible index slice plus `TRANSCRIPT_OVERSCAN = 8` messages on each side.
   `tailWindow` keeps at least 24 messages and enough rows to cover the viewport
   plus a buffer; `windowForScroll` follows `scrollTop`; `windowAroundIndex`
   serves deep links. Pure layout math lives in
   `apps/web/src/chat/transcript-window.ts`.
2. **Measured heights plus deterministic estimates.** Each mounted row is a
   `TranscriptRow` observed by `ResizeObserver`; it reports its real height to
   the hook. Unmounted rows use bounded estimates from role and text length.
   Top/bottom spacers (aria-hidden) reconstruct the full scroll extent from the
   same stride sums, so the scrollbar and jump-to-latest stay honest.
3. **Scroll anchoring.** The hook stores the first visible row's id and
   viewport-relative top when the window changes. After React commits layout
   changes it adjusts `scrollTop` by the row's delta, so newly measured rows
   above the reader and streaming/measurement growth never move the reading
   position. Pinned-to-bottom behaviour is unchanged (>64 px threshold, new
   messages, stream growth and jump-to-latest return to the tail). `MessageItem`
   is memoized with stable edit/branch callbacks so overlapping mounted rows do
   not re-render while the window moves.
4. **Accessibility and navigation.** The mounted articles carry
   `aria-posinset`/`aria-setsize` for the full transcript, keeping screen-reader
   order/position; completion and streaming announcements still read the full
   message list. A deep link/search target outside the window reveals its slice
   first, then scrolls/focuses exactly as before.
5. **Explicit limitation.** Messages outside the mounted slice are not DOM
   nodes. Browser find-in-page and selection/copy across an unmounted boundary
   therefore only see the mounted slice; scrolling the target into view (or the
   per-message copy actions, export and search) works normally. This limitation
   is documented rather than faking a full DOM.
6. **Chunk placement.** The transcript windowing code pushed the statically
   imported `ChatPage` chunk over the 500 kB gate (504,459 bytes). The chat-only
   Markdown math renderer (`rehype-katex` and its KaTeX copy) now rides a named
   `renderer-markdown` group (≈289 kB) imported synchronously by `ChatPage`
   (≈215 kB), alongside `renderer-highlight` (≈162 kB); no lazy Suspense
   boundary wraps the transcript, so chat opening and unit tests render
   synchronously. Matching the `rehype-katex` wrapper rather than all `katex`
   packages keeps Mermaid's own KaTeX copy (≈259 kB) in its lazy diagram graph.

## Consequences

- Long histories remain bounded in DOM/heap work regardless of message count;
  scroll position and deep links are preserved at the cost of the documented
  find-in-page boundary limitation.
- The fake backend gains a deterministic, bounded fixture control
  (`POST /api/__fake/transcript`, 1–500 complete rich messages) for E2E and
  future performance checks; it is registered only in fake mode behind the
  usual auth guard.
- No new runtime dependency or WASM/canvas virtualization path was added;
  measurements remain reproducible against the fake fixture.
