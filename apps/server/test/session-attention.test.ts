import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EVENT, type SessionAttention } from "@openchat/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { Hono } from "hono"
import type { AppEnv } from "../src/app"
import type { ChatBackend } from "@openchat/opencode"
import { registerSessionAttentionRoutes } from "../src/session-attention-routes"
import { SessionAttentionStore, completedAssistantID } from "../src/session-attention-store"
import { createSession, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

const dirs: string[] = []
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }) })
async function directory() { const dir = await mkdtemp(join(tmpdir(), "openchat-attention-")); dirs.push(dir); return dir }

function change(state: SessionAttention, action: "read" | "unread") {
  return { action, generation: state.generation, revision: state.revision }
}

describe("session attention", () => {
  it("persists manual state and rejects stale acknowledgements after a newer reply", async () => {
    const dir = await directory()
    let store = new SessionAttentionStore(dir)
    const first = store.get("alice", "session")
    expect(first.unread).toBe(false)
    const manual = store.update("alice", "session", change(first, "unread")).state
    expect(manual).toMatchObject({ manualUnread: true, unread: true, assistantRevision: 0 })
    store = new SessionAttentionStore(dir)
    expect(store.get("alice", "session")).toEqual(manual)
    const reply = store.complete("alice", "session", "12")!
    expect(reply.unread).toBe(true)
    expect(store.update("alice", "session", change(manual, "read"))).toMatchObject({ conflict: true, state: reply })
    const read = store.update("alice", "session", change(reply, "read")).state
    expect(read).toMatchObject({ unread: false, manualUnread: false })
    expect(store.complete("alice", "session", "12")).toBeUndefined()
    expect(store.complete("alice", "session", "11")).toBeUndefined()
    expect(store.get("alice", "session")).toEqual(read)
    expect(store.update("alice", "session", change(read, "read"))).toMatchObject({ changed: false, conflict: false })
    expect(store.get("bob", "session").unread).toBe(false)
    store.remove("alice", "session")
    expect(store.get("alice", "session")).toEqual(first)
    expect(store.update("alice", "session", change(read, "unread")).conflict).toBe(true)
    store.update("bob", "session", change(first, "unread"))
    store.update("alice", "other", change(first, "unread"))
    store.clearPrincipal("alice")
    expect(store.get("alice", "other")).toEqual(first)
    expect(store.get("bob", "session").manualUnread).toBe(true)
  })

  it("accepts visible completed assistant events, not errors, user, tools or run metadata", () => {
    const frame = { id: "event", created: 1, type: EVENT.messageCompleted, data: {
      sessionID: "s", messageID: "msg_2", message: { id: "msg_2", sessionID: "s", role: "assistant", status: "complete", parts: [{ type: "text", id: "p", text: "done" }] },
    } }
    expect(completedAssistantID(frame)).toBe("msg_2")
    for (const override of [{ role: "user" }, { status: "error" }, { status: "stopped" }, { parts: [{ type: "tool" }] }]) {
      expect(completedAssistantID({ ...frame, data: { ...frame.data, message: { ...frame.data.message, ...override } } })).toBeUndefined()
    }
    expect(completedAssistantID({ ...frame, type: EVENT.executionSucceeded })).toBeUndefined()
    expect(completedAssistantID({ ...frame, data: { sessionID: "s", messageID: "123", visibleAssistant: true } })).toBe("123")
  })

  it("does not grant legacy service-owner sessions to an ineligible account", async () => {
    const store = new SessionAttentionStore(await directory())
    const app = new Hono<AppEnv>()
    app.use("*", async (c, next) => { c.set("user", "foreign"); await next() })
    registerSessionAttentionRoutes(app, { listOwnedSessionIDs: async () => ["shared"] } as ChatBackend,
      store, { subscribe: async function* () {} }, () => false)
    expect(await (await app.request("/api/session-attention")).json()).toEqual({ sessions: [] })
    expect((await app.request("/api/sessions/shared/attention")).status).toBe(404)
    expect((await app.request("/api/sessions/shared/attention", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(change(store.get("foreign", "shared"), "unread")) })).status).toBe(404)
  })

  it("authenticates real API routes; supports manual unread, two clients, actual completion and deletion", async () => {
    const root = await directory()
    const server = makeServer({ env: { WORKSPACE_DIR: root, ACCOUNT_STORE_DIR: join(root, "accounts") }, delayMs: 0 })
    const owner = await login(server)
    const second = await login(server)
    const session = await createSession(server, owner, "My chat")
    const path = `/api/sessions/${session.id}/attention`
    const get = async (cookie: string = owner) => await (await server.app.request(path, { headers: { cookie } })).json() as SessionAttention
    const patch = (cookie: string, state: SessionAttention, action: "read" | "unread") => server.app.request(path, { method: "PATCH", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(change(state, action)) })
    const initial = await get()
    expect(initial.unread).toBe(false)
    expect((await patch(owner, initial, "unread")).status).toBe(200)
    const manual = await get(second)
    expect(manual.manualUnread).toBe(true)
    server.accounts.createUser({ email: "other@example.com", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const other = await login(server, "secret-password", "other@example.com")
    const otherPrincipal = server.accounts.users().find((user) => user.email === "other@example.com")!.id
    expect((await server.app.request(path, { headers: { cookie: other } })).status).toBe(404)
    expect((await patch(other, manual, "read")).status).toBe(404)
    expect((await (await server.app.request("/api/session-attention", { headers: { cookie: other } })).json()).sessions).toEqual([])
    for (const body of [{ title: "Renamed" }, { pinned: true }, { archived: true }, { archived: false }]) {
      expect((await server.app.request(`/api/sessions/${session.id}`, { method: "PATCH", headers: { cookie: owner, "content-type": "application/json" }, body: JSON.stringify(body) })).status).toBe(200)
      expect(await get()).toEqual(manual)
      const attention = await server.app.request("/api/session-attention", { headers: { cookie: second } })
      expect(attention.status).toBe(200)
      expect((await attention.json()).sessions).toContainEqual({ sessionID: session.id, ...manual })
    }
    expect((await server.app.request(`/api/sessions/${session.id}/prompt`, { method: "POST", headers: { cookie: owner, "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) })).status).toBe(200)
    await expect.poll(async () => (await get()).assistantRevision).toBeGreaterThan(0)
    expect((await patch(second, manual, "read")).status).toBe(409)
    const completed = await get()
    expect(new SessionAttentionStore(join(root, "accounts", "attention")).get(otherPrincipal, session.id).unread).toBe(false)
    expect(completed.unread).toBe(true)
    expect((await patch(second, completed, "read")).status).toBe(200)
    expect((await get()).unread).toBe(false)
    expect((await server.app.request(`/api/sessions/${session.id}`, { method: "DELETE", headers: { cookie: owner, "content-type": "application/json" }, body: "{}" })).status).toBe(200)
    expect((await server.app.request(path, { headers: { cookie: owner } })).status).toBe(404)
  })
})
