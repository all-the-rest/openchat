/**
 * Host-wide "an answer is in progress" flag.
 * The update notice uses it to withhold the reload action: activating a new
 * worker mid-stream would cut the response off. Rust pushes transitions
 * through the sink installed by installNativePwa; no polling is involved.
 */
let active = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function setStreamActive(next: boolean): void {
  if (active === next) return
  active = next
  emit()
}

export function getStreamActive(): boolean {
  return active
}

export function subscribeStreamActive(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
