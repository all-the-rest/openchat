import { mkdtempSync } from "node:fs"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ArtifactStore } from "../src/artifacts-store"
import { CHAT_BOOKKEEPING_DIRS, ChatFilesStore } from "../src/chat-files-store"
import { createCompanionStore } from "../src/companion-store"
import { createMemoryStore } from "../src/memory-store"
import { createPushStore } from "../src/push-store"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempDir(prefix = "openchat-delete-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function chatStore(workspaceDir: string): ChatFilesStore {
  return new ChatFilesStore({
    workspaceDir,
    quotaPerChatBytes: 1024 * 1024,
    quotaTotalBytes: 4 * 1024 * 1024,
    maxFileBytes: 512 * 1024,
  })
}

describe("memory wipe", () => {
  it("clears facts, audit and index, then accepts a fresh write", () => {
    const dir = createTempSync()
    const store = createMemoryStore({ dir, now: () => new Date("2026-12-17T10:00:00Z") })
    store.write([{ kind: "profile", text: "Likes tea", topic: "taste" }], "owner")
    expect(store.facts()).toHaveLength(1)
    expect(store.audit()).not.toHaveLength(0)
    expect(store.readIndex()).toContain("Likes tea")

    store.wipe()

    expect(store.facts()).toEqual([])
    expect(store.audit()).toEqual([])
    expect(store.readIndex()).toBe("")
    expect(store.stats().bytes).toBe(0)
    const written = store.write([{ kind: "snippet", text: "New note", topic: "fresh" }], "owner")
    expect(written).toHaveLength(1)
    expect(store.find({ queries: ["fresh"] })).toHaveLength(1)
  })
})

function createTempSync(): string {
  // Synchronous variant for the synchronous memory store; still a temp dir.
  const dir = mkdtempSync(join(tmpdir(), "openchat-memory-wipe-"))
  dirs.push(dir)
  return dir
}

describe("artifact delete-all", () => {
  it("removes whole artifact directories and leaves unrelated directories alone", async () => {
    const dir = await tempDir("openchat-artifact-delete-")
    const store = new ArtifactStore({ dir })
    const first = await store.create({ title: "Doc", html: "<!doctype html><p>one</p>" })
    const second = await store.createMedia({
      title: "Pic",
      data: Buffer.from("not-html-bytes").toString("base64"),
    })
    expect(first.ok && second.ok).toBe(true)
    await mkdir(join(dir, "notes"))
    await writeFile(join(dir, "notes", "keep.txt"), "keep")

    const result = await store.deleteAll()
    expect(result).toEqual({ ok: true, removed: 2 })
    expect(await readdir(dir)).toEqual(["notes"])
    expect(await store.listAll()).toEqual([])
    // Idempotent: a second pass finds nothing and leaves the unrelated dir.
    expect(await store.deleteAll()).toEqual({ ok: true, removed: 0 })
    expect(await readFile(join(dir, "notes", "keep.txt"), "utf8")).toBe("keep")
  })
})

describe("chat files delete-all", () => {
  it("removes every session directory with its index and keeps bookkeeping dirs", async () => {
    const workspace = await tempDir("openchat-chat-delete-")
    const store = chatStore(workspace)
    for (const session of ["s1", "s2"]) {
      const result = await store.write(session, {
        name: "notes.md",
        bytes: Buffer.from("# notes"),
        origin: "upload",
      })
      expect(result.ok).toBe(true)
    }
    // Bookkeeping dirs live under `chats/` but are not chat data.
    for (const name of CHAT_BOOKKEEPING_DIRS) {
      await mkdir(join(workspace, "chats", name), { recursive: true })
      await writeFile(join(workspace, "chats", name, "keep.json"), "{}")
    }

    const result = await store.deleteAll()
    expect(result).toEqual({ ok: true, removed: 2 })
    expect(await readdir(join(workspace, "chats"))).toEqual([...CHAT_BOOKKEEPING_DIRS])
    expect(await store.list("s1")).toEqual([])
    // Safe after the directories are gone and when the root never existed.
    expect(await chatStore(await tempDir()).deleteAll()).toEqual({ ok: true, removed: 0 })
  })
})

describe("per-user clears", () => {
  it("push clearUser drops only the owner's subscriptions and preferences", () => {
    const dir = createTempSync()
    const store = createPushStore({ dir })
    const subscription = (endpoint: string) => ({
      endpoint,
      keys: { p256dh: "p256dh-key", auth: "auth-key" },
    })
    store.upsert("owner", subscription("https://push.example/owner-1"))
    store.upsert("owner", subscription("https://push.example/owner-2"))
    store.upsert("other", subscription("https://push.example/other"))
    store.setPreferences("owner", { enabled: true, turns: false, automations: true, permissions: true })

    expect(store.clearUser("owner")).toBe(2)
    expect(store.list("owner")).toEqual([])
    expect(store.list("other")).toHaveLength(1)
    expect(store.getPreferences("owner")).toEqual({
      enabled: false, turns: true, automations: true, permissions: true,
    })
    expect(store.getPreferences("other").enabled).toBe(false)
    expect(store.clearUser("owner")).toBe(0)
    expect(store.list("other")).toHaveLength(1)
  })

  it("companion clearUser removes only the owner's records", () => {
    const dir = createTempSync()
    const store = createCompanionStore({ dir })
    const input = { agentID: "general", sessionID: "s-owner", displayName: "Kai" }
    store.create("owner", input)
    store.create("owner", { ...input, sessionID: "s-owner-2" })
    store.create("other", { ...input, sessionID: "s-other" })

    expect(store.clearUser("owner")).toBe(2)
    expect(store.list("owner")).toEqual([])
    expect(store.list("other")).toHaveLength(1)
    expect(store.clearUser("owner")).toBe(0)
    expect(store.list("other")[0]?.sessionID).toBe("s-other")
  })
})
