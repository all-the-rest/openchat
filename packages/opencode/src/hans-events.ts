import type { EventEnvelope } from "@openchat/contracts"
import { EventQueue } from "./events"

/** Fan-out of adapter-generated event envelopes to every live subscriber. */
export class HansEvents {
  private readonly subscribers = new Set<EventQueue<EventEnvelope>>()
  private counter = 0

  constructor(private readonly now: () => number) {}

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
    for (const subscriber of this.subscribers) subscriber.push(envelope)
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
        next: () => iterator.next(),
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
