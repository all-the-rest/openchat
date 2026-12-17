import { describe, expect, it } from "vitest"
import { EVENT } from "@openchat/contracts"
import {
  controlledGlobal,
  envelope,
  globalEventCalls as eventsCalls,
  hansBackend,
  jsonResponse,
  sseResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

describe("Hans global events consumer", () => {
  it("starts lazily on first subscribe, opens one stream, and sanitizes session.created", async () => {
    const global = controlledGlobal()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return global.response
      return jsonResponse({})
    })
    try {
      expect(eventsCalls(calls)).toHaveLength(0)
      const first = watchEvents(backend)
      const second = watchEvents(backend)
      try {
        await waitUntil(() => eventsCalls(calls).length === 1, "global stream")
        expect(eventsCalls(calls)).toHaveLength(1)
        global.push(
          envelope(1, "session.created", {
            sessionId: "s1",
            agent: "build s3cret-pw",
          }),
        )
        await waitUntil(
          () => first.events.some((event) => event.type === EVENT.sessionCreated),
          "session.created forwarded",
        )
        const event = first.events.find(
          (candidate) => candidate.type === EVENT.sessionCreated,
        )
        expect(event?.data).toEqual({
          sessionID: "s1",
          agent: "build [redacted]",
        })
        expect(event?.id.startsWith("hans-")).toBe(true)
        expect(event?.id).not.toBe("evt_1")
        expect(JSON.stringify(event)).not.toContain("s3cret-pw")
        await waitUntil(
          () => second.events.some((candidate) => candidate.type === EVENT.sessionCreated),
          "second subscriber",
        )
        expect(eventsCalls(calls)).toHaveLength(1)
      } finally {
        first.stop()
        second.stop()
      }
    } finally {
      backend.dispose()
    }
  })

  it("reconnects with since=lastSeq, dedups seq, swallows resync_required and resets tracking", async () => {
    const streams: ReturnType<typeof controlledGlobal>[] = []
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) {
        const stream = controlledGlobal()
        streams.push(stream)
        return stream.response
      }
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => streams.length === 1, "first global stream")
      const first = streams[0]!
      first.push(envelope(1, "session.created", { sessionId: "s1", agent: "build" }))
      first.push(envelope(2, "run.started", { sessionId: "s1" }))
      first.push(envelope(3, "permission.asked", { sessionId: "s1", requestId: "r1", tool: "bash" }))
      first.push(envelope(4, "session.updated", { sessionId: "s1", fields: ["title"] }))
      first.push(envelope(5, "session.updated", { sessionId: "s1", fields: ["pinned", "title"] }))
      first.push(
        envelope(6, "automation.run.finished", {
          automationId: "aut_1",
          run: 3,
          outcome: "ok s3cret-pw",
          trigger: "cron",
          action: "prompt",
          durationMs: 42,
        }),
      )
      first.pushRaw(": ping\n\n")
      await waitUntil(() => watcher.events.length === 3, "mapped events")
      expect(watcher.events.map((event) => event.type)).toEqual([
        EVENT.sessionCreated,
        EVENT.sessionUpdated,
        EVENT.automationRunFinished,
      ])
      expect(watcher.events[2]?.data).toEqual({
        automationId: "aut_1",
        run: 3,
        outcome: "ok [redacted]",
        trigger: "cron",
        action: "prompt",
        durationMs: 42,
      })
      // A replayed seq is dropped, never re-emitted.
      first.push(envelope(6, "automation.run.finished", { automationId: "aut_1", run: 3 }))
      first.push(envelope(7, "session.deleted", { sessionId: "s1" }))
      await waitUntil(() => watcher.events.length === 4, "deleted forwarded")
      expect(
        watcher.events.filter((event) => event.type === EVENT.automationRunFinished),
      ).toHaveLength(1)

      first.close()
      await waitUntil(() => streams.length === 2, "reconnect")
      expect(eventsCalls(calls)[1]?.url).toContain("/api/events?since=7")

      const second = streams[1]!
      second.push(envelope(2, "resync_required", {}))
      second.push(envelope(3, "session.deleted", { sessionId: "s9" }))
      await waitUntil(
        () => watcher.events.some((event) => event.data.sessionID === "s9"),
        "post-resync event",
      )
      expect(watcher.events.some((event) => event.type === "resync_required")).toBe(false)
      second.close()
      await waitUntil(() => streams.length === 3, "second reconnect")
      expect(eventsCalls(calls)[2]?.url).toContain("/api/events?since=3")
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("maps queue, compaction and automation-delivered events and drops local-synthesized types", async () => {
    const global = controlledGlobal()
    const { backend } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return global.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(
        () => watcher.events.length === 0 && global !== undefined,
        "watcher ready",
      )
      global.push(envelope(1, "message.added", { sessionId: "s1", messageId: 9, role: "user" }))
      global.push(envelope(2, "run.finished", { sessionId: "s1", messageId: 9 }))
      global.push(envelope(3, "form.asked", { sessionId: "s1", formId: "f1" }))
      global.push(envelope(4, "handoff.requested", { sessionId: "s1", handoffId: "h1", ruleId: "r1" }))
      global.push(envelope(5, "session.created", { sessionId: "x".repeat(201), agent: "build" }))
      global.push(envelope(6, "queue.enqueued", { sessionId: "s1", entryId: "que_1" }))
      global.push(envelope(7, "queue.delivered", { sessionId: "s1", entryId: "que_1", messageId: 44 }))
      global.push(envelope(8, "queue.cancelled", { sessionId: "s1", entryId: "que_2" }))
      global.push(envelope(9, "session.compacted", { sessionId: "s1", compactionId: "cmp_1" }))
      global.push(envelope(10, "automation.delivered", { sessionId: "s1", automationId: "aut_1" }))
      global.push(envelope(11, "session.deleted", { sessionId: "s3cret-pw" }))
      await waitUntil(() => watcher.events.length === 6, "mapped batch")
      expect(watcher.events.map((event) => event.type)).toEqual([
        EVENT.inboxEnqueued,
        EVENT.inboxDelivered,
        EVENT.inboxCancelled,
        EVENT.compactionEnded,
        EVENT.automationDelivered,
        EVENT.sessionDeleted,
      ])
      expect(watcher.events[0]?.data).toEqual({
        sessionID: "s1",
        messageID: "que_1",
        kind: "user",
        delivery: "queue",
        created: 6_000,
      })
      expect(watcher.events[1]?.data).toEqual({ sessionID: "s1", messageID: "que_1" })
      expect(watcher.events[3]?.data).toEqual({ sessionID: "s1", compactionId: "cmp_1" })
      expect(watcher.events[5]?.data).toEqual({ sessionID: "[redacted]" })
      expect(JSON.stringify(watcher.events)).not.toContain("s3cret-pw")
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("keeps local subscribe working while Hans is down and backs off between retries", async () => {
    const delays: number[] = []
    const streams: ReturnType<typeof controlledGlobal>[] = []
    let attempts = 0
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.includes("/api/events")) {
          attempts += 1
          if (attempts <= 3) throw new TypeError("fetch failed")
          const stream = controlledGlobal()
          streams.push(stream)
          return stream.response
        }
        if (call.url.endsWith("/messages")) {
          return sseResponse([
            { type: "user", message: { id: 1, role: "user", content: "hi" } },
            { type: "done" },
          ])
        }
        return jsonResponse({})
      },
      {
        globalEventsDelay: async (delayMs) => {
          delays.push(delayMs)
        },
        // Pin jitter at the top of its range so delays stay exact.
        globalEventsRandom: () => 1,
      },
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitUntil(
        () => watcher.events.some((event) => event.type === EVENT.executionSucceeded),
        "local turn events",
      )
      await waitUntil(() => attempts >= 4, "global retries")
      expect(delays.slice(0, 3)).toEqual([250, 500, 1000])
      streams[0]!.push(envelope(1, "session.deleted", { sessionId: "s7" }))
      await waitUntil(
        () => watcher.events.some((event) => event.data.sessionID === "s7"),
        "global event after recovery",
      )
      streams[0]!.close()
      await waitUntil(() => streams.length === 2, "reconnect after frame")
      // One frame is not a sustained connection, so the backoff keeps
      // doubling (the 1000 ms wait advanced the base to 2000 ms).
      expect(delays[3]).toBe(2000)
      expect(eventsCalls(calls).length).toBeGreaterThanOrEqual(5)
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("dispose aborts the in-flight global fetch and stops reconnecting", async () => {
    const global = controlledGlobal()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return global.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => eventsCalls(calls).length === 1, "global fetch")
      backend.dispose()
      expect(eventsCalls(calls)[0]?.signal?.aborted).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(eventsCalls(calls)).toHaveLength(1)
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("bounds session.updated fields: 5000 repeats forward as one deduped entry", async () => {
    const global = controlledGlobal()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return global.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => eventsCalls(calls).length === 1, "global stream")
      global.push(
        envelope(1, "session.updated", {
          sessionId: "s1",
          fields: Array.from({ length: 5000 }, () => "pinned"),
        }),
      )
      await waitUntil(() => watcher.events.length === 1, "updated forwarded")
      expect(watcher.events[0]?.data).toEqual({
        sessionID: "s1",
        fields: ["pinned"],
      })
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("forwards bounded session.updated values of forwarded fields only", async () => {
    const global = controlledGlobal()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return global.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => eventsCalls(calls).length === 1, "global stream")
      global.push(
        envelope(1, "session.updated", {
          sessionId: "s1",
          fields: ["model", "pinned", "paused", "title"],
          model: "m".repeat(500),
          pinned: true,
          paused: "yes",
          title: "t".repeat(5000),
        }),
      )
      await waitUntil(() => watcher.events.length === 1, "updated forwarded")
      expect(watcher.events[0]?.data).toEqual({
        sessionID: "s1",
        fields: ["model", "pinned", "paused"],
        model: "m".repeat(200),
        pinned: true,
      })

      // A valid value never rides along when its field is not forwarded.
      global.push(
        envelope(2, "session.updated", {
          sessionId: "s1",
          fields: ["archived"],
          archived: false,
          paused: true,
        }),
      )
      await waitUntil(() => watcher.events.length === 2, "second updated forwarded")
      expect(watcher.events[1]?.data).toEqual({
        sessionID: "s1",
        fields: ["archived"],
        archived: false,
      })
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("ignores poisoned seq values so lastSeq/since stay on the last valid seq", async () => {
    const streams: ReturnType<typeof controlledGlobal>[] = []
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) {
        const stream = controlledGlobal()
        streams.push(stream)
        return stream.response
      }
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      await waitUntil(() => streams.length === 1, "first global stream")
      const first = streams[0]!
      first.push(envelope(1, "session.deleted", { sessionId: "s1" }))
      // evt_<400 digits> overflows Number() to Infinity: no valid seq, so the
      // frame forwards under undefined-seq semantics but advances nothing.
      first.push({
        id: `evt_${"9".repeat(400)}`,
        type: "session.deleted",
        data: { sessionId: "poison400" },
      })
      // Finite but unsafe integer seq (1e21): likewise never usable as since.
      first.push({
        id: `evt_${1e21}`,
        seq: 1e21,
        created: 1_000,
        type: "session.deleted",
        data: { sessionId: "poison1e21" },
      })
      first.push(envelope(2, "session.deleted", { sessionId: "s2" }))
      await waitUntil(() => watcher.events.length === 4, "all frames forwarded")
      expect(watcher.events.map((event) => event.data.sessionID)).toEqual([
        "s1",
        "poison400",
        "poison1e21",
        "s2",
      ])
      first.close()
      await waitUntil(() => streams.length === 2, "reconnect")
      const url = eventsCalls(calls)[1]?.url ?? ""
      expect(url).toContain("/api/events?since=2")
      expect(url).not.toContain("Infinity")
      expect(url).not.toContain("e+21")
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

})
