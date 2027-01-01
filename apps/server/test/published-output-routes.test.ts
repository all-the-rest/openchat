import { describe, expect, it, vi } from "vitest"
import { createSession, login, makeServer } from "./helpers"

describe("published output routes", () => {
  describe.each(["download", "preview"])("%s", (action) => {
    it.each([
      ["session access denied", 404],
      ["ownership unconfirmed", 404],
      ["listing fails", 502],
    ] as const)("never reads files when %s", async (reason, status) => {
      const server = makeServer()
      const cookie = await login(server)
      const denied = reason === "session access denied"
      const id = denied ? "unknown-session" : (await createSession(server, cookie, "Publication fixture")).id
      const readPublishedOutput = vi.fn()
      const listOwnedSessionIDs = vi.fn(async () => {
        if (reason === "listing fails") throw new Error("Listing unavailable")
        return denied ? [id] : []
      })
      Object.assign(server.backend, { readPublishedOutput, listOwnedSessionIDs })
      const response = await server.app.request(`/api/sessions/${id}/published-outputs/${"a".repeat(32)}/${action}`, { headers: { cookie } })
      expect(response.status).toBe(status)
      expect(response.headers.get("cache-control")).toBe("no-store")
      if (denied) expect(listOwnedSessionIDs).not.toHaveBeenCalled()
      else expect(listOwnedSessionIDs).toHaveBeenCalledExactlyOnceWith({ requireComplete: true })
      expect(readPublishedOutput).not.toHaveBeenCalled()
    })
  })

  it("downloads a confirmed owned publication as inert exact bytes", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await createSession(server, cookie, "Publication fixture")
    const bytes = new TextEncoder().encode("synthetic report")
    const ref = { id: "a".repeat(32), sha256: "b".repeat(64), displayName: "report.pdf", mime: "application/pdf" as const, byteLength: bytes.length }
    const readPublishedOutput = vi.fn(async () => ({ bytes, contentType: "application/octet-stream", ref }))
    const listOwnedSessionIDs = vi.fn(async () => [session.id])
    Object.assign(server.backend, { readPublishedOutput, listOwnedSessionIDs })
    const response = await server.app.request(`/api/sessions/${session.id}/published-outputs/${ref.id}/download?before=42`, { headers: { cookie } })
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("application/octet-stream")
    expect(response.headers.get("content-disposition")).toBe("attachment")
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
    expect(listOwnedSessionIDs).toHaveBeenCalledWith({ requireComplete: true })
    expect(readPublishedOutput).toHaveBeenCalledExactlyOnceWith(session.id, ref.id, "42", false)
  })
})
