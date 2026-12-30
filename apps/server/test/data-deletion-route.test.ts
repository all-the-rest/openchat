import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runWithHansUser } from "@openchat/opencode"
import type { DeleteAllDataResponse } from "@openchat/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ArtifactStore } from "../src/artifacts-store"
import { ChatFilesStore } from "../src/chat-files-store"
import { COMPANION_DIR_NAME, createCompanionStore } from "../src/companion-store"
import { createMemoryStore } from "../src/memory-store"
import { createPetsStore, PETS_DIR_NAME } from "../src/pets-store"
import type { PetsStore } from "../src/pets-store"
import { createPushStore, PUSH_DIR_NAME } from "../src/push-store"
import type { TestServer } from "./helpers"
import { basicHeader, json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"
import type { TestServerOptions } from "./helpers"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

interface Ctx {
  principal: string
  server: TestServer
  cookie: string
  workspace: string
  artifactsDir: string
  memoryDir: string
  pushStore: ReturnType<typeof createPushStore>
  companionStore: ReturnType<typeof createCompanionStore>
  petsStore: PetsStore
  warn: ReturnType<typeof vi.fn>
}

async function setup(
  options: Partial<TestServerOptions> = {},
  basic = false,
): Promise<Ctx> {
  const workspace = await tempDir("openchat-delete-workspace-")
  const memoryDir = await tempDir("openchat-delete-memory-")
  const artifactsDir = await tempDir("openchat-delete-artifacts-")
  const pushStore = createPushStore({ dir: join(workspace, "chats", PUSH_DIR_NAME) })
  const companionStore = createCompanionStore({
    dir: join(workspace, "chats", COMPANION_DIR_NAME),
  })
  const petsStore = createPetsStore({ dir: join(workspace, "chats", PETS_DIR_NAME) })
  // The fallback ledger's bookkeeping dir shares `chats/` but is not chat data.
  await mkdir(join(workspace, "chats", ".usage"), { recursive: true })
  const warn = vi.fn()
  const server = makeServer({
    ...options,
    env: {
      WORKSPACE_DIR: workspace,
      MEMORY_DATA_DIR: memoryDir,
      ARTIFACTS_DIR: artifactsDir,
      ...options.env,
    },
    pushStore,
    companionStore,
    petsStore: options.petsStore ?? petsStore,
    warn,
  })
  return {
    server,
    cookie: basic ? "" : await login(server),
    principal: server.principal,
    workspace,
    artifactsDir,
    memoryDir,
    pushStore,
    companionStore,
    petsStore,
    warn,
  }
}

function deletion(server: TestServer, cookie: string, body: unknown, authorized = true) {
  return server.app.request("/api/data/delete", {
    method: "POST",
    headers: {
      ...(authorized ? { cookie } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  })
}

function deleteAs(server: TestServer, headers: Record<string, string>, body: unknown) {
  return server.app.request("/api/data/delete", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const subscription = (endpoint: string) => ({
  endpoint,
  keys: { p256dh: "p256dh-key", auth: "auth-key" },
})

async function seedData(ctx: Ctx, sessions = 2): Promise<void> {
  for (let index = 0; index < sessions; index += 1) {
    const session = await runWithHansUser(ctx.principal, () => ctx.server.backend.createSession({
      title: `Chat ${index}`,
      directory: ctx.workspace,
    }))
    if (index === 0) {
      await ctx.server.backend.createSchedule({
        sessionID: session.id,
        prompt: "check mail",
        every: "1 hour",
      })
    }
  }
  ctx.companionStore.create(ctx.principal, {
    agentID: "general",
    sessionID: "companion-session",
    displayName: "Kai",
  })
  ctx.petsStore.create(ctx.principal, {
    name: "Mochi",
    atlas: { width: 1536, height: 2288, version: 2 },
  }, Buffer.from("sheet-bytes"))
  ctx.pushStore.upsert(ctx.principal, subscription("https://push.example/owner"))
  ctx.pushStore.setPreferences(ctx.principal, {
    enabled: true, turns: true, automations: false, permissions: true,
  })
  createMemoryStore({ dir: ctx.memoryDir }).write(
    [{ kind: "profile", text: "Likes tea", topic: "taste" }],
    "owner",
  )
  const created = await new ArtifactStore({ dir: ctx.artifactsDir }).create({
    title: "Doc",
    html: "<!doctype html><p>note</p>",
  })
  expect(created.ok).toBe(true)
  const files = new ChatFilesStore({
    workspaceDir: ctx.workspace,
    quotaPerChatBytes: 1024 * 1024,
    quotaTotalBytes: 4 * 1024 * 1024,
    maxFileBytes: 512 * 1024,
  })
  for (const sessionID of ["local-session", "local-session-2"]) {
    const written = await files.write(sessionID, {
      name: "note.md", bytes: Buffer.from("note"), origin: "upload",
    })
    expect(written.ok).toBe(true)
  }
}

describe("POST /api/data/delete", () => {
  it("refuses without authentication and without an exact confirmation", async () => {
    const ctx = await setup()
    await seedData(ctx)
    expect((await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" }, false)).status).toBe(401)
    for (const body of [{}, { confirm: "delete" }, { confirm: "DELETE", extra: true }, []]) {
      expect((await deletion(ctx.server, ctx.cookie, body)).status).toBe(400)
    }
    // Nothing was touched by any refusal.
    expect(await ctx.server.backend.listSessions()).toHaveLength(2)
    expect(ctx.companionStore.list(ctx.principal)).toHaveLength(1)
    expect(await readdir(join(ctx.workspace, "chats"))).not.toEqual([])
    expect(ctx.warn).not.toHaveBeenCalled()
  })

  it("cascades sessions, schedules and every store on the happy path", async () => {
    const ctx = await setup()
    await seedData(ctx)

    const response = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(response.status).toBe(200)
    const body = await json<DeleteAllDataResponse>(response)
    expect(body).toEqual({
      ok: true,
      partial: false,
      deleted: {
        sessions: 2, schedules: 1, companions: 1, pets: 1, chatFiles: 2,
        artifacts: 1, memory: true, push: 1,
      },
      failed: [],
      skipped: [],
    })
    expect(await ctx.server.backend.listSessions()).toEqual([])
    expect(ctx.companionStore.list(ctx.principal)).toEqual([])
    expect(ctx.pushStore.list(ctx.principal)).toEqual([])
    expect(ctx.pushStore.getPreferences(ctx.principal).enabled).toBe(false)
    expect(createMemoryStore({ dir: ctx.memoryDir }).facts()).toEqual([])
    expect(await new ArtifactStore({ dir: ctx.artifactsDir }).listAll()).toEqual([])
    expect(await readdir(join(ctx.workspace, "chats"))).toEqual([
      COMPANION_DIR_NAME, PETS_DIR_NAME, PUSH_DIR_NAME, ".shares", ".usage",
    ])
    expect(ctx.warn).toHaveBeenCalledTimes(1)
    expect(ctx.warn).toHaveBeenCalledWith("delete-all-data completed")
    // The instance is still usable after the cascade.
    expect((await ctx.server.app.request("/api/auth/me", { headers: { cookie: ctx.cookie } })).status).toBe(200)
  })

  it("reports partial failures by area and keeps other areas deleted", async () => {
    const chatFiles = {
      deleteAll: vi.fn().mockResolvedValue({ ok: false, removed: 1, reason: "io" }),
    } as unknown as ChatFilesStore
    const memory = { wipe: vi.fn().mockImplementation(() => { throw new Error("disk") }) } as unknown as ReturnType<typeof createMemoryStore>
    const ctx = await setup({ chatFilesStore: chatFiles, memoryStore: memory })
    await seedData(ctx)

    const response = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(response.status).toBe(207)
    const body = await json<DeleteAllDataResponse>(response)
    expect(body.ok).toBe(false)
    expect(body.partial).toBe(true)
    expect(body.failed).toEqual(["chatFiles", "memory"])
    expect(body.deleted).toMatchObject({
      sessions: 2, schedules: 1, chatFiles: 1, memory: false, artifacts: 1,
    })
    expect(await ctx.server.backend.listSessions()).toEqual([])
    expect((await ctx.server.app.request("/api/auth/me", { headers: { cookie: ctx.cookie } })).status).toBe(200)
  })

  it("reports a failed pets clear in the 207 area list", async () => {
    const pets = { clearUser: vi.fn().mockImplementation(() => { throw new Error("disk") }) } as unknown as PetsStore
    const ctx = await setup({ petsStore: pets })
    await seedData(ctx)

    const response = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(response.status).toBe(207)
    const body = await json<DeleteAllDataResponse>(response)
    expect(body.ok).toBe(false)
    expect(body.failed).toEqual(["pets"])
    expect(body.deleted).toMatchObject({ sessions: 2, companions: 1, pets: 0 })
  })

  it("leaves deployment-wide artifacts and memory to the administrator", async () => {
    const ctx = await setup()
    await seedData(ctx)
    ctx.server.accounts.createUser({
      email: "member@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "user",
    })
    const memberCookie = await login(ctx.server, "secret-password", "member@example.com")

    const response = await deletion(ctx.server, memberCookie, { confirm: "DELETE" })
    expect(response.status).toBe(200)
    const body = await json<DeleteAllDataResponse>(response)
    expect(body).toMatchObject({
      ok: false,
      partial: false,
      failed: [],
      skipped: ["artifacts", "memory"],
      deleted: { artifacts: 0, memory: false },
    })
    // The shared stores still hold the data; the member's own rows went.
    expect(createMemoryStore({ dir: ctx.memoryDir }).facts()).not.toEqual([])
    expect(await new ArtifactStore({ dir: ctx.artifactsDir }).listAll()).not.toEqual([])
    expect(ctx.pushStore.list(ctx.principal)).toHaveLength(1)
  })

  it("never deletes another user's pets, companion records, subscriptions or preferences", async () => {
    const ctx = await setup()
    const otherPush = subscription("https://push.example/other")
    ctx.pushStore.upsert("other", otherPush)
    ctx.pushStore.setPreferences("other", {
      enabled: true, turns: false, automations: false, permissions: false,
    })
    const otherCompanion = ctx.companionStore.create("other", {
      agentID: "general", sessionID: "other-session", displayName: "Other",
    })
    const otherPet = ctx.petsStore.create("other", {
      name: "Other pet",
      atlas: { width: 1536, height: 1872, version: 1 },
    }, Buffer.from("other-sheet"))

    const response = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(response.status).toBe(200)
    expect(ctx.petsStore.list("other")).toEqual([otherPet])
    expect(ctx.companionStore.list("other")).toEqual([otherCompanion])
    expect(ctx.pushStore.list("other")).toEqual([
      expect.objectContaining({ endpoint: otherPush.endpoint, userId: "other" }),
    ])
    expect(ctx.pushStore.getPreferences("other")).toEqual({
      enabled: true, turns: false, automations: false, permissions: false,
    })
  })

  it("clears the merged legacy principal for the merge target without double counting", async () => {
    const ctx = await setup({ principalMerge: true })
    const legacy = ctx.server.config.OPENCHAT_USER
    expect(legacy).not.toBe(ctx.principal)
    ctx.companionStore.create(legacy, {
      agentID: "general", sessionID: "legacy-session", displayName: "Old",
    })
    ctx.petsStore.create(legacy, {
      name: "Old pet",
      atlas: { width: 1536, height: 1872, version: 1 },
    }, Buffer.from("legacy-sheet"))
    ctx.pushStore.upsert(legacy, subscription("https://push.example/legacy"))
    // The one-time boot merge copies them under the admin id.
    ctx.companionStore.merge(legacy, ctx.principal)
    ctx.petsStore.merge(legacy, ctx.principal)
    ctx.pushStore.merge(legacy, ctx.principal)

    const response = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(response.status).toBe(200)
    const body = await json<DeleteAllDataResponse>(response)
    // One logical row exists under both keys: it is counted once.
    expect(body.deleted).toMatchObject({ companions: 1, pets: 1, push: 1 })
    expect(ctx.companionStore.list(legacy)).toEqual([])
    expect(ctx.petsStore.list(legacy)).toEqual([])
    expect(ctx.pushStore.list(legacy)).toEqual([])
  })

  it("leaves the legacy principal for another account's delete-all", async () => {
    const ctx = await setup({ principalMerge: true })
    const legacy = ctx.server.config.OPENCHAT_USER
    ctx.server.accounts.createUser({
      email: "second@localhost",
      passwordHash: TEST_PASSWORD_HASH,
    })
    const second = await login(ctx.server, "secret-password", "second@localhost")
    ctx.pushStore.upsert(legacy, subscription("https://push.example/legacy"))

    const response = await deletion(ctx.server, second, { confirm: "DELETE" })
    expect(response.status).toBe(200)
    // Only the merge target may destroy the rollback copy.
    expect(ctx.pushStore.list(legacy)).toHaveLength(1)
  })

  it("clears both keys of the same human in Basic mode", async () => {
    const ctx = await setup({ env: { AUTH_MODE: "basic" }, principalMerge: true }, true)
    const legacy = ctx.server.config.OPENCHAT_USER
    expect(legacy).not.toBe(ctx.principal)
    ctx.pushStore.upsert(legacy, subscription("https://push.example/legacy"))
    ctx.pushStore.merge(legacy, ctx.principal)

    const response = await deleteAs(ctx.server, { authorization: basicHeader() }, {
      confirm: "DELETE",
    })
    expect(response.status).toBe(200)
    const body = await json<DeleteAllDataResponse>(response)
    expect(body.deleted).toMatchObject({ push: 1 })
    expect(ctx.pushStore.list(legacy)).toEqual([])
    expect(ctx.pushStore.list(ctx.principal)).toEqual([])
  })

  it("rate limits repeated accepted attempts per address", async () => {
    const ctx = await setup()
    expect((await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })).status).toBe(200)
    expect((await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })).status).toBe(200)
    const third = await deletion(ctx.server, ctx.cookie, { confirm: "DELETE" })
    expect(third.status).toBe(429)
    expect(third.headers.get("retry-after")).not.toBeNull()
    // A refused attempt does not audit again.
    expect(ctx.warn).toHaveBeenCalledTimes(2)
  })
})
