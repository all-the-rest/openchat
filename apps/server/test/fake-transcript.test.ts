import { describe, expect, it } from "vitest"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

async function post(
  server: TestServer,
  cookie: string,
  body: unknown,
): Promise<Response> {
  return server.app.request("/api/__fake/transcript", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("fake long-transcript fixture control (#92)", () => {
  it("requires auth and validates session id and count bounds", async () => {
    const server = makeServer()
    const session = await server.backend.createSession({ title: "Long", directory: "/workspace" })
    const cookie = await login(server)

    expect((await post(server, "", { sessionID: session.id, count: 10 })).status).toBe(401)
    for (const body of [
      { sessionID: session.id, count: 0 },
      { sessionID: session.id, count: 501 },
      { sessionID: session.id, count: 1.5 },
      { sessionID: session.id, count: "10" },
      { count: 10 },
      { sessionID: "x".repeat(257), count: 10 },
    ]) {
      expect((await post(server, cookie, body)).status).toBe(400)
    }
    expect((await post(server, cookie, { sessionID: "ses_missing", count: 10 })).status).toBe(404)
  })

  it("seeds the bounded rich fixture into an existing session", async () => {
    const server = makeServer()
    const session = await server.backend.createSession({ title: "Long", directory: "/workspace" })
    const cookie = await login(server)

    const response = await post(server, cookie, { sessionID: session.id, count: 500 })
    expect(response.status).toBe(200)
    expect(await json<{ ok: boolean; count: number }>(response)).toEqual({ ok: true, count: 500 })

    const messages = await server.backend.listMessages(session.id)
    expect(messages).toHaveLength(500)
    expect(messages[0]).toMatchObject({ role: "user", status: "complete" })
    expect(messages[1]).toMatchObject({ role: "assistant", status: "complete" })
    expect(messages[1]?.parts[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("| Turn | 1 |"),
    })
    // Turn 10 carries the occasional Mermaid block; deterministic ids survive.
    expect(messages[19]?.parts[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("```mermaid"),
    })
    expect(new Set(messages.map((message) => message.id)).size).toBe(500)
  })
})
