/**
 * Cross-tab sign-out (#190).
 *
 * The cookie is shared by every tab, so one tab that signs out must not leave
 * the others on an authenticated shell with an open SSE stream. The channel
 * carries no identity or secret: only the fact that the session ended.
 */
const CHANNEL_NAME = "openchat.auth"
const SIGNED_OUT = "signed-out"

function openChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null
  try {
    return new BroadcastChannel(CHANNEL_NAME)
  } catch {
    return null
  }
}

/** Tells the other tabs of this browser that the session ended. */
export function broadcastSignOut(): void {
  const channel = openChannel()
  if (!channel) return
  try {
    channel.postMessage(SIGNED_OUT)
  } finally {
    channel.close()
  }
}

/** Calls `handler` when another tab signs out; returns the unsubscribe. */
export function onRemoteSignOut(handler: () => void): () => void {
  const channel = openChannel()
  if (!channel) return () => {}
  channel.onmessage = (event: MessageEvent) => {
    if (event.data === SIGNED_OUT) handler()
  }
  return () => channel.close()
}
