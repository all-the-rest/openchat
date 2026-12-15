import { describe, expect, it } from "vitest"
import { EventQueue, SUBSCRIBER_BUFFER_LIMIT } from "../src/events"
import { HansEvents } from "../src/hans-events"
import { FakeEvents } from "../src/fake-events"

describe("EventQueue", () => {
  it("buffers at most its capacity and then ends the subscriber", async () => {
    const queue = new EventQueue<number>(4)
    for (let value = 0; value < 10; value += 1) queue.push(value)

    expect(queue.size).toBe(4)
    expect(queue.isClosed).toBe(true)

    const seen: number[] = []
    for await (const value of queue) seen.push(value)
    expect(seen).toEqual([0, 1, 2, 3])
    expect(queue.size).toBe(0)
  })

  it("delivers to a waiting consumer instead of buffering", async () => {
    const queue = new EventQueue<number>(1)
    const iterator = queue[Symbol.asyncIterator]()
    const pending = iterator.next()
    queue.push(1)
    expect(await pending).toEqual({ value: 1, done: false })

    // One value fits; the next one overflows and seals the queue, but the
    // buffered value is still drained before `done`.
    queue.push(2)
    queue.push(3)
    expect(queue.size).toBe(1)
    expect(await iterator.next()).toEqual({ value: 2, done: false })
    expect(await iterator.next()).toEqual({ value: undefined, done: true })
  })

  it("defaults to SUBSCRIBER_BUFFER_LIMIT", () => {
    const queue = new EventQueue<number>()
    for (let value = 0; value < SUBSCRIBER_BUFFER_LIMIT + 10; value += 1) queue.push(value)
    expect(queue.size).toBe(SUBSCRIBER_BUFFER_LIMIT)
  })

  it("refuses a capacity below one", () => {
    expect(() => new EventQueue<number>(0)).toThrow()
    expect(() => new EventQueue<number>(1.5)).toThrow()
  })
})

describe("HansEvents subscriber cleanup", () => {
  it("does not grow subscribers across seal-and-resubscribe cycles", async () => {
    const events = new HansEvents(() => 1_000)
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const seen: number[] = []
      const stream = events.subscribe()
      // Overflow the 256-event queue without consuming, then drain it to
      // normal completion (no abort, no explicit iterator.return()).
      for (let index = 0; index < SUBSCRIBER_BUFFER_LIMIT + 50; index += 1) {
        events.emit("session.created", { index })
      }
      for await (const envelope of stream) seen.push(Number(envelope.data.index))
      expect(seen).toHaveLength(SUBSCRIBER_BUFFER_LIMIT)
      expect(events.subscriberCount).toBe(0)
    }
    // A fresh subscription after the seals is the only live subscriber.
    const stream = events.subscribe()
    events.emit("session.created", { index: 7 })
    expect(events.subscriberCount).toBe(1)
    const iterator = stream[Symbol.asyncIterator]()
    expect((await iterator.next()).value?.data.index).toBe(7)
    await iterator.return?.()
    expect(events.subscriberCount).toBe(0)
  })

  it("removes the subscriber when its signal aborts", async () => {
    const events = new HansEvents(() => 1_000)
    const controller = new AbortController()
    void events.subscribe(controller.signal)
    expect(events.subscriberCount).toBe(1)
    controller.abort()
    expect(events.subscriberCount).toBe(0)
  })
})

describe("FakeEvents subscriber cleanup", () => {
  it("does not grow subscribers across seal-and-resubscribe cycles", async () => {
    const events = new FakeEvents(() => 1_000)
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const seen: number[] = []
      const stream = events.subscribe()
      for (let index = 0; index < SUBSCRIBER_BUFFER_LIMIT + 50; index += 1) {
        events.emit("session.created", "ses_1", { index }, false)
      }
      for await (const envelope of stream) seen.push(Number(envelope.data.index))
      expect(seen).toHaveLength(SUBSCRIBER_BUFFER_LIMIT)
      expect(events.subscriberCount).toBe(0)
    }
    const stream = events.subscribe()
    events.emit("session.created", "ses_1", { index: 7 }, false)
    expect(events.subscriberCount).toBe(1)
    const iterator = stream[Symbol.asyncIterator]()
    expect((await iterator.next()).value?.data.index).toBe(7)
    await iterator.return?.()
    expect(events.subscriberCount).toBe(0)
  })

  it("removes the subscriber when its signal aborts", async () => {
    const events = new FakeEvents(() => 1_000)
    const controller = new AbortController()
    void events.subscribe(controller.signal)
    expect(events.subscriberCount).toBe(1)
    controller.abort()
    expect(events.subscriberCount).toBe(0)
  })
})
