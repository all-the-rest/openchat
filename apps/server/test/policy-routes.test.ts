import { describe, expect, it } from "vitest"
import type {
  AgentInstructions,
  CustomRule,
  SessionInfo,
} from "@openchat/contracts"
import { FixedWindowThrottle } from "../src/throttle"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

async function postJson(
  server: TestServer,
  cookie: string,
  path: string,
  body: unknown,
): Promise<Response> {
  return server.app.request(path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function patchJson(
  server: TestServer,
  cookie: string,
  path: string,
  body: unknown,
): Promise<Response> {
  return server.app.request(path, {
    method: "PATCH",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function createChat(server: TestServer, cookie: string): Promise<SessionInfo> {
  const response = await postJson(server, cookie, "/api/sessions", { title: "Chat" })
  expect(response.status).toBe(200)
  return json<SessionInfo>(response)
}

describe("policy and pause throttle (#73)", () => {
  it("counts policy mutations and pause/resume against the shared budget", async () => {
    const server = makeServer({
      appsActionThrottle: new FixedWindowThrottle({ limit: 2, windowMs: 60_000 }),
    })
    const cookie = await login(server)
    const session = await createChat(server, cookie)

    const put = () =>
      server.app.request("/api/agents/build/instructions", {
        method: "PUT",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ instructions: "x" }),
      })
    expect((await put()).status).toBe(200)
    expect((await put()).status).toBe(200)
    const limitedPut = await put()
    expect(limitedPut.status).toBe(429)
    expect(await json(limitedPut)).toMatchObject({
      error: { code: "too_many_requests" },
    })

    // The budget is shared: pause is refused until the window resets too.
    const pause = await server.app.request(`/api/sessions/${session.id}/pause`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(pause.status).toBe(429)
  })
})

describe("pause, instructions, rules and handoffs routes (#73)", () => {
  it("pauses and resumes a session and refuses prompts while paused", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await createChat(server, cookie)

    const paused = await server.app.request(`/api/sessions/${session.id}/pause`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(paused.status).toBe(200)
    expect(await json<SessionInfo>(paused)).toMatchObject({ id: session.id, paused: true })

    const prompt = await postJson(server, cookie, `/api/sessions/${session.id}/prompt`, {
      text: "hi",
    })
    expect(prompt.status).toBe(409)
    expect(await json(prompt)).toMatchObject({
      error: { code: "conflict", message: "session is paused" },
    })

    const resumed = await server.app.request(`/api/sessions/${session.id}/resume`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(resumed.status).toBe(200)
    expect(await json<SessionInfo>(resumed)).toMatchObject({ paused: false })

    const missing = await server.app.request("/api/sessions/ses_missing/pause", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(missing.status).toBe(404)
  })

  it("reads and writes per-agent instructions with the schema cap", async () => {
    const server = makeServer()
    const cookie = await login(server)

    const read = await server.app.request("/api/agents/build/instructions", {
      headers: { cookie },
    })
    expect(read.status).toBe(200)
    expect(await json<AgentInstructions>(read)).toEqual({ agent: "build", instructions: "" })

    const put = await server.app.request("/api/agents/build/instructions", {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ instructions: "Be terse" }),
    })
    expect(put.status).toBe(200)
    expect(await json<AgentInstructions>(put)).toEqual({
      agent: "build",
      instructions: "Be terse",
    })

    const tooLong = await server.app.request("/api/agents/build/instructions", {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ instructions: "x".repeat(8_001) }),
    })
    expect(tooLong.status).toBe(400)

    const invalid = await server.app.request("/api/agents/build/instructions", {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ instructions: 42 }),
    })
    expect(invalid.status).toBe(400)
  })

  it("round-trips rules over HTTP including note clearing", async () => {
    const server = makeServer()
    const cookie = await login(server)

    const created = await postJson(server, cookie, "/api/rules", {
      actionPattern: { tool: "send_message" },
      mode: "ask",
      note: "Ask first",
    })
    expect(created.status).toBe(201)
    const rule = await json<CustomRule>(created)
    expect(rule).toMatchObject({ mode: "ask", note: "Ask first" })

    const listed = await json<CustomRule[]>(
      await server.app.request("/api/rules", { headers: { cookie } }),
    )
    expect(listed.map((entry) => entry.id)).toEqual([rule.id])

    const patched = await patchJson(server, cookie, `/api/rules/${rule.id}`, {
      mode: "handoff",
      note: null,
    })
    expect(patched.status).toBe(200)
    const updated = await json<CustomRule>(patched)
    expect(updated.mode).toBe("handoff")
    expect(updated.note).toBeUndefined()

    const emptyPatch = await patchJson(server, cookie, `/api/rules/${rule.id}`, {})
    expect(emptyPatch.status).toBe(400)

    const badCreate = await postJson(server, cookie, "/api/rules", {
      actionPattern: { server: "mail" },
      mode: "auto",
    })
    expect(badCreate.status).toBe(400)

    const deleted = await server.app.request(`/api/rules/${rule.id}`, {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(deleted.status).toBe(200)
    const gone = await patchJson(server, cookie, `/api/rules/${rule.id}`, { mode: "auto" })
    expect(gone.status).toBe(404)
  })

  it("lists and handles session handoffs", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await createChat(server, cookie)
    server.backend.seedHandoff(session.id, {
      id: "ho_1",
      sessionID: session.id,
      ruleID: "rule_1",
      tool: "send_message",
      status: "pending",
      detail: { resource: "inbox/1" },
      createdAt: 1_000,
      handledAt: null,
    })

    const listed = await server.app.request(`/api/sessions/${session.id}/handoffs`, {
      headers: { cookie },
    })
    expect(listed.status).toBe(200)
    const handoffs = await json<Array<{ id: string; status: string }>>(listed)
    expect(handoffs).toMatchObject([{ id: "ho_1", status: "pending" }])

    const badMark = await patchJson(
      server,
      cookie,
      `/api/sessions/${session.id}/handoffs/ho_1`,
      { status: "dismissed" },
    )
    expect(badMark.status).toBe(400)

    const marked = await patchJson(
      server,
      cookie,
      `/api/sessions/${session.id}/handoffs/ho_1`,
      { status: "handled" },
    )
    expect(marked.status).toBe(200)
    expect(await json(marked)).toEqual({ ok: true })

    const after = await json<Array<{ status: string; handledAt: number | null }>>(
      await server.app.request(`/api/sessions/${session.id}/handoffs`, {
        headers: { cookie },
      }),
    )
    expect(after[0]?.status).toBe("handled")
    expect(after[0]?.handledAt).not.toBeNull()

    const unknown = await server.app.request("/api/sessions/ses_missing/handoffs", {
      headers: { cookie },
    })
    expect(unknown.status).toBe(404)
  })
})
