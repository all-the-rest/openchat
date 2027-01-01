import { describe, expect, it, vi } from "vitest"
import { createSession, login, makeServer } from "./helpers"

describe("published output routes", () => {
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
