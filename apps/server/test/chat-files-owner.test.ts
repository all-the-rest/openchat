import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSession, json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

const dirs: string[] = []

async function serverWithTwoUsers() {
  const dir = await mkdtemp(join(tmpdir(), "openchat-files-owner-"))
  dirs.push(dir)
  const server = makeServer({ env: { WORKSPACE_DIR: dir } })
  const ownerCookie = await login(server)
  const ownerSession = await createSession(server, ownerCookie, "Owner chat")

  server.accounts.createUser({
    email: "other@example.com",
    passwordHash: TEST_PASSWORD_HASH,
    role: "user",
  })
  const otherCookie = await login(server, "secret-password", "other@example.com")
  return { server, ownerCookie, ownerSession, otherCookie }
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/**
 * Slice D of #94: the chat-file routes bypass the host, so the BFF itself
 * proves session ownership. Another account gets the same 404 as a missing
 * file - never a confirmation that the session exists.
 */
describe("chat files: session ownership", () => {
  it("lets the owner upload, read and delete and hides the chat from another account", async () => {
    const { server, ownerCookie, ownerSession, otherCookie } = await serverWithTwoUsers()
    const path = `/api/sessions/${ownerSession.id}/files`
    const headers = { cookie: ownerCookie, "content-type": "application/octet-stream" }

    const uploaded = await server.app.request(`${path}?name=notes.txt`, {
      method: "POST", headers, body: "private notes",
    })
    expect(uploaded.status).toBe(201)

    const other = { cookie: otherCookie, "content-type": "application/octet-stream" }
    const list = await server.app.request(path, { headers: { cookie: otherCookie } })
    expect(list.status).toBe(404)
    expect(await json(list)).toMatchObject({ error: { code: "session_unknown" } })

    const read = await server.app.request(`${path}/notes.txt`, { headers: { cookie: otherCookie } })
    expect(read.status).toBe(404)

    const upload = await server.app.request(`${path}?name=stolen.txt`, {
      method: "POST", headers: other, body: "stolen",
    })
    expect(upload.status).toBe(404)

    const remove = await server.app.request(`${path}/notes.txt`, {
      method: "DELETE", headers: { cookie: otherCookie, "content-type": "application/json" }, body: "{}",
    })
    expect(remove.status).toBe(404)

    // The owner's file is untouched by every rejected attempt.
    const ownRead = await server.app.request(`${path}/notes.txt`, { headers: { cookie: ownerCookie } })
    expect(ownRead.status).toBe(200)
    expect(await ownRead.text()).toBe("private notes")
  })

  it("keeps each account's own chat working", async () => {
    const { server, otherCookie } = await serverWithTwoUsers()
    const otherSession = await createSession(server, otherCookie, "Other chat")
    const path = `/api/sessions/${otherSession.id}/files`

    const uploaded = await server.app.request(`${path}?name=mine.txt`, {
      method: "POST",
      headers: { cookie: otherCookie, "content-type": "application/octet-stream" },
      body: "mine",
    })
    expect(uploaded.status).toBe(201)
    const list = await server.app.request(path, { headers: { cookie: otherCookie } })
    expect(list.status).toBe(200)
  })
})
