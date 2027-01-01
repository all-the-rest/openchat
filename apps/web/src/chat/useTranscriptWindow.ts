import { messageText, type Message } from "@openchat/contracts"
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"
import {
  estimateMessageHeight,
  TRANSCRIPT_FALLBACK_HEIGHT,
  TRANSCRIPT_GAP,
  tailWindow,
  windowAroundIndex,
  windowForScroll,
  type TranscriptWindow,
} from "./transcript-window"

interface Anchor {
  id: string
  /** Distance from the scroll container's top edge to the row's top. */
  top: number
}

export interface TranscriptWindowValue {
  start: number
  end: number
  topHeight: number
  bottomHeight: number
  /** Height sum of the current message list (changes when rows measure). */
  layoutTick: number
  recordHeight: (id: string, height: number) => void
  syncScroll: (pinned: boolean) => void
  settleLayout: (pinned: boolean) => void
  /** Ensures a message is inside the window; true when it is already mounted. */
  reveal: (id: string) => boolean
  preserveAnchor: () => void
}

function estimatedHeights(messages: readonly Message[]): number[] {
  return messages.map((message) =>
    estimateMessageHeight(message.role, messageText(message).length),
  )
}

function heightsWithMeasurements(
  messages: readonly Message[],
  estimates: readonly number[],
  measured: ReadonlyMap<string, number>,
): number[] {
  return messages.map(
    (message, index) =>
      measured.get(message.id) ?? estimates[index] ?? TRANSCRIPT_FALLBACK_HEIGHT,
  )
}

function initialWindow(
  messages: readonly Message[],
  estimates: readonly number[],
  highlightMessageID?: string,
): TranscriptWindow {
  const heights = heightsWithMeasurements(messages, estimates, new Map())
  const highlightIndex = highlightMessageID
    ? messages.findIndex((message) => message.id === highlightMessageID)
    : -1
  if (highlightIndex >= 0) {
    const around = windowAroundIndex(heights, highlightIndex)
    return { start: around.start, end: around.end }
  }
  const tail = tailWindow(heights)
  return { start: tail.start, end: tail.end }
}

function strideSum(heights: readonly number[], from: number, to: number): number {
  let total = 0
  for (let index = from; index < to; index += 1) {
    total += (heights[index] ?? TRANSCRIPT_FALLBACK_HEIGHT) + TRANSCRIPT_GAP
  }
  return total
}

/**
 * Transcript windowing state (#92): mounts only the viewport slice plus a
 * buffer, measures mounted rows with ResizeObserver, keeps spacers honest and
 * anchors the first visible row when heights or the window change.
 */
