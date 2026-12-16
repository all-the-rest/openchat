import { useEffect, useRef, useState } from "react"
import type { RefObject, UIEvent } from "react"

/**
 * Per-page scroll positions for the library seats (#83). Each page owns its
 * scroll container (the shell `<main>` itself never scrolls), so the window
 * `scrollY` the browser would restore on Back is always 0 here; the position
 * that matters is the container's `scrollTop`. It is kept in `sessionStorage`
 * keyed per page — surviving the viewer round trip and a tab reload, never
 * leaking into another tab — following the drafts storage precedent
 * (`chat/drafts.ts`): best-effort, guarded, never throws into rendering.
 */
export const LIBRARY_SCROLL_KEY = "openchat.scroll.library"
export const IMAGES_SCROLL_KEY = "openchat.scroll.images"

/**
 * The artifact a seat's row/thumbnail activated, per page (the opener the
 * return focus lands on — see `useRestoreFocus`). Separate keys from the
 * scroll positions so each seat restores its own opener.
 */
export const LIBRARY_FOCUS_KEY = "openchat.focus.library"
export const IMAGES_FOCUS_KEY = "openchat.focus.images"

/** Hard ceiling for a restored position: above any real page height, but a
 * poisoned stored value can never ask the browser for an absurd scroll. */
export const MAX_SCROLL_POSITION = 100_000

const ARTIFACT_ID_RE = /^[0-9a-f]{64}$/

function defaultStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Stored position for `key`; missing, malformed or negative reads as 0,
 * and a huge poisoned value is clamped to `MAX_SCROLL_POSITION`. */
export function readScrollPosition(
  key: string,
  storage: Storage | null = defaultStorage(),
): number {
  if (!key || !storage) return 0
  try {
    const value = Number(storage.getItem(key))
    return Number.isFinite(value) && value > 0
      ? Math.min(Math.round(value), MAX_SCROLL_POSITION)
      : 0
  } catch {
    return 0
  }
}

export function saveScrollPosition(
  key: string,
  value: number,
  storage: Storage | null = defaultStorage(),
): void {
  if (!key || !storage || !Number.isFinite(value)) return
  try {
    storage.setItem(
      key,
      String(Math.min(MAX_SCROLL_POSITION, Math.max(0, Math.round(value)))),
    )
  } catch {
    // Storage is best effort; the page simply restores to the top.
  }
}

/**
 * Attach to a page's scroll container: every scroll saves the position, and
 * once `ready` (the data has rendered, so the full height exists) the saved
 * position is applied exactly once per mount. Returning from the viewer —
 * by its back link or by browser Back — remounts the page and lands here.
 */
export function useScrollRestoration(key: string, ready: boolean) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const restored = useRef(false)

  useEffect(() => {
    if (!ready || restored.current) return
    restored.current = true
    const position = readScrollPosition(key)
    if (position > 0 && scrollRef.current) {
      scrollRef.current.scrollTop = position
    }
  }, [ready, key])

  // Saving lives only here, on real scroll events: an unmount-time save would
  // race the restore above — under StrictMode's double effects a fresh
  // mount's cleanup runs before the data is ready and would overwrite the
  // saved position with its initial 0.
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    saveScrollPosition(key, event.currentTarget.scrollTop)
  }

  return { scrollRef, onScroll }
}

/** The opener artifact id stored for `key`; anything that is not a stored
 * artifact id (missing or poisoned) reads as `null`. */
export function readFocusArtifact(
  key: string,
  storage: Storage | null = defaultStorage(),
): string | null {
  if (!key || !storage) return null
  try {
    const value = storage.getItem(key)
    return value && ARTIFACT_ID_RE.test(value) ? value : null
  } catch {
    return null
  }
}

/** Record the activated artifact so the return remount can refocus its row. */
export function saveFocusArtifact(
  key: string,
  artifactId: string,
  storage: Storage | null = defaultStorage(),
): void {
  if (!key || !storage || !ARTIFACT_ID_RE.test(artifactId)) return
  try {
    storage.setItem(key, artifactId)
  } catch {
    // Storage is best effort; the return simply lands on the heading.
  }
}

export function clearFocusArtifact(
  key: string,
  storage: Storage | null = defaultStorage(),
): void {
  if (!key || !storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignore an unavailable storage partition.
  }
}

/**
 * Displaced-only focus settle for the artifact-origin pin swap (A2). The
 * pin starts `null` (info pending/failed/omitted: fail-closed) and settles
 * to the configured origin when `/api/info` answers; the partition then
 * swaps tiles/rows across conditional sections, which can unmount the
 * element holding focus and drop it to `<body>` — and the once-only
 * arrival restore above never re-settles. Measurable condition, chosen
 * over a bare `activeElement === body` check so an intentional blur is
 * never stolen from: a `focusin` listener tracks the last element focused
 * inside the page scope, and on a pin *transition* the heading takes
 * focus (`preventScroll`, so a restored scroll is never fought) only when
 * that tracked element is now detached **and** focus is actually
 * displaced (`<body>`/null). A tracked element that merely blurred is
 * still connected, and a surviving focused control keeps focus.
 */
export function usePinSettleFocus({
  pin,
  headingRef,
  scopeRef,
}: {
  pin: string | null
  headingRef: RefObject<HTMLElement | null>
  scopeRef: RefObject<HTMLElement | null>
}) {
  const tracked = useRef<HTMLElement | null>(null)
  const previousPin = useRef(pin)

  useEffect(() => {
    const scope = scopeRef.current
    if (!scope) return
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) tracked.current = event.target
    }
    scope.addEventListener("focusin", onFocusIn)
    return () => scope.removeEventListener("focusin", onFocusIn)
  }, [scopeRef])

  useEffect(() => {
    if (previousPin.current === pin) return
    previousPin.current = pin
    const lost = tracked.current
    if (!lost || lost.isConnected) return
    const active = document.activeElement
    if (active && active !== document.body) return
    headingRef.current?.focus({ preventScroll: true })
  }, [pin, headingRef, scopeRef])
}

/**
 * Return-arrival focus for the library seats (F11 fix round). The arrival
 * snapshot is read once at first render: a fresh arrival (no stored scroll,
 * no opener) is the caller's `useHeadingFocus` case and this hook stays out
 * of the way. On a viewer return (stored scroll and/or opener present) it
 * consumes the opener key once `ready` and focuses that row/thumbnail
 * displaced-only — focus is `<body>` after the viewer unmounts, and a user
 * who already tabbed somewhere is never stolen from. When the opener is
 * gone (the list changed) it falls back to the heading with
 * `preventScroll`, so the pending scroll restore is never fought by a
 * jump-to-top. Returns the arrival snapshot for the caller's heading gate.
 */
export function useRestoreFocus({
  scrollKey,
  focusKey,
  ready,
  headingRef,
}: {
  scrollKey: string
  focusKey: string
  ready: boolean
  headingRef: RefObject<HTMLElement | null>
}) {
  const [initial] = useState(() => ({
    scroll: readScrollPosition(scrollKey),
    focusId: readFocusArtifact(focusKey),
  }))
  const done = useRef(false)

  useEffect(() => {
    if (!ready || done.current) return
    done.current = true
    if (initial.scroll === 0 && !initial.focusId) return
    clearFocusArtifact(focusKey)
    const active = document.activeElement
    if (active && active !== document.body) return
    const opener = initial.focusId
      ? document.querySelector<HTMLElement>(`[data-focus-artifact="${initial.focusId}"]`)
      : null
    ;(opener ?? headingRef.current)?.focus({ preventScroll: true })
  }, [ready, focusKey, initial, headingRef])

  return initial
}
