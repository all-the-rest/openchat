import { messageText, type Message } from "@openchat/contracts"

/**
 * Reconciles an in-flight transcript load with local changes (#145).
 *
 * A load returns the server snapshot at response time, but local state may
 * have moved on while the request was in flight: a just-sent optimistic
 * message, streamed deltas, a rolled-back send. Replacing the list with the
 * snapshot silently drops those. Instead, diff `before` (the list when the
 * load started) against `current` (the list now) and re-apply that diff over
 * `loaded`:
 *
 * - added locally: kept (appended in local order when the snapshot lacks it),
 * - changed locally: the local version wins unless the snapshot is terminal
 *   and the local copy still streams (a reload is also the resync path after
 *   missed events, so "local" is not strictly newer - the completion event of
 *   a local stream may never arrive),
 * - removed locally: stays removed even if the snapshot still has it,
 * - a locally added user message whose persisted copy the snapshot already
 *   contains is dropped: the optimistic copy has a client id and the
 *   persisted one a server id, so they are matched by text (a resend of
 *   identical text reconciles one copy per snapshot copy, never more).
 *
 * Without local changes this is exactly the snapshot.
 */
export function mergeWhileLoading(
  before: readonly Message[],
  current: readonly Message[],
  loaded: readonly Message[],
): Message[] {
  const beforeByID = new Map(before.map((message) => [message.id, message]))
  const currentIDs = new Set(current.map((message) => message.id))
  // id -> changed message, or null when it was removed locally.
  const changes = new Map<string, Message | null>()
  for (const message of current) {
    if (beforeByID.get(message.id) !== message) changes.set(message.id, message)
  }
  for (const message of before) {
    if (!currentIDs.has(message.id)) changes.set(message.id, null)
  }
  if (changes.size === 0) return loaded.slice()

  // Persisted user messages the snapshot gained since the load started: the
  // server copies of optimistic sends. Counted per text so several identical
  // sends reconcile against several copies.
  const persistedUsers = new Map<string, number>()
  for (const message of loaded) {
    if (message.role !== "user" || beforeByID.has(message.id)) continue
    const text = messageText(message)
    persistedUsers.set(text, (persistedUsers.get(text) ?? 0) + 1)
  }

  const merged: Message[] = []
  for (const message of loaded) {
    if (!changes.has(message.id)) {
      merged.push(message)
      continue
    }
    const change = changes.get(message.id)
    changes.delete(message.id)
    if (!change) continue
    const superseded = message.status !== "streaming" && change.status === "streaming"
    merged.push(superseded ? message : change)
  }
  // Locally added (or changed) messages the snapshot does not know yet keep
  // their local order at the end; removed ones are already gone.
  for (const message of current) {
    const change = changes.get(message.id)
    if (change === undefined) continue
    changes.delete(message.id)
    if (!change) continue
    if (change.role === "user") {
      const text = messageText(change)
      const copies = persistedUsers.get(text) ?? 0
      if (copies > 0) {
        persistedUsers.set(text, copies - 1)
        continue
      }
    }
    merged.push(change)
  }
  return merged
}
