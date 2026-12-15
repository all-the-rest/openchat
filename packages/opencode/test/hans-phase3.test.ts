import { describe, expect, it } from "vitest"
import {
  SESSION_ROW,
  controlledSse,
  hansBackend,
  jsonResponse,
  rejectsWith,
  waitUntil,
} from "./hans-helpers"

const COMPLETE_USAGE = {
  input: 11,
  output: 7,
  reasoning: 2,
  cache: { read: 3, write: 4 },
}

describe("Hans phase-3 context and compaction", () => {
  it("maps complete context usage and keeps absent fields not reported", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/sessions/s1/context")) {
        return jsonResponse({
          sessionId: "s1",
          usage: COMPLETE_USAGE,
          streaming: false,
          model: "m1",
          contextLimit: 32_000,
        })
      }
      if (call.url.endsWith("/api/sessions/s2/context")) {
        return jsonResponse({ sessionId: "s2", usage: null, streaming: false })
      }
      if (call.url.endsWith("/api/sessions/s3/context")) {
        return jsonResponse({
          sessionId: "s3",
          usage: { input: 11, output: 7 },
          streaming: false,
        })
      }
      if (call.url.endsWith("/api/sessions/s4/context")) {
        return jsonResponse({
          sessionId: "s4",
          usage: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          streaming: false,
        })
      }
      if (call.url.endsWith("/api/sessions/s5/context")) {
        return jsonResponse({ sessionId: "s5", usage: null, streaming: true })
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({
          data: ["s1", "s2", "s3", "s4", "s5"].map((id) => ({
            ...SESSION_ROW,
            id,
          })),
        })
      }
      return jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404)
    })

    expect(await backend.sessionContext("s1")).toEqual({
      usage: COMPLETE_USAGE,
      streaming: false,
    })
    expect(calls[0]?.method).toBe("GET")
    expect(calls[0]?.url).toBe(
      "http://hans.internal:8787/api/sessions/s1/context",
    )
    expect(await backend.sessionContext("s2")).toEqual({
      usage: null,
      streaming: false,
    })
    expect(await backend.sessionContext("s3")).toEqual({
      usage: null,
      streaming: false,
    })
    expect(await backend.sessionContext("s4")).toEqual({
      usage: null,
      streaming: false,
    })
    // Host streaming is honored even without a local active run.
    expect(await backend.sessionContext("s5")).toEqual({
      usage: null,
      streaming: true,
    })
    const missing = await rejectsWith(backend.sessionContext("gone"), "not_found")
    expect(missing.message).toContain("Not found")
  })

  it("combines host and local streaming flags with local or host true", async () => {
    const controlled = controlledSse()
    let hostStreaming = false
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/messages")) return controlled.response
      if (call.url.endsWith("/api/sessions/s1/context")) {
        return jsonResponse({
          sessionId: "s1",
          usage: null,
          streaming: hostStreaming,
        })
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      return jsonResponse({})
    })
    // Both false -> false.
    expect(await backend.sessionContext("s1")).toEqual({
      usage: null,
      streaming: false,
    })
    // Non-boolean host streaming is treated as false.
    hostStreaming = "yes" as unknown as boolean
    expect(await backend.sessionContext("s1")).toEqual({
      usage: null,
      streaming: false,
    })
    hostStreaming = false
    controlled.push({ type: "user", message: { id: 1, role: "user", content: "hi" } })
    expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
    // Local true + host false -> true.
    expect(await backend.sessionContext("s1")).toEqual({
      usage: null,
      streaming: true,
    })
    controlled.push({ type: "done" })
    controlled.close()
    await waitUntil(
      async () => (await backend.sessionContext("s1")).streaming === false,
      "run to finish",
    )
    // Host true with no local run -> true.
    hostStreaming = true
    expect(await backend.sessionContext("s1")).toEqual({
      usage: null,
      streaming: true,
    })
  })

  it("probes the single session once for an untracked session's agent", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/sessions/s1/context")) {
        return jsonResponse({ sessionId: "s1", usage: null, streaming: false })
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions/s1")) {
        return jsonResponse({ ...SESSION_ROW, messages: [] })
      }
      return jsonResponse({})
    })
    expect(await backend.sessionContext("s1")).toEqual({
      usage: null,
      streaming: false,
    })
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET http://hans.internal:8787/api/sessions/s1/context",
      "GET http://hans.internal:8787/api/sessions/s1",
    ])
    const mismatch = await rejectsWith(
      backend.prompt("s1", { text: "hi", agent: "plan" }),
      "unsupported",
    )
    expect(mismatch.message).toContain("hans#53")
    expect(calls.every((call) => !call.url.endsWith("/messages"))).toBe(true)

    const before = calls.length
    expect(await backend.sessionContext("s1")).toEqual({
      usage: null,
      streaming: false,
    })
    expect(calls.slice(before).map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET http://hans.internal:8787/api/sessions/s1/context",
    ])
    expect(
      calls.filter((call) => call.url.endsWith("/api/sessions/s1")),
    ).toHaveLength(1)
  })

  it("maps compact options to the strict body and maps the synchronous outcome", async () => {
    let status = 201
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "POST" && call.url.endsWith("/api/sessions/s1/compact")) {
        return jsonResponse(
          {
            id: "cmp_1",
            sessionId: "s1",
            uptoMessageId: 4,
            createdAt: 10,
            status: "compacted",
            summary: "summary s3cret-pw",
          },
          status,
        )
      }
      return jsonResponse({}, 404)
    })

    const outcome = await backend.compact("s1", {
      id: "msg_compact_1",
      reason: "auto",
      waitMs: 20_000,
    })
    expect(outcome).toEqual({
      status: "ended",
      id: "cmp_1",
      summary: "summary [redacted]",
    })
    expect(calls[0]?.body).toEqual({
      idempotencyKey: "msg_compact_1",
      reason: "auto",
    })
    expect(calls[0]?.headers.get("content-type")).toBe("application/json")

    status = 200
    expect(await backend.compact("s1", { id: "msg_compact_1" })).toEqual({
      status: "ended",
      id: "cmp_1",
      summary: "summary [redacted]",
    })
    expect(calls[1]?.body).toEqual({ idempotencyKey: "msg_compact_1" })
    expect(await backend.compact("s1")).toEqual({
      status: "ended",
      id: "cmp_1",
      summary: "summary [redacted]",
    })
    expect(calls[2]?.body).toEqual({})
  })

  it("maps compact conflicts, invalid requests and malformed successes", async () => {
    const conflict = hansBackend(() =>
      jsonResponse({ _tag: "Conflict", message: "session is already running" }, 409),
    )
    expect((await rejectsWith(conflict.backend.compact("s1"), "conflict")).message).toContain(
      "already running",
    )

    const nothing = hansBackend(() =>
      jsonResponse({ _tag: "BadRequest", message: "nothing to compact" }, 400),
    )
    expect((await rejectsWith(nothing.backend.compact("s1"), "invalid")).message).toContain(
      "nothing to compact",
    )

    const missing = hansBackend(() =>
      jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404),
    )
    await rejectsWith(missing.backend.compact("s1"), "not_found")

    const malformed = hansBackend(() =>
      jsonResponse({ id: "cmp_1", status: "weird" }),
    )
    const error = await rejectsWith(malformed.backend.compact("s1"), "unavailable")
    expect(error.message).toContain("invalid compaction outcome")
  })
})

