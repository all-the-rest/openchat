import { describe, expect, it } from "vitest"
import { runWithHansUser } from "../src/hans-identity"
import {
  controlledGlobal,
  envelope,
  globalEventCalls as eventsCalls,
  hansBackend,
  jsonResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

describe("Hans global events per principal (#99)", () => {
  it("keeps one stream and one event bucket per principal (#99)", async () => {
    const streams: ReturnType<typeof controlledGlobal>[] = []
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) {
        const stream = controlledGlobal()
        streams.push(stream)
        return stream.response
      }
      return jsonResponse({})
    })
    const alice = runWithHansUser("alice", () => watchEvents(backend))
    const bob = runWithHansUser("bob", () => watchEvents(backend))
    try {
      await waitUntil(() => streams.length === 2, "one stream per principal")
      expect(eventsCalls(calls)).toHaveLength(2)

      streams[0]!.push(envelope(1, "session.created", { sessionId: "a1", agent: "build" }))
      await waitUntil(() => alice.events.length === 1, "alice event")
      expect(bob.events).toHaveLength(0)

      streams[1]!.push(envelope(1, "session.created", { sessionId: "b1", agent: "build" }))
      await waitUntil(() => bob.events.length === 1, "bob event")
      expect(alice.events.map((event) => event.data.sessionID)).toEqual(["a1"])
      expect(bob.events.map((event) => event.data.sessionID)).toEqual(["b1"])

      // The last subscriber of a principal tears its stream down; the next
      // subscribe opens a fresh one instead of reusing a stale identity.
      alice.stop()
      const aliceAgain = runWithHansUser("alice", () => watchEvents(backend))
      try {
        await waitUntil(() => streams.length === 3, "alice stream restarted")
        streams[2]!.push(envelope(1, "session.created", { sessionId: "a2", agent: "build" }))
        await waitUntil(() => aliceAgain.events.length === 1, "alice event after restart")
        expect(aliceAgain.events.map((event) => event.data.sessionID)).toEqual(["a2"])
        expect(bob.events.map((event) => event.data.sessionID)).toEqual(["b1"])
      } finally {
        aliceAgain.stop()
      }
    } finally {
      alice.stop()
      bob.stop()
      backend.dispose()
    }
  })

})
