import { afterEach, describe, expect, it } from "vitest"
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
  it("keeps sessions and schedules behind their owner", async () => {
    const server = await twoUserServer({ owned: true })
    const calls = server.host?.calls ?? []
    const sessionA = await create(server, server.adminCookie, "A chat")
    const sessionB = await create(server, server.memberCookie, "B chat")

    expect(await sessionList(server, server.adminCookie)).toEqual([sessionA])
    expect(await sessionList(server, server.memberCookie)).toEqual([sessionB])

    // Every cross-account attempt answers the same 404 as a missing id.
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
    expect(await sessionList(server, server.adminCookie)).toEqual([sessionA])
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

  it("keeps chat files behind the session owner", async () => {
    const server = await twoUserServer({ owned: true })
    const session = await create(server, server.adminCookie, "A chat")
    const path = `/api/sessions/${session}/files`
    const uploaded = await server.app.request(`${path}?name=notes.txt`, {
      method: "POST",
      headers: { cookie: server.adminCookie, "content-type": "application/octet-stream" },
      body: "private notes",
    })
    expect(uploaded.status).toBe(201)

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
    // The owner's file is untouched by every rejected attempt.
    const own = await server.app.request(`${path}/notes.txt`, {
      headers: { cookie: server.adminCookie },
    })
    expect(own.status).toBe(200)
    expect(await own.text()).toBe("private notes")
  })
})
