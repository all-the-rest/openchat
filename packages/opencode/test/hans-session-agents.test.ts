import { describe, expect, it } from "vitest"
import {
  SESSION_ROW,
  hansBackend,
  jsonResponse,
  rejectsWith,
  sseResponse,
} from "./hans-helpers"

describe("Hans session agent tracking bounds", () => {
  it("forgets the tracked agent when a session is deleted", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      if (call.method === "DELETE" && call.url.endsWith("/api/sessions/s1")) {
        return jsonResponse({ ok: true })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 5, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    await backend.listSessions()
    await rejectsWith(backend.prompt("s1", { text: "hi", agent: "plan" }), "unsupported")
    await backend.deleteSession("s1")
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1)
    // The tracked agent is gone with the session, so the switch proceeds.
    expect(await backend.prompt("s1", { text: "hi", agent: "plan" })).toEqual({
      messageID: "5",
    })
  })

  it("caps tracked session agents at 512, evicting the oldest entries", async () => {
    const rows = Array.from({ length: 600 }, (_, index) => ({
      ...SESSION_ROW,
      id: `cap-${index}`,
      agent: "build",
    }))
    const { backend } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: rows })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 9, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    await backend.listSessions()
    // cap-0 was evicted (oldest of 600 entries in a 512 map): switch proceeds.
    expect(await backend.prompt("cap-0", { text: "hi", agent: "plan" })).toEqual({
      messageID: "9",
    })
    // cap-599 is still tracked: the switch stays gated.
    await rejectsWith(backend.prompt("cap-599", { text: "hi", agent: "plan" }), "unsupported")
  })

  it("stores tracked agents sanitized and bounded to 200 characters", async () => {
    const rawAgent = `s3cret-pw-${"a".repeat(500)}`
    const row = { ...SESSION_ROW, agent: rawAgent }
    const { backend } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [row] })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 9, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    await backend.listSessions()
    // The raw upstream string (with the password) is never retained: the
    // switch gate compares against the sanitized, 200-char truncated form.
    await rejectsWith(backend.prompt("s1", { text: "hi", agent: rawAgent }), "unsupported")
    const stored = `[redacted]-${"a".repeat(188)}…`
    expect(Array.from(stored)).toHaveLength(200)
    expect(await backend.prompt("s1", { text: "hi", agent: stored })).toEqual({
      messageID: "9",
    })
  })

  it("stops tracking beyond the 1000-row session cap", async () => {
    const rows = Array.from({ length: 1_500 }, (_, index) => ({
      ...SESSION_ROW,
      id: `many-${index}`,
      agent: "build",
    }))
    const { backend } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: rows })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 9, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    await backend.listSessions()
    // many-1499 was beyond the sliced tracking input: never tracked, so an
    // agent switch proceeds. many-999 (last inside the cap) stays gated.
    expect(await backend.prompt("many-1499", { text: "hi", agent: "plan" })).toEqual({
      messageID: "9",
    })
    await rejectsWith(backend.prompt("many-999", { text: "hi", agent: "plan" }), "unsupported")
  })

  it("refreshes LRU position when an already-tracked session is re-tracked", async () => {
    const rowFor = (id: string) => ({ ...SESSION_ROW, id, agent: "build" })
    const batches = [
      Array.from({ length: 600 }, (_, index) => rowFor(`cap-${index}`)),
      [rowFor("cap-100")],
      Array.from({ length: 400 }, (_, index) => rowFor(`new-${index}`)),
    ]
    let lists = 0
    const { backend } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: batches[lists++] ?? [] })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 9, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    await backend.listSessions() // 600 tracked, cap keeps cap-88..cap-599
    await backend.listSessions() // re-track cap-100: becomes most-recent
    await backend.listSessions() // 400 new entries evict the 400 oldest
    // cap-100 survived eviction thanks to the refresh; cap-101 did not.
    await rejectsWith(backend.prompt("cap-100", { text: "hi", agent: "plan" }), "unsupported")
    expect(await backend.prompt("cap-101", { text: "hi", agent: "plan" })).toEqual({
      messageID: "9",
    })
  })

  it("ignores a context-probe detail row whose id does not match the session", async () => {
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/api/sessions/s1/context")) {
        return jsonResponse({ sessionId: "s1", usage: null, streaming: false })
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions/s1")) {
        return jsonResponse({ ...SESSION_ROW, id: "other", messages: [] })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 9, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    expect(await backend.sessionContext("s1")).toEqual({ usage: null, streaming: false })
    // Mismatched detail is treated as absent: neither s1 nor the echoed id
    // gained a tracked agent, so both switches proceed untracked.
    expect(await backend.prompt("s1", { text: "hi", agent: "plan" })).toEqual({
      messageID: "9",
    })
    expect(await backend.prompt("other", { text: "hi", agent: "plan" })).toEqual({
      messageID: "9",
    })
  })
})