describe("Hans phase-3 fork and session normalization", () => {
  it("forks with a positive integer boundary and maps branch markers", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "POST" && call.url.endsWith("/api/sessions/s1/fork")) {
        return jsonResponse(
          {
            id: "s2",
            title: "Chat (fork)",
            agent: "build",
            parentId: null,
            branchOf: "s1",
            branchBefore: 42,
            forkOf: "s1",
            forkBeforeMessageId: 42,
            pinned: false,
            archived: false,
            created_at: 100,
            updated_at: 200,
          },
          201,
        )
      }
      return jsonResponse({}, 404)
    })
    const fork = await backend.forkSession("s1", "42")
    expect(calls[0]?.method).toBe("POST")
    expect(calls[0]?.url).toBe(
      "http://hans.internal:8787/api/sessions/s1/fork",
    )
    expect(calls[0]?.body).toEqual({ beforeMessageId: 42 })
    expect(fork).toEqual({
      id: "s2",
      title: "Chat (fork)",
      directory: "/workspace",
      created: 100,
      updated: 200,
      pinned: false,
      archived: false,
      paused: false,
      branchOf: "s1",
      branchBefore: "42",
    })
    expect("parentID" in fork).toBe(false)
  })

  it("maps fork errors and rejects non-integer boundaries before calling Hans", async () => {
    const missingParent = hansBackend(() =>
      jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404),
    )
    await rejectsWith(missingParent.backend.forkSession("gone", "42"), "not_found")

    const missingMessage = hansBackend(() =>
      jsonResponse(
        { _tag: "BadRequest", message: "beforeMessageId does not belong to this session" },
        400,
      ),
    )
    const error = await rejectsWith(
      missingMessage.backend.forkSession("s1", "99"),
      "invalid",
    )
    expect(error.message).toContain("does not belong")

    for (const bad of ["abc", "0", "-1", "1.5", ""]) {
      const stub = hansBackend(() => jsonResponse({}, 404))
      await rejectsWith(stub.backend.forkSession("s1", bad), "invalid")
      expect(stub.calls).toHaveLength(0)
    }
  })

  it("normalizes branch aliases, usage and pin/archive flags (#80)", async () => {
    const { backend } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({
          data: [
            {
              ...SESSION_ROW,
              pinned: true,
              archived: true,
              forkOf: "parent",
              forkBeforeMessageId: 9,
              usage: COMPLETE_USAGE,
            },
            {
              ...SESSION_ROW,
              id: "s2",
              parentId: "parent-2",
              usage: { input: 1, output: 2 },
            },
          ],
        })
      }
      return jsonResponse({}, 404)
    })
    const sessions = await backend.listSessions()
    expect(sessions[0]).toEqual({
      id: "s1",
      title: "Chat",
      directory: "/workspace",
      created: 1_000,
      updated: 2_000,
      pinned: true,
      archived: true,
      paused: false,
      branchOf: "parent",
      branchBefore: "9",
      usage: COMPLETE_USAGE,
    })
    expect("parentID" in sessions[0]!).toBe(false)
    expect(sessions[1]).toMatchObject({
      id: "s2",
      parentID: "parent-2",
      pinned: false,
      archived: false,
    })
    expect(sessions[1]?.usage).toBeUndefined()
  })
})
