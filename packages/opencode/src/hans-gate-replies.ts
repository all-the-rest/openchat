/**
 * Bounded at-most-once tracker for gate reply events across the turn-frame and
 * local reply paths. Keyed by emitted event type and sanitized request/form id;
 * remembers the most recent 256 ids (FIFO eviction) so a long-lived adapter
 * cannot grow this map without bound.
 */
export const HANS_GATE_REPLY_LIMIT = 256

export class HansGateReplies {
  private readonly seen = new Map<string, true>()

  get size(): number {
    return this.seen.size
  }

  claim(type: string, id: string): boolean {
    const key = `${type}\u0000${id}`
    if (this.seen.has(key)) return false
    this.seen.set(key, true)
    while (this.seen.size > HANS_GATE_REPLY_LIMIT) {
      const oldest = this.seen.keys().next()
      if (oldest.done) break
      this.seen.delete(oldest.value)
    }
    return true
  }
}
