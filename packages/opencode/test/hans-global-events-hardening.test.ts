import { describe, expect, it } from "vitest"
import type { HansClient } from "../src/hans-client"
import { HansGlobalEventsConsumer } from "../src/hans-global-events"
import {
  controlledGlobal,
  envelope,
  globalEventCalls as eventsCalls,
  hansBackend,
  jsonResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

describe("Hans global events hardening", () => {
  it("drains a >256-frame coalesced burst without sealing a healthy watcher", async () => {
    const global = controlledGlobal()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return global.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => eventsCalls(calls).length === 1, "global stream")
      const frames = Array.from({ length: 300 }, (_, index) =>
        envelope(index + 1, "session.deleted", { sessionId: `burst-${index}` }),
      )
      global.pushRaw(
        frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""),
      )
      await waitUntil(() => watcher.events.length === 300, "burst drained")
      expect(watcher.events.map((event) => event.data.sessionID)).toEqual(
        frames.map((frame) => (frame.data as { sessionId: string }).sessionId),
      )
      expect(eventsCalls(calls)).toHaveLength(1)
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("resets backoff only after a sustained connection (100 frames)", async () => {
    const delays: number[] = []
    const streams: ReturnType<typeof controlledGlobal>[] = []
    let attempts = 0
    const { backend } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          if (attempts <= 2) throw new TypeError("fetch failed")
          const stream = controlledGlobal()
          streams.push(stream)
          return stream.response
        }
        return jsonResponse({})
      },
      {
        globalEventsDelay: async (delayMs) => {
          delays.push(delayMs)
        },
        globalEventsRandom: () => 1,
      },
    )
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => streams.length === 1, "sustained stream")
      expect(delays.slice(0, 2)).toEqual([250, 500])
      for (let seq = 1; seq <= 100; seq += 1) {
        streams[0]!.push(envelope(seq, "session.deleted", { sessionId: `s-${seq}` }))
      }
      await waitUntil(() => watcher.events.length === 100, "100 frames")
      streams[0]!.close()
      await waitUntil(() => delays.length >= 3, "post-sustained wait")
      // Sustained by frame count: the next wait is back at the floor.
      expect(delays[2]).toBe(250)
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("resets backoff after 30 s uptime and jitters the wait", async () => {
    const delays: number[] = []
    const streams: ReturnType<typeof controlledGlobal>[] = []
    let attempts = 0
    let nowMs = 1_000_000
    const { backend } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          if (attempts === 1) throw new TypeError("fetch failed")
          const stream = controlledGlobal()
          streams.push(stream)
          return stream.response
        }
        return jsonResponse({})
      },
      {
        globalEventsDelay: async (delayMs) => {
          delays.push(delayMs)
        },
        globalEventsNow: () => nowMs,
        // Jitter floor: factor 0.5, so the first wait is 250 * 0.5.
        globalEventsRandom: () => 0,
      },
    )
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => streams.length === 1, "second stream")
      expect(delays[0]).toBe(125)
      nowMs += 31_000
      streams[0]!.push(envelope(1, "session.deleted", { sessionId: "uptime-1" }))
      await waitUntil(() => watcher.events.length === 1, "uptime frame")
      streams[0]!.close()
      await waitUntil(() => delays.length >= 2, "post-uptime wait")
      // Sustained by uptime: base reset to 250, jittered to 125.
      expect(delays[1]).toBe(125)
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("times out a hanging global-stream header phase and retries", async () => {
    let attempts = 0
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          return new Promise<Response>(() => {})
        }
        return jsonResponse({})
      },
      {
        streamIdleTimeoutMs: 30,
        globalEventsDelay: async () => {},
      },
    )
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => attempts >= 2, "header-timeout retry")
      expect(eventsCalls(calls)[0]?.signal?.aborted).toBe(true)
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("keeps doubling backoff while never connected, even past 30 s", async () => {
    const delays: number[] = []
    let attempts = 0
    let nowMs = 1_000_000
    const { backend } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          if (attempts <= 3) throw new TypeError("fetch failed")
          return new Promise<Response>(() => {})
        }
        return jsonResponse({})
      },
      {
        globalEventsDelay: async (delayMs) => {
          delays.push(delayMs)
          // Every wait moves the clock past the sustained-uptime window:
          // a never-connected loop must still not reset to the floor.
          nowMs += 31_000
        },
        globalEventsNow: () => nowMs,
        globalEventsRandom: () => 1,
      },
    )
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => delays.length >= 3, "three failed attempts")
      expect(delays.slice(0, 3)).toEqual([250, 500, 1000])
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("settles promptly when disposed during hanging headers", async () => {
    let opened = false
    const client = {
      streamIdleTimeoutMs: 60_000,
      sanitize: (text: string) => text,
      // Ignores the abort signal entirely, like a wedged fetch impl.
      openStream: async () => {
        opened = true
        return new Promise<Response>(() => {})
      },
    } as unknown as HansClient
    const consumer = new HansGlobalEventsConsumer(client, () => {}, {
      delay: async () => {},
    })
    consumer.ensureStarted()
    await waitUntil(() => opened, "hanging headers")
    consumer.dispose()
    const outcome = await Promise.race([
      consumer.whenStopped().then(() => "stopped"),
      new Promise<string>((resolve) => setTimeout(() => resolve("hanging"), 500)),
    ])
    expect(outcome).toBe("stopped")
  })

  it("doubles again after a sustained connection when the next outage starts", async () => {
    const delays: number[] = []
    const streams: ReturnType<typeof controlledGlobal>[] = []
    let attempts = 0
    const { backend } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          if (attempts === 3) {
            const stream = controlledGlobal()
            streams.push(stream)
            return stream.response
          }
          throw new TypeError("fetch failed")
        }
        return jsonResponse({})
      },
      {
        globalEventsDelay: async (delayMs) => {
          delays.push(delayMs)
          if (delays.length >= 5) await new Promise(() => {})
        },
        globalEventsRandom: () => 1,
      },
    )
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => streams.length === 1, "sustained stream")
      for (let seq = 1; seq <= 100; seq += 1) {
        streams[0]!.push(envelope(seq, "session.deleted", { sessionId: `s-${seq}` }))
      }
      await waitUntil(() => watcher.events.length === 100, "100 frames")
      streams[0]!.close()
      await waitUntil(() => delays.length >= 5, "outage waits")
      // 250/500 before the connection, 250 right after the sustained one,
      // then doubling again — the stale frame count must not pin the floor.
      expect(delays.slice(0, 5)).toEqual([250, 500, 250, 500, 1000])
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("keeps retrying when the injected random/now seams throw", async () => {
    const delays: number[] = []
    let attempts = 0
    const { backend } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          if (attempts <= 3) throw new TypeError("fetch failed")
          return new Promise<Response>(() => {})
        }
        return jsonResponse({})
      },
      {
        globalEventsDelay: async (delayMs) => {
          delays.push(delayMs)
        },
        globalEventsRandom: () => {
          throw new Error("rng down")
        },
        globalEventsNow: () => {
          throw new Error("clock down")
        },
      },
    )
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => delays.length >= 3, "waits despite throwing seams")
      // Fallbacks: jitter factor 0.5, backoff still doubling 250 -> 500 -> 1000.
      expect(delays.slice(0, 3)).toEqual([125, 250, 500])
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })
})
