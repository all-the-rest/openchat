import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import type { SessionInfo, SessionAttention, SessionCapabilityView, TranscriptPage } from "@openchat/contracts"
import { json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

it("combines native capabilities, cursor pages, attention and owned forks without a list refresh", async () => {
  const root = await mkdtemp(join(tmpdir(), "openchat-backend-train-"))
  const server = makeServer({ env: { WORKSPACE_DIR: root, ACCOUNT_STORE_DIR: join(root, "accounts") }, delayMs: 0 })
  try {
    const owner = await login(server)
    server.accounts.createUser({ email: "other@example.test", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const other = await login(server, "secret-password", "other@example.test")
    const req = async (cookie: string, method: string, path: string, body?: unknown) => server.app.request(path, {
      method, headers: { cookie, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const attention = (id: string) => req(owner, "GET", `/api/sessions/${id}/attention`).then(json<SessionAttention>)
    const caps = (id: string) => req(owner, "GET", `/api/sessions/${id}/capabilities`).then(json<SessionCapabilityView>)
    const skill = "skill:fixture-release"
    const parent = await json<SessionInfo>(await req(owner, "POST", "/api/sessions", {
      capabilities: { version: 1, activate: [skill], suppress: [] },
    }))
    expect(parent.capabilities).toEqual({ version: 1, revision: 1 })
    const initial = await attention(parent.id)
    expect(initial.unread).toBe(false)
    expect((await req(owner, "POST", `/api/sessions/${parent.id}/prompt`, { text: "Parent reply" })).status).toBe(200)
    await expect.poll(async () => (await attention(parent.id)).assistantRevision).toBeGreaterThan(0)
    const page = await json<TranscriptPage>(await req(owner, "GET", `/api/sessions/${parent.id}/messages/page`))
    expect(page.messages.map((message) => message.role)).toEqual(["user", "assistant"])
    const boundary = page.messages[0]!.id
    expect((await req(other, "POST", `/api/sessions/${parent.id}/fork`, { messageID: boundary })).status).toBe(404)
    const parentState = await attention(parent.id)
    const fork = await json<SessionInfo>(await req(owner, "POST", `/api/sessions/${parent.id}/fork`, { messageID: boundary }))
    expect(fork.id).not.toBe(parent.id)
    expect((await caps(fork.id)).catalog.find((row) => row.metadata.id === skill)?.active).toBe(true)
    expect((await attention(fork.id)).unread).toBe(false)
    expect((await req(other, "GET", `/api/sessions/${fork.id}/attention`)).status).toBe(404)
    expect((await req(other, "GET", `/api/sessions/${fork.id}/capabilities`)).status).toBe(404)
    expect((await req(owner, "POST", `/api/sessions/${fork.id}/prompt`, { text: "Fork reply" })).status).toBe(200)
    await expect.poll(async () => (await attention(fork.id)).assistantRevision).toBeGreaterThan(0)
    expect(await attention(parent.id)).toEqual(parentState)
  } finally { await rm(root, { recursive: true, force: true }) }
})
