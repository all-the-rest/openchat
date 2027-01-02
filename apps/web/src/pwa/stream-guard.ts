import { useSyncExternalStore } from "react"

/**
 * Shell-wide "an answer is in progress" flag. The update notice uses it to
 * withhold the reload action: activating a new worker mid-stream would cut the
 * response off. Streams set it from `useChatSession`; no polling is involved.
 */
let active = false
let pendingSubmissions = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function setStreamActive(next: boolean): void {
  if (active === next) return
  const previous = getStreamActive()
  active = next
  if (previous !== getStreamActive()) emit()
}

/** Cover the POST flight even before React has committed the stream state. */
export function beginPendingSubmission(): () => void {
  const previous = getStreamActive()
  pendingSubmissions += 1
  if (previous !== getStreamActive()) emit()
  let released = false
  return () => {
    if (released) return
    released = true
    const before = getStreamActive()
    pendingSubmissions -= 1
    if (before !== getStreamActive()) emit()
  }
}

export function getStreamActive(): boolean {
  return active || pendingSubmissions > 0
}

export function subscribeStreamActive(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useStreamActive(): boolean {
  return useSyncExternalStore(subscribeStreamActive, getStreamActive, () => false)
}
