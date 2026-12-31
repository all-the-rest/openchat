/**
 * Pure layout math for the transcript window (#92).
 *
 * The transcript keeps every message in state but mounts only the visible
 * slice plus a message-count buffer. Measured heights are cached per message
 * id; unmounted messages use a deterministic estimate until they are visited.
 * A spacer above and below the mounted slice preserves the scroll range, and
 * the hook anchors the first visible message so measurement and streaming do
 * not move the reader's place.
 */
export const TRANSCRIPT_GAP = 24
export const TRANSCRIPT_OVERSCAN = 8
export const TRANSCRIPT_INITIAL_WINDOW = 24
export const TRANSCRIPT_MIN_TAIL = 24
export const TRANSCRIPT_FALLBACK_HEIGHT = 120

/** Row height estimate before a message has ever been measured. */
export function estimateMessageHeight(role: string, textLength: number): number {
  if (role === "user") {
    return Math.max(56, Math.min(400, 40 + textLength * 0.35))
  }
  return Math.max(96, Math.min(900, 120 + textLength * 0.45))
}

export interface TranscriptWindow {
  /** First mounted message index (0-based, inclusive). */
  start: number
  /** One past the last mounted message index. */
  end: number
}

export interface TranscriptWindowLayout extends TranscriptWindow {
  topHeight: number
  bottomHeight: number
}

function strideSum(heights: readonly number[], from: number, to: number): number {
  let total = 0
  for (let index = from; index < to; index += 1) {
    total += (heights[index] ?? TRANSCRIPT_FALLBACK_HEIGHT) + TRANSCRIPT_GAP
  }
  return total
}

function withSpacers(
  heights: readonly number[],
  start: number,
  end: number,
): TranscriptWindowLayout {
  const n = heights.length
  return {
    start,
    end,
    // The flex column supplies the gap between spacer and first mounted row,
    // so a spacer representing k rows is k strides minus one trailing gap.
    topHeight: start > 0 ? Math.max(0, strideSum(heights, 0, start) - TRANSCRIPT_GAP) : 0,
    bottomHeight: end < n
      ? Math.max(0, strideSum(heights, end, n) - TRANSCRIPT_GAP)
      : 0,
  }
}

/** Window centred around one index, used for a deep-link or search target. */
export function windowAroundIndex(
  heights: readonly number[],
  index: number,
  overscan = TRANSCRIPT_OVERSCAN,
): TranscriptWindowLayout {
  const n = heights.length
  if (n === 0) return { start: 0, end: 0, topHeight: 0, bottomHeight: 0 }
  const clamped = Math.min(Math.max(0, index), n - 1)
  return withSpacers(
    heights,
    Math.max(0, clamped - overscan),
    Math.min(n, clamped + overscan + 1),
  )
}

/** Last-page window used while pinned to the bottom and on jump-to-latest. */
export function tailWindow(
  heights: readonly number[],
  viewportHeight = 0,
): TranscriptWindowLayout {
  const n = heights.length
  if (n === 0) return { start: 0, end: 0, topHeight: 0, bottomHeight: 0 }
  const target = Math.max(0, viewportHeight)
  let count = 0
  let covered = 0
  // Always cover the viewport plus one row of buffer, and never shrink below
  // the initial tail size while the transcript is small.
  for (let index = n - 1; index >= 0 && count < TRANSCRIPT_INITIAL_WINDOW; index -= 1) {
    covered += (heights[index] ?? TRANSCRIPT_FALLBACK_HEIGHT) + TRANSCRIPT_GAP
    count += 1
  }
  for (let index = n - count - 1; index >= 0 && covered < target + 200; index -= 1) {
    covered += (heights[index] ?? TRANSCRIPT_FALLBACK_HEIGHT) + TRANSCRIPT_GAP
    count += 1
  }
  const maxCount = Math.max(TRANSCRIPT_MIN_TAIL, count + TRANSCRIPT_OVERSCAN * 2)
  return withSpacers(heights, Math.max(0, n - maxCount), n)
}

/** Visible slice around `scrollTop` with overscan on both sides. */
export function windowForScroll(
  heights: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscan = TRANSCRIPT_OVERSCAN,
): TranscriptWindowLayout {
  const n = heights.length
  if (n === 0) return { start: 0, end: 0, topHeight: 0, bottomHeight: 0 }
  if (!(viewportHeight > 0)) {
    // No layout yet (jsdom): keep the current tail/page rather than guessing.
    return withSpacers(heights, Math.max(0, n - TRANSCRIPT_INITIAL_WINDOW), n)
  }
  const y = Math.max(0, scrollTop)
  const viewBottom = y + viewportHeight
  let first = -1
  let last = -1
  let offset = 0
  for (let index = 0; index < n; index += 1) {
    const height = heights[index] ?? TRANSCRIPT_FALLBACK_HEIGHT
    const top = offset
    const bottom = top + height
    if (bottom > y && top < viewBottom) {
      if (first === -1) first = index
      last = index
    }
    offset += height + TRANSCRIPT_GAP
    // Keep scanning only while rows could still intersect the viewport; the
    // loop is bounded by n and cheap even for long histories.
    if (top >= viewBottom) break
  }
  if (first === -1) {
    // Scrolled past the estimated extent (e.g. clamp before measurement):
    // anchor on the last row instead of rendering an empty log.
    first = n - 1
    last = n - 1
  }
  const start = Math.max(0, first - overscan)
  const end = Math.min(n, last + overscan + 1)
  return withSpacers(heights, start, end)
}
