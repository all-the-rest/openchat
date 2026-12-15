import { describe, expect, it } from "vitest"
import {
  controlledSse,
  hansBackend,
  jsonResponse,
  rejectsWith,
  waitUntil,
} from "./hans-helpers"

describe("Hans phase-3 inbox and queue", () => {
  it("lists bounded sanitized inbox entries and cancels by entry id", async () => {
    const longText = "x".repeat(128 * 1024 + 10)
    const longId = "i".repeat(201)
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions/s1/inbox")) {
        return jsonResponse({
          data: [
            { id: "que_1", text: "hello s3cret-pw", model: "m1", createdAt: 1_234 },
            { id: "que_2", text: "second", createdAt: 2_234 },
            { id: "", text: "bad" },
            { id: longId, text: "long id" },
            { id: "que_3", text: longText, createdAt: 3_234 },
          ],
        })
      }
      if (call.method === "DELETE" && call.url.endsWith("/api/sessions/s1/inbox/que_1")) {
        return jsonResponse({ cancelled: true })
      }
      if (call.method === "DELETE" && call.url.endsWith("/api/sessions/s1/inbox/missing")) {
        return jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404)
      }
      return jsonResponse({}, 404)
    })

    const entries = await backend.listInbox("s1")
    expect(entries).toEqual([
      {
        id: "que_1",
        sessionID: "s1",
        kind: "user",
        text: "hello [redacted]",
        delivery: "queue",
        created: 1_234,
      },
      {
        id: "que_2",
        sessionID: "s1",
        kind: "user",
        text: "second",
        delivery: "queue",
        created: 2_234,
      },
      {
        id: "que_3",
        sessionID: "s1",
        kind: "user",
        text: `${"x".repeat(128 * 1024 - 1)}…`,
        delivery: "queue",
        created: 3_234,
      },
    ])
    expect(entries[2]?.text.length).toBe(128 * 1024)
    expect(entries[2]?.text.length).toBeLessThanOrEqual(128 * 1024)

    await backend.cancelQueued("s1", "que_1")
    expect(calls.at(-1)?.method).toBe("DELETE")
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/sessions/s1/inbox/que_1",
    )
    await rejectsWith(backend.cancelQueued("s1", "missing"), "not_found")

    const missing = hansBackend(() =>
      jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404),
    )
    await rejectsWith(missing.backend.listInbox("gone"), "not_found")
    await rejectsWith(missing.backend.cancelQueued("gone", "que_1"), "not_found")
  })

  it("forwards queued prompts with their model and rejects malformed queue replies", async () => {
    const controlled = controlledSse()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/models")) {
        return jsonResponse({ data: [{ id: "m1" }], default: "m1" })
      }
      if (call.url.endsWith("/messages")) {
        const body = call.body as Record<string, unknown> | undefined
        if (body?.content === "malformed") {
          return jsonResponse({ id: "que_6", status: "started" }, 200)
        }
        if (body?.delivery === "queue") {
          return jsonResponse({ id: "que_5", status: "queued", position: 2 }, 202)
        }
        return controlled.response
      }
      return jsonResponse({})
    })
    controlled.push({ type: "user", message: { id: 1, role: "user", content: "first" } })
    expect(await backend.prompt("s1", { text: "first", model: "m1" })).toEqual({
      messageID: "1",
    })
    expect(
      await backend.prompt("s1", {
        text: "second",
        model: "m1",
        delivery: "queue",
      }),
    ).toEqual({ messageID: "que_5", queued: true })
    expect(
      calls.filter((call) => call.url.endsWith("/messages")).at(-1)?.body,
    ).toEqual({ content: "second", model: "m1", delivery: "queue" })

    const malformed = await rejectsWith(
      backend.prompt("s1", { text: "malformed", delivery: "queue" }),
      "unavailable",
    )
    expect(malformed.message).toContain("invalid queue response")

    const slash = await rejectsWith(
      backend.prompt("s1", { text: "/goal ship", delivery: "queue" }),
      "conflict",
    )
    expect(slash.message).toContain("hans#57")
    expect(calls.every((call) => !call.url.endsWith("/command"))).toBe(true)
    controlled.push({ type: "done" })
    controlled.close()
    await waitUntil(
      async () => (await backend.sessionContext("s1")).streaming === false,
      "run to finish",
    )
  })

  it("rejects queued prompts while the active run is unaccepted, then forwards after acceptance", async () => {
    const controlled = controlledSse()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/messages")) {
        const body = call.body as Record<string, unknown> | undefined
        if (body?.delivery === "queue") {
          return jsonResponse({ id: "que_9", status: "queued", position: 1 }, 202)
        }
        return controlled.response
      }
      return jsonResponse({})
    })
    const first = backend.prompt("s1", { text: "first" })
    await waitUntil(
      () => calls.some((call) => call.url.endsWith("/messages")),
      "first turn request to start",
    )
    const early = await rejectsWith(
      backend.prompt("s1", { text: "second", delivery: "queue" }),
      "conflict",
    )
    expect(early.message).toContain("still starting")
    expect(calls.filter((call) => call.url.endsWith("/messages"))).toHaveLength(1)

    controlled.push({ type: "user", message: { id: 1, role: "user", content: "first" } })
    expect(await first).toEqual({ messageID: "1" })
    expect(
      await backend.prompt("s1", { text: "second", delivery: "queue" }),
    ).toEqual({ messageID: "que_9", queued: true })
    expect(
      calls.filter((call) => call.url.endsWith("/messages")).at(-1)?.body,
    ).toEqual({ content: "second", delivery: "queue" })
    controlled.push({ type: "done" })
    controlled.close()
    await waitUntil(
      async () => (await backend.sessionContext("s1")).streaming === false,
      "run to finish",
    )
  })

  it("maps queue-full conflicts and keeps non-queue conflicts unchanged", async () => {
    const controlled = controlledSse()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/messages")) {
        const body = call.body as Record<string, unknown> | undefined
        if (body?.delivery === "queue") {
          return jsonResponse({ _tag: "Conflict", message: "queue is full" }, 409)
        }
        return controlled.response
      }
      return jsonResponse({})
    })
    controlled.push({ type: "user", message: { id: 2, role: "user", content: "first" } })
    expect(await backend.prompt("s1", { text: "first" })).toEqual({ messageID: "2" })

    const nonQueue = await rejectsWith(backend.prompt("s1", { text: "second" }), "conflict")
    expect(nonQueue.message).not.toContain("hans#57")
    const full = await rejectsWith(
      backend.prompt("s1", { text: "second", delivery: "queue" }),
      "conflict",
    )
    expect(full.message).toContain("queue is full")
    expect(calls.filter((call) => call.url.endsWith("/messages"))).toHaveLength(2)
    controlled.push({ type: "done" })
    controlled.close()
  })
})
