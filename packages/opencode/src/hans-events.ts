import type { EventEnvelope } from "@openchat/contracts"
import { EventQueue } from "./events"
import { currentHansUser } from "./hans-identity"

/**
 * Fan-out of adapter-generated event envelopes to every live subscriber.
 *
 * Issue #99: subscribers are bucketed by the authenticated principal of the
 * async context, so one user's Hans events can never reach another user's
 * stream. Calls outside a principal context (tests, the fake backend) share
 * the empty bucket, which is the only bucket when no SSO identity is
 * configured.
 */
export class HansEvents {
  private readonly subscribers = new Map<string, Set<EventQueue<EventEnvelope>>>()
  private counter = 0

  constructor(private readonly now: () => number) {}

  /** Live subscriber count; exposed for tests and leak checks. */
  get subscriberCount(): number {
    let total = 0
    for (const queues of this.subscribers.values()) total += queues.size
    return total
  }

  nextID(): string {
    this.counter += 1
    return `hans-${this.counter}`
  }

  emit(type: string, data: Record<string, unknown>): EventEnvelope {
    const envelope: EventEnvelope = {
      id: this.nextID(),
      created: this.now(),
      type,
      data,
    }
    const queues = this.subscribers.get(HansEvents.principal())
    if (queues === undefined) return envelope
    for (const subscriber of queues) {
      // A sealed queue (overflow) will never be read again once drained;
      // prune it here so dead queues cannot accumulate across resubscribes.
      if (subscriber.isClosed) {
        queues.delete(subscriber)
        continue
      }
      subscriber.push(envelope)
      if (subscriber.isClosed) queues.delete(subscriber)
    }
    if (queues.size === 0) this.subscribers.delete(HansEvents.principal())
    return envelope
  }

  subscribe(signal?: AbortSignal, onEmpty?: () => void): AsyncIterable<EventEnvelope> {
    const principal = HansEvents.principal()
    const queue = new EventQueue<EventEnvelope>()
    const cleanup = () => {
      const queues = this.subscribers.get(principal)
      queues?.delete(queue)
      queue.close()
      if (queues !== undefined && queues.size === 0) {
        this.subscribers.delete(principal)
        onEmpty?.()
      }
    }
    if (signal?.aborted) {
      queue.close()
      return queue
    }
    let queues = this.subscribers.get(principal)
    if (queues === undefined) {
      queues = new Set()
      this.subscribers.set(principal, queues)
    }
    queues.add(queue)
    signal?.addEventListener("abort", cleanup, { once: true })

    const iterator = queue[Symbol.asyncIterator]()
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          const result = await iterator.next()
          // Normal completion (sealed queue drained) must clean up too: a
          // for-await consumer that simply ends never calls `return()`, and
          // the fallback observer resubscribes with a fresh controller.
          if (result.done) {
            queues.delete(queue)
            signal?.removeEventListener("abort", cleanup)
          }
          return result
        },
        return: async () => {
          cleanup()
          signal?.removeEventListener("abort", cleanup)
          await iterator.return?.()
          return { value: undefined, done: true }
        },
      }),
    }
  }

  private static principal(): string {
    return currentHansUser() ?? ""
  }
}
