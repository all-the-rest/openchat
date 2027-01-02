import { afterEach, describe, expect, it, vi } from "vitest"
import type { SessionInfo } from "@openchat/contracts"
import { json } from "./helpers"
import {
  cleanupTwoUserHarness,
  headers,
  twoUserServer,
  type TwoUserServer,
} from "./two-user-harness"

afterEach(() => cleanupTwoUserHarness())

async function sessionList(server: TwoUserServer, cookie: string): Promise<string[]> {
  const response = await server.app.request("/api/sessions", { headers: { cookie } })
  return (await json<SessionInfo[]>(response)).map((session) => session.id)
}

async function create(server: TwoUserServer, cookie: string, title: string): Promise<string> {
  const response = await server.app.request("/api/sessions", {
    method: "POST",
    headers: headers(cookie),
    body: JSON.stringify({ title }),
  })
  expect(response.status).toBe(200)
  return (await json<SessionInfo>(response)).id
}

describe("two-user isolation (#94): chats", () => {
  it("keeps readable inventory separate from authoritative owner registration", async () => {
    const server = await twoUserServer()
    const id = await create(server, server.adminCookie, "shared readable fixture")
    server.app.sessionOwners.forget(id)
    expect(await sessionList(server, server.memberCookie)).toContain(id)
    expect(server.app.sessionOwners.owner(id)).toBeUndefined()
    const unavailable = vi.spyOn(server.fake, "listOwnedSessionIDs")
      .mockRejectedValueOnce(new Error("unavailable"))
    expect(await sessionList(server, server.adminCookie)).toContain(id)
    expect(server.app.sessionOwners.owner(id)).toBeUndefined()
    unavailable.mockRestore()
    expect(await sessionList(server, server.adminCookie)).toContain(id)
    expect(server.app.sessionOwners.owner(id)).toBe(server.adminID)
  })

  it("keeps sessions and schedules behind their owner", async () => {
    const server = await twoUserServer({ owned: true })
    const calls = server.host?.calls ?? []
    const sessionA = await create(server, server.adminCookie, "A chat")
    const sessionB = await create(server, server.memberCookie, "B chat")

    expect(await sessionList(server, server.adminCookie)).toEqual([sessionA])
    expect(await sessionList(server, server.memberCookie)).toEqual([sessionB])

    // These 404s come from the host stand-in's ownership filter, not from a
    // BFF check: they show the routes forward the caller's principal and turn
    // a host `not_found` into a plain 404. The principal assertions below are
    // the BFF-side proof; real Hans ownership is Hans' own contract.
    calls.length = 0
    const cross = [
      await server.app.request(`/api/sessions/${sessionA}/messages`, {
        headers: headers(server.memberCookie),
      }),
      await server.app.request(`/api/sessions/${sessionA}`, {
        method: "PATCH",
        headers: headers(server.memberCookie),
        body: JSON.stringify({ title: "stolen" }),
      }),
      await server.app.request(`/api/sessions/${sessionA}`, {
        method: "DELETE",
        headers: headers(server.memberCookie),
        body: "{}",
      }),
      await server.app.request(`/api/sessions/${sessionA}/schedules`, {
        headers: headers(server.memberCookie),
      }),
      await server.app.request(`/api/sessions/${sessionA}/schedules`, {
        method: "POST",
        headers: headers(server.memberCookie),
        body: JSON.stringify({ prompt: "stolen", ends: { after: "1 hour" } }),
      }),
    ]
    for (const response of cross) expect(response.status).toBe(404)
    // B's requests reached the host as B, never as A or anonymously.
    expect(calls.length).toBeGreaterThan(0)
    expect(new Set(calls.map((call) => call.principal))).toEqual(new Set([server.memberID]))

    // A's schedule is B's foreign id too, on every schedule route.
    const created = await server.app.request(`/api/sessions/${sessionA}/schedules`, {
      method: "POST",
      headers: headers(server.adminCookie),
      body: JSON.stringify({ prompt: "A only", ends: { after: "1 hour" } }),
    })
    expect(created.status).toBe(201)
    const schedule = (await json<{ id: string }>(created)).id
    // Same stand-in ownership on the schedule routes; B's principal is what
    // the BFF must carry there.
    calls.length = 0
    const scheduleCross = [
      await server.app.request(`/api/schedules/${schedule}/runs`, {
        headers: headers(server.memberCookie),
      }),
      await server.app.request(`/api/schedules/${schedule}/pause`, {
        method: "POST",
        headers: headers(server.memberCookie),
        body: "{}",
      }),
      await server.app.request(`/api/schedules/${schedule}`, {
        method: "DELETE",
        headers: headers(server.memberCookie),
        body: "{}",
      }),
    ]
    for (const response of scheduleCross) expect(response.status).toBe(404)
    expect(new Set(calls.map((call) => call.principal))).toEqual(new Set([server.memberID]))

    // Nothing was deleted or renamed behind A's back.
    const [stillA] = await json<SessionInfo[]>(
      await server.app.request("/api/sessions", { headers: { cookie: server.adminCookie } }),
    )
    expect(stillA).toMatchObject({ id: sessionA, title: "A chat" })
    calls.length = 0
    expect(
      (await server.app.request(`/api/schedules/${schedule}/pause`, {
        method: "POST",
        headers: headers(server.adminCookie),
        body: "{}",
      })).status,
    ).toBe(200)
    expect(new Set(calls.map((call) => call.principal))).toEqual(new Set([server.adminID]))
  })

  it("keeps chat files behind the session owner when the registry forgot it", async () => {
    const server = await twoUserServer({ owned: true })
    const session = await create(server, server.adminCookie, "A chat")
    const path = `/api/sessions/${session}/files`
    const uploaded = await server.app.request(`${path}?name=notes.txt`, {
      method: "POST",
      headers: { cookie: server.adminCookie, "content-type": "application/octet-stream" },
      body: "private notes",
    })
    expect(uploaded.status).toBe(201)

    // The registry is a cache: after forget(), canAccessSession must fall back
    // to the caller's own host-scoped session list instead of trusting the id.
    server.app.sessionOwners.forget(session)
    const member = headers(server.memberCookie)
    const denied = [
      await server.app.request(path, { headers: member }),
      await server.app.request(`${path}/notes.txt`, { headers: member }),
      await server.app.request(`${path}?name=stolen.txt`, {
        method: "POST",
        headers: { cookie: server.memberCookie, "content-type": "application/octet-stream" },
        body: "stolen",
      }),
      await server.app.request(`${path}/notes.txt`, {
        method: "DELETE",
        headers: member,
        body: "{}",
      }),
    ]
    for (const response of denied) {
      expect(response.status).toBe(404)
      expect(await json(response)).toMatchObject({ error: { code: "session_unknown" } })
    }
    // The owner resolves through the same fallback and keeps the file.
    const own = await server.app.request(`${path}/notes.txt`, {
      headers: { cookie: server.adminCookie },
    })
    expect(own.status).toBe(200)
    expect(await own.text()).toBe("private notes")
  })
})
