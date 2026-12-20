import { describe, expect, it, vi } from "vitest"
import { EVENT } from "@openchat/contracts"
import type { EventEnvelope, TurnPolicy } from "@openchat/contracts"
import { currentHansUser, runWithHansUser } from "@openchat/opencode"

import { FallbackEngine } from "../src/fallback-engine"
import { PrincipalEvents, UNKNOWN_SESSION_EVENT } from "../src/principal-events"
import { SessionOwners } from "../src/session-owners"

async function until(predicate: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function twoModelPolicy(): TurnPolicy {
  return {
    surface: "chat",
    chain: [
      { providerID: "free", modelID: "glm", isFree: true },
      { providerID: "paid", modelID: "gpt" },
    ],
    paidDailyTurns: 10,
    contextSoftCap: 0,
  }
}

function stubEngine() {
  return {
    observe: vi.fn(),
    onFailure: vi.fn(async () => ({ suppress: false, events: [] })),
    onSuccess: vi.fn(async () => []),
    forget: vi.fn(),
  } as unknown as Pick<FallbackEngine, "observe" | "onFailure" | "onSuccess" | "forget">
}

/**
 * A backend whose event streams are bucketed by the caller's principal, like
 * Hans' per-owner bus: a subscriber only sees events pushed to its own bucket.
 * `prompt` records the identity context of the call.
 */
function principalBackend() {
  const streams = new Map<string, Set<(event: EventEnvelope) => void>>()
  const subscribed: string[] = []
  const prompts: Array<{ sessionID: string; principal: string | undefined }> = []

  const backend = {
    subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
      const principal = currentHansUser() ?? ""
      subscribed.push(principal)
      return {
        [Symbol.asyncIterator]: () => {
          const queue: EventEnvelope[] = []
          let wake: ((result: IteratorResult<EventEnvelope>) => void) | undefined
          let done = signal?.aborted ?? false
          const finish = () => {
            done = true
            const parked = wake
            wake = undefined
            parked?.({ value: undefined, done: true })
          }
          const listener = (event: EventEnvelope) => {
            if (done) return
            const parked = wake
            if (parked !== undefined) {
              wake = undefined
              parked({ value: event, done: false })
              return
            }
            queue.push(event)
          }
          let listeners = streams.get(principal)
          if (listeners === undefined) {
            listeners = new Set()
            streams.set(principal, listeners)
          }
          listeners.add(listener)
          signal?.addEventListener("abort", () => {
            listeners.delete(listener)
            finish()
          }, { once: true })
          return {
            next: () => {
              const event = queue.shift()
              if (event !== undefined) return Promise.resolve({ value: event, done: false })
              if (done) return Promise.resolve({ value: undefined, done: true })
              return new Promise<IteratorResult<EventEnvelope>>((resolve) => {
                wake = resolve
              })
            },
            return: async () => {
              listeners.delete(listener)
              finish()
              return { value: undefined, done: true }
            },
          }
        },
      }
    },
    async prompt(sessionID: string) {
      prompts.push({ sessionID, principal: currentHansUser() })
      return { messageID: "msg_retry" }
    },
  }

  const push = (principal: string, event: EventEnvelope) => {
    for (const listener of streams.get(principal) ?? []) listener(event)
  }
  return { backend, push, prompts, subscribed }
}

function envelope(type: string, data: Record<string, unknown>, id = "evt_1"): EventEnvelope {
  return { id, created: 1_700_000_000_000, type, data }
}

