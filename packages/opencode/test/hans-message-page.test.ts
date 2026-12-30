import { describe, expect, it } from "vitest"
import { hansBackend, jsonResponse } from "./hans-helpers"
import { runWithHansUser } from "../src/hans-identity"

describe("Hans paged transcript adapter", () => {
  it("negotiates support and forwards the exclusive cursor without the legacy full GET", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ transcriptPagination: true })
      return jsonResponse({
        messages: [
          { id: 21, role: "user", content: "q" },
          { id: 22, role: "assistant", content: "", tool_calls: [{ id: "call", name: "read", arguments: {} }] },
          { id: 23, role: "tool", content: "result", tool_call_id: "call" },
        ],
        nextBefore: "21",
      })
    })
    const result = await backend.listMessagePage("s1", { limit: 50, before: "55" })
    expect(calls.map((call) => call.url)).toEqual([
      "http://hans.internal:8787/api/health",
      "http://hans.internal:8787/api/sessions/s1/messages?limit=50&before=55",
    ])
    expect(result.nextBefore).toBe("21")
    expect(result.messages).toHaveLength(2)
    expect(result.messages[1]?.parts).toEqual([
      expect.objectContaining({ type: "tool", callID: "call", status: "success", output: "result" }),
    ])
  })

  it("fails closed on old Hans, missing sessions, bad cursors, oversized groups, and malformed envelopes", async () => {
    const old = hansBackend(() => jsonResponse({ ok: true, version: "0.18.0" }))
    await expect(old.backend.listMessagePage("s", { limit: 50 })).rejects.toMatchObject({ code: "unsupported" })
    expect(old.calls).toHaveLength(1)
    for (const [status, code] of [[404, "not_found"], [400, "invalid"], [413, "payload_too_large"]] as const) {
      const h = hansBackend((call) => call.url.endsWith("/api/health")
        ? jsonResponse({ transcriptPagination: true }) : jsonResponse({}, status))
      await expect(h.backend.listMessagePage("s", { limit: 50 })).rejects.toMatchObject({ code })
      expect(h.calls).toHaveLength(2)
    }
    for (const body of [
      { messages: [], nextBefore: "55" }, // non-progressing cursor
      { messages: [], nextBefore: "56" },
      { messages: [], nextBefore: 12 },
      { messages: [], nextBefore: "01" },
      { messages: [], nextBefore: "some-id" },
      { messages: [] },
      { messages: {} , nextBefore: null },
    ]) {
      const h = hansBackend((call) => call.url.endsWith("/api/health")
        ? jsonResponse({ transcriptPagination: true }) : jsonResponse(body))
      await expect(h.backend.listMessagePage("s", { limit: 50, before: "55" })).rejects.toMatchObject({ code: "unavailable" })
    }
  })
  it("forwards the active identity to both requests and never falls back to service auth", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ transcriptPagination: true })
      if (call.headers.get("X-OpenChat-User") !== "alice") return jsonResponse({}, 404)
      return jsonResponse({ messages: [], nextBefore: null })
    }, { ssoHeader: "X-OpenChat-User" })
    await expect(backend.listMessagePage("s1", { limit: 50 })).rejects.toMatchObject({ code: "unavailable" })
    expect(calls).toHaveLength(0)
    await expect(runWithHansUser("alice", () => backend.listMessagePage("s1", { limit: 50 })))
      .resolves.toEqual({ messages: [], nextBefore: null })
    await expect(runWithHansUser("bob", () => backend.listMessagePage("s1", { limit: 50 })))
      .rejects.toMatchObject({ code: "not_found" })
    expect(calls.map((call) => call.headers.get("X-OpenChat-User"))).toEqual(["alice", "alice", "bob", "bob"])
    expect(calls.every((call) => !call.headers.has("authorization"))).toBe(true)
  })

})
