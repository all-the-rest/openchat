import type { EventEnvelope } from "@openchat/contracts"
import { EventQueue } from "./events"

/** Fan-out of adapter-generated event envelopes to every live subscriber. */
export class HansEvents {
  private readonly subscribers = new Set<EventQueue<EventEnvelope>>()
  private counter = 0

  constructor(private readonly now: () => number) {}

  /** Live subscriber count; exposed for tests and leak checks. */
  get subscriberCount(): number {
    return this.subscribers.size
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
    for (const subscriber of this.subscribers) {
      // A sealed queue (overflow) will never be read again once drained;
      // prune it here so dead queues cannot accumulate across resubscribes.
      if (subscriber.isClosed) {
        this.subscribers.delete(subscriber)
        continue
      }
      subscriber.push(envelope)
      if (subscriber.isClosed) this.subscribers.delete(subscriber)
    }
    return envelope
  }

  subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
    const queue = new EventQueue<EventEnvelope>()
    const cleanup = () => {
      this.subscribers.delete(queue)
      queue.close()
    }
    if (signal?.aborted) {
      queue.close()
      return queue
    }
    this.subscribers.add(queue)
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
            this.subscribers.delete(queue)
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
}
