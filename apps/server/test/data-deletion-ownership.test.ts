import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BackendError, runWithHansUser } from "@openchat/opencode"
import type { DeleteAllDataResponse } from "@openchat/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ArtifactStore } from "../src/artifacts-store"
import { createMemoryStore } from "../src/memory-store"
import { ChatFilesStore } from "../src/chat-files-store"
import { basicHeader, json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"
import type { TestServer } from "./helpers"

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })
async function setup(env: Record<string, string> = {}) {
  const workspace = await mkdtemp(join(tmpdir(), "openchat-delete-owner-"))
  roots.push(workspace)
  const warn = vi.fn()
  const artifactsDir = join(workspace, "artifacts")
  const memoryDir = join(workspace, "memory")
  const server = makeServer({ env: { WORKSPACE_DIR: workspace, ACCOUNT_STORE_DIR: join(workspace, "accounts"), ARTIFACTS_DIR: artifactsDir, MEMORY_DATA_DIR: memoryDir, ...env }, warn })
  const cookie = env.AUTH_MODE === "basic" ? "" : await login(server)
  return { server, workspace, artifactsDir, memoryDir, principal: server.principal, cookie, warn }
}
function deletion(server: TestServer, cookie: string, body: unknown) {
  const headers = { "content-type": "application/json", ...(cookie ? { cookie } : { authorization: basicHeader() }) }
  return server.app.request("/api/data/delete", { method: "POST", headers, body: JSON.stringify(body) })
}

describe("delete-all session ownership", () => {
  it.each([false, true])("cascades only confirmed owned member sessions (SSO=%s)", async (sso) => {
    const ctx = await setup(sso ? { HANS_SSO_HEADER: "X-OpenChat-User" } : {})
    const member = ctx.server.accounts.createUser({ email: "member@example.com", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const cookie = await login(ctx.server, "secret-password", "member@example.com")
    const create = (user: string) => runWithHansUser(user, () => ctx.server.backend.createSession({ directory: ctx.workspace }))
    const foreign = await create(ctx.principal)
    const owned = await create(member.id)
    const denied = await create(member.id)
    const files = new ChatFilesStore({ workspaceDir: ctx.workspace, quotaPerChatBytes: 1024, quotaTotalBytes: 4096, maxFileBytes: 1024 })
    for (const id of [foreign.id, owned.id, denied.id]) {
      expect((await files.write(id, { name: "note.md", bytes: Buffer.from("note"), origin: "upload" })).ok).toBe(true)
    }
    const original = ctx.server.backend.deleteSession.bind(ctx.server.backend)
    const del = vi.spyOn(ctx.server.backend, "deleteSession").mockImplementation(async id => {
      if (id === denied.id || id === foreign.id) throw new BackendError("not_found", "Unknown session")
      return original(id)
    })
    const response = await deletion(ctx.server, cookie, { confirm: "DELETE" })
    expect(response.status).toBe(207)
    expect((await json<DeleteAllDataResponse>(response)).deleted).toMatchObject({ sessions: 1, chatFiles: 1 })
    expect(del).not.toHaveBeenCalledWith(foreign.id)
    expect(await files.list(foreign.id)).toHaveLength(1)
    expect(await files.list(denied.id)).toHaveLength(1)
    expect(await files.list(owned.id)).toEqual([])
  })

  it("refuses an unavailable super-admin ownership inventory without deleting anything", async () => {
    const ctx = await setup()
    await runWithHansUser(ctx.principal, async () => {
      await ctx.server.backend.createSession({ directory: ctx.workspace })
      await ctx.server.backend.createSession({ directory: ctx.workspace })
    })
    expect((await new ArtifactStore({ dir: ctx.artifactsDir }).create({ title: "Doc", html: "<!doctype html><p>note</p>" })).ok).toBe(true)
    const inventory = vi.spyOn(ctx.server.backend, "listOwnedSessionIDs").mockRejectedValueOnce(new Error("unavailable"))
    const del = vi.spyOn(ctx.server.backend, "deleteSession")
    expect((await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })).status).toBe(503)
    expect(del).not.toHaveBeenCalled()
    expect(inventory).toHaveBeenCalledWith({ requireComplete: true })
    expect(await ctx.server.backend.listSessions()).toHaveLength(2)
    expect(await new ArtifactStore({ dir: ctx.artifactsDir }).listAll()).toHaveLength(1)
    expect(ctx.warn).not.toHaveBeenCalled()
  })

  it("does not globally wipe files after a failed super-admin session deletion", async () => {
    const ctx = await setup()
    const owned = await runWithHansUser(ctx.principal, () => ctx.server.backend.createSession({ directory: ctx.workspace }))
    const files = new ChatFilesStore({ workspaceDir: ctx.workspace, quotaPerChatBytes: 1024, quotaTotalBytes: 4096, maxFileBytes: 1024 })
    for (const id of [owned.id, "local-session"]) {
      expect((await files.write(id, { name: "note.md", bytes: Buffer.from("note"), origin: "upload" })).ok).toBe(true)
    }
    expect((await new ArtifactStore({ dir: ctx.artifactsDir }).create({ title: "Doc", html: "<!doctype html><p>note</p>" })).ok).toBe(true)
    createMemoryStore({ dir: ctx.memoryDir }).write([{ kind: "profile", text: "Likes tea", topic: "taste" }], "owner")
    vi.spyOn(ctx.server.backend, "deleteSession").mockRejectedValueOnce(new BackendError("not_found", "Unknown session"))
    const response = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(response.status).toBe(207)
    expect((await json<DeleteAllDataResponse>(response)).failed).toEqual(expect.arrayContaining(["sessions", "chatFiles", "artifacts", "memory"]))
    expect(await files.list(owned.id)).toHaveLength(1)
    expect(await files.list("local-session")).toHaveLength(1)
    expect(await new ArtifactStore({ dir: ctx.artifactsDir }).listAll()).toHaveLength(1)
    expect(createMemoryStore({ dir: ctx.memoryDir }).facts()).not.toEqual([])
  })

  it("keeps Basic owner session deletion working", async () => {
    const ctx = await setup({ AUTH_MODE: "basic" })
    const owned = await runWithHansUser(ctx.server.config.OPENCHAT_USER, () => ctx.server.backend.createSession({ directory: ctx.workspace }))
    const files = new ChatFilesStore({ workspaceDir: ctx.workspace, quotaPerChatBytes: 1024, quotaTotalBytes: 4096, maxFileBytes: 1024 })
    expect((await files.write(owned.id, { name: "note.md", bytes: Buffer.from("note"), origin: "upload" })).ok).toBe(true)
    const response = await deletion(ctx.server, "", { confirm: "DELETE" })
    expect(response.status).toBe(200)
    expect((await json<DeleteAllDataResponse>(response)).deleted).toMatchObject({ sessions: 1, chatFiles: 1 })
    expect(await files.list(owned.id)).toEqual([])
  })
})