export function useTranscriptWindow(
  messages: readonly Message[],
  scrollRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  highlightMessageID?: string,
): TranscriptWindowValue {
  const estimates = useMemo(() => estimatedHeights(messages), [messages])
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  )
  const measuredRef = useRef(measured)
  measuredRef.current = measured
  const [view, setView] = useState<TranscriptWindow>(() =>
    initialWindow(messages, estimates, highlightMessageID),
  )
  const viewRef = useRef(view)
  viewRef.current = view
  const messagesRef = useRef(messages)
  const previousMessages = useRef(messages)
  messagesRef.current = messages
  const estimatesRef = useRef(estimates)
  estimatesRef.current = estimates
  const anchorRef = useRef<Anchor | null>(null)
  const sessionRef = useRef<string | null>(messages[0]?.sessionID ?? null)

  const heights = useMemo(
    () => heightsWithMeasurements(messages, estimates, measured),
    [messages, estimates, measured],
  )
  const heightsRef = useRef(heights)
  heightsRef.current = heights

  const updateView = useCallback((next: TranscriptWindow) => {
    const current = viewRef.current
    if (current.start === next.start && current.end === next.end) return
    viewRef.current = next
    setView(next)
  }, [])

  // Session arrival/switch: clear cached heights and rebuild a tail or
  // highlighted window. Same-session message updates keep the window stable.
  const sessionID = messages[0]?.sessionID ?? null
  const first = previousMessages.current[0]
  const prepend = first && enabled && sessionRef.current === sessionID && view.end > 0
    ? messages.findIndex(message => message.id === first.id)
    : -1
  useLayoutEffect(() => {
    if (!enabled) return
    const previous = previousMessages.current
    previousMessages.current = messages
    if (messages.length === 0) {
      if (sessionRef.current !== null || viewRef.current.end !== 0) {
        sessionRef.current = null
        anchorRef.current = null
        const empty = new Map<string, number>()
        measuredRef.current = empty
        setMeasured(empty)
        updateView({ start: 0, end: 0 })
      }
      return
    }
    if (sessionRef.current === sessionID && viewRef.current.end > 0) {
      if (prepend > 0) {
        const view = viewRef.current
        updateView({ start: view.start + prepend, end: view.end + prepend })
      } else if (prepend < 0 && !previous.some(old => messages.some(message => message.id === old.id))) {
        // A non-overlapping latest page represents a possible gap. Do not
        // leave a stale slice index beyond the end of the new window.
        anchorRef.current = null
        updateView(initialWindow(messages, estimatesRef.current, highlightMessageID))
      }
      return
    }
    sessionRef.current = sessionID
    const empty = new Map<string, number>()
    measuredRef.current = empty
    setMeasured(empty)
    anchorRef.current = null
    const next = initialWindow(
      messagesRef.current,
      estimatesRef.current,
      highlightMessageID,
    )
    viewRef.current = next
    setView(next)
  }, [enabled, messages, sessionID, highlightMessageID, updateView, prepend])

  const recordHeight = useCallback((id: string, height: number) => {
    if (!Number.isFinite(height) || height <= 0) return
    const rounded = Math.round(height * 100) / 100
    const previous = measuredRef.current.get(id)
    if (previous !== undefined && Math.abs(previous - rounded) < 0.5) return
    const next = new Map(measuredRef.current)
    next.set(id, rounded)
    measuredRef.current = next
    setMeasured(next)
  }, [])

  const captureAnchor = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    const rows = element.querySelectorAll<HTMLElement>("[data-transcript-row]")
    if (rows.length === 0) return
    const containerTop = element.getBoundingClientRect().top
    let chosen: HTMLElement | null = null
    let chosenTop = 0
    for (const row of rows) {
      const rect = row.getBoundingClientRect()
      if (rect.bottom > containerTop + 0.5) {
        chosen = row
        chosenTop = rect.top - containerTop
        break
      }
    }
    if (!chosen) {
      chosen = rows[0] ?? null
      if (chosen) chosenTop = chosen.getBoundingClientRect().top - containerTop
    }
    const id = chosen?.dataset.transcriptRow
    if (!id) return
    anchorRef.current = { id, top: chosenTop }
  }, [scrollRef])

  const syncScroll = useCallback(
    (pinned: boolean) => {
      const element = scrollRef.current
      if (!element || messagesRef.current.length === 0) return
      if (pinned) {
        const next = tailWindow(heightsRef.current, element.clientHeight)
        updateView({ start: next.start, end: next.end })
        return
      }
      if (!(element.clientHeight > 0)) return
      const next = windowForScroll(
        heightsRef.current,
        element.scrollTop,
        element.clientHeight,
      )
      const current = viewRef.current
      if (current.start === next.start && current.end === next.end) return
      // Read layout only when the window actually changes, not on every
      // scroll event of the same slice.
      captureAnchor()
      updateView({ start: next.start, end: next.end })
    },
    [captureAnchor, scrollRef, updateView],
  )

  const settleLayout = useCallback(
    (pinned: boolean) => {
      const element = scrollRef.current
      if (!element || messagesRef.current.length === 0) return
      if (viewRef.current.end === 0) return
      if (pinned) {
        element.scrollTop = element.scrollHeight
        anchorRef.current = null
        return
      }
      const anchor = anchorRef.current
      if (!anchor) return
      let row: HTMLElement | null = null
      for (const candidate of element.querySelectorAll<HTMLElement>(
        "[data-transcript-row]",
      )) {
        if (candidate.dataset.transcriptRow === anchor.id) {
          row = candidate
          break
        }
      }
      if (!row) return
      const containerTop = element.getBoundingClientRect().top
      const currentTop = row.getBoundingClientRect().top - containerTop
      const delta = currentTop - anchor.top
      if (Math.abs(delta) >= 0.5) {
        element.scrollTop += delta
        anchorRef.current = { id: anchor.id, top: anchor.top }
      }
    },
    [scrollRef],
  )

  const reveal = useCallback(
    (id: string): boolean => {
      const list = messagesRef.current
      const index = list.findIndex((message) => message.id === id)
      if (index < 0) return false
      const current = viewRef.current
      if (index >= current.start && index < current.end) return true
      const next = windowAroundIndex(heightsRef.current, index)
      anchorRef.current = null
      updateView({ start: next.start, end: next.end })
      return false
    },
    [updateView],
  )

  const n = messages.length
  // Shift the rendered slice before the layout effect commits the new indices.
  // Otherwise every older page mounts unrelated rich rows and remounts the anchor.
  const shift = Math.max(0, prepend)
  const start = Math.min(view.start + shift, n)
  const end = Math.max(start, Math.min(view.end + shift, n))
  const topHeight = start > 0 ? strideSum(heights, 0, start) - TRANSCRIPT_GAP : 0
  const bottomHeight = end < n
    ? strideSum(heights, end, n) - TRANSCRIPT_GAP
    : 0
  let layoutTick = 0
  for (const height of heights) layoutTick += height

  return {
    start,
    end,
    topHeight: Math.max(0, topHeight),
    bottomHeight: Math.max(0, bottomHeight),
    layoutTick,
    recordHeight,
    syncScroll,
    settleLayout,
    reveal,
    preserveAnchor: captureAnchor,
  }
}
