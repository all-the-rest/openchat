import { describe, expect, it, vi } from "vitest"
import {
  TRANSCRIPT_PAGE_MAX_BYTES,
  type Message,
  type SessionInfo,
  type TranscriptPage,
} from "@openchat/contracts"
import { json, login, makeServer } from "./helpers"

describe("opt-in transcript pages", () => {
  it("reads a >4 MiB transcript from latest to oldest without loss, despite a live append", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const headers = { cookie, "content-type": "application/json" }
    const session = await json<SessionInfo>(await server.app.request("/api/sessions", {
      method: "POST", headers, body: "{}",
    }))
    // Real FakeBackend, not a stubbed page return. A sufficiently large
    // synthetic transcript reproduces the Rune full-response bridge failure.
    for (let i = 0; i < 36; i++) server.backend.seedTranscript(session.id, 500)
    const url = `/api/sessions/${session.id}/messages`
    const old = await server.app.request(url, { headers })
    const oldText = await old.text()
    expect(Buffer.byteLength(oldText)).toBeGreaterThan(4 * 1024 * 1024)
    const original = JSON.parse(oldText) as Message[]
    const pages: Message[][] = []
    let before: string | null = null
    let requests = 0
    do {
      const query = new URLSearchParams({ limit: "100" })
      if (before !== null) query.set("before", before)
      const response = await server.app.request(`${url}/page?${query}`, { headers })
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toBe("no-store")
      const text = await response.text()
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(TRANSCRIPT_PAGE_MAX_BYTES)
      const page = JSON.parse(text) as TranscriptPage
      expect(page.messages.length).toBeGreaterThan(0)
      expect(page.messages[0]?.role).toBe("user")
      expect(page.messages.at(-1)?.role).toBe("assistant")
      if (requests++ === 0) {
        expect(page.messages.at(-1)?.id).toBe(original.at(-1)?.id)
        // The exclusive anchor is an ID, not an offset from the latest row.
        server.backend.seedTranscript(session.id, 2)
      }
      pages.unshift(page.messages)
      expect(page.nextBefore).not.toBe(before === null ? "" : before)
      before = page.nextBefore
      expect(requests).toBeLessThan(200)
    } while (before !== null)
    expect(pages.flat()).toEqual(original)
    expect(await server.backend.listMessages(session.id)).toHaveLength(original.length + 2)
  }, 30_000)

  it("keeps the existing endpoint shape and rejects invalid, unknown, and unauthorized pages", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const headers = { cookie, "content-type": "application/json" }
    const session = await json<SessionInfo>(await server.app.request("/api/sessions", {
      method: "POST", headers, body: "{}",
    }))
    const path = `/api/sessions/${session.id}/messages`
    const read = (suffix = "", auth = true) => server.app.request(path + suffix, auth ? { headers } : {})
    expect(await json(await read())).toEqual([])
    expect(await json(await read("/page"))).toEqual({ messages: [], nextBefore: null })
    expect((await read("/page", false)).status).toBe(401)
    for (const q of ["limit=0", "limit=-1", "limit=101", "limit=01", "limit=1.5",
      "limit=1&limit=2", "before=", "before=a&before=b", "before=%00", "before=unknown"]) {
      expect((await read(`/page?${q}`)).status).toBe(400)
    }
    const foreign = await server.app.request("/api/sessions/ses_foreign/messages/page", { headers })
    expect(foreign.status).toBe(404)
    expect(server.app.sessionOwners.owner("ses_foreign")).toBeUndefined()
    const other = await json<SessionInfo>(await server.app.request("/api/sessions", {
      method: "POST", headers, body: "{}",
    }))
    server.backend.seedTranscript(other.id, 4)
    const otherCursor = (await server.backend.listMessages(other.id))[2]!.id
    expect((await read(`/page?before=${encodeURIComponent(otherCursor)}`)).status).toBe(400)
    server.backend.seedTranscript(session.id, 4)
    const assistant = (await server.backend.listMessages(session.id))[1]!.id
    expect((await read(`/page?before=${encodeURIComponent(assistant)}`)).status).toBe(400)
  })
  it("checks actual UTF-8 envelope again at the route boundary", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const headers = { cookie, "content-type": "application/json" }
    const session = await json<SessionInfo>(await server.app.request("/api/sessions", {
      method: "POST", headers, body: "{}",
    }))
    vi.spyOn(server.backend, "listMessagePage").mockResolvedValue({
      messages: [{ id: "m", sessionID: session.id, created: 0, role: "user", status: "complete",
        parts: [{ type: "text", id: "p", text: "😀".repeat(TRANSCRIPT_PAGE_MAX_BYTES / 4) }] }],
      nextBefore: null,
    })
    const response = await server.app.request(`/api/sessions/${session.id}/messages/page`, { headers })
    expect(response.status).toBe(413)
    expect(await json(response)).toMatchObject({ error: { code: "payload_too_large" } })
  })

})