describe("PrincipalEvents", () => {
  it("keeps one stream per principal and never crosses their events", async () => {
    const { backend, push, subscribed } = principalBackend()
    const events = new PrincipalEvents({
      backend,
      engine: stubEngine(),
      warn: () => {},
      reconnectMs: 5,
    })
    const alice: EventEnvelope[] = []
    const bob: EventEnvelope[] = []
    const abortAlice = new AbortController()
    const abortBob = new AbortController()
    const consume = (principal: string, sink: EventEnvelope[], signal: AbortSignal) =>
      (async () => {
        for await (const event of events.subscribe(principal, signal)) sink.push(event)
      })()
    const consumedAlice = consume("alice", alice, abortAlice.signal)
    const consumedBob = consume("bob", bob, abortBob.signal)
    try {
      expect(subscribed).toEqual(["alice", "bob"])

      push("alice", envelope(EVENT.textDelta, { sessionID: "ses_a", delta: "hi" }))
      await until(() => alice.length === 1)
      expect(alice.map((event) => event.data.sessionID)).toEqual(["ses_a"])
      // Give bob's stream a chance to (wrongly) receive it.
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(bob).toHaveLength(0)

      push("bob", envelope(EVENT.textDelta, { sessionID: "ses_b", delta: "yo" }))
      await until(() => bob.length === 1)
      expect(bob.map((event) => event.data.sessionID)).toEqual(["ses_b"])
      expect(alice).toHaveLength(1)

      // ensure() is idempotent: a second subscriber reuses the same hub.
      const again = events.subscribe("alice")
      expect(subscribed).toEqual(["alice", "bob"])
      await (again[Symbol.asyncIterator]().return?.())
    } finally {
      abortAlice.abort()
      abortBob.abort()
      events.stop()
      await consumedAlice.catch(() => {})
      await consumedBob.catch(() => {})
    }
  })

  it("runs a failed turn's retry prompt inside the session owner's context", async () => {
    const { backend, push, prompts } = principalBackend()
    const engine = new FallbackEngine({
      backend,
      ledger: {
        record: async () => {},
        paidTurnsToday: async () => 0,
      },
    })
    const events = new PrincipalEvents({
      backend,
      engine,
      warn: () => {},
      reconnectMs: 5,
    })
    // A prompt request registers the turn while running as alice.
    runWithHansUser("alice", () => {
      engine.begin(
        "ses_1",
        { text: "hello" },
        twoModelPolicy(),
        { providerID: "free", modelID: "glm", isFree: true },
      )
    })
    const abort = new AbortController()
    const consumed = (async () => {
      for await (const _event of events.subscribe("alice", abort.signal)) {
        // Drive the hub; the retry is a side effect.
      }
    })()
    try {
      push(
        "alice",
        envelope(EVENT.executionFailed, { sessionID: "ses_1", code: "provider_error" }),
      )
      await until(() => prompts.length === 1)
      expect(prompts[0]?.sessionID).toBe("ses_1")
      // The observer's loop inherited alice's identity, so the retry POST is hers.
      expect(prompts[0]?.principal).toBe("alice")
    } finally {
      abort.abort()
      events.stop()
      await consumed.catch(() => {})
    }
  })

  it("routes a session event to its owner and drops unknown sessions once", async () => {
    const { backend } = principalBackend()
    const owners = new SessionOwners()
    owners.record("ses_a", "alice")
    const warn = vi.fn()
    const events = new PrincipalEvents({
      backend,
      engine: stubEngine(),
      owners,
      warn,
      reconnectMs: 5,
    })
    const received: EventEnvelope[] = []
    const abort = new AbortController()
    const consumed = (async () => {
      for await (const event of events.subscribe("alice", abort.signal)) received.push(event)
    })()
    const receipt = (sessionID: string) =>
      envelope(EVENT.artifact, { sessionID, partID: "part_1" }, `evt_${sessionID}`)
    try {
      events.emitForSession(receipt("ses_a"))
      await until(() => received.length === 1)
      expect(received[0]?.data.sessionID).toBe("ses_a")
      expect(warn).not.toHaveBeenCalled()

      events.emitForSession(receipt("ses_unknown"))
      events.emitForSession(receipt("ses_unknown_2"))
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(received).toHaveLength(1)
      // One fixed line per process: no ids, no content, no repeat.
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(UNKNOWN_SESSION_EVENT)
    } finally {
      abort.abort()
      events.stop()
      await consumed.catch(() => {})
    }
  })

  it("revokes one principal's hub and ends its subscribers", async () => {
    const { backend } = principalBackend()
    const events = new PrincipalEvents({ backend, engine: stubEngine(), reconnectMs: 5 })
    const abort = new AbortController()
    const consumed = (async () => {
      for await (const _event of events.subscribe("alice", abort.signal)) {
        // Drain until the hub is revoked.
      }
    })()
    try {
      await until(() => true)
      expect(events.revoke("alice")).toBe(true)
      await consumed
      // A second revoke has nothing left to dispose.
      expect(events.revoke("alice")).toBe(false)
    } finally {
      events.stop()
      await consumed.catch(() => {})
    }
  })
})
