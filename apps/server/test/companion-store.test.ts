import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { Companion } from "@openchat/contracts"
import {
  CompanionStoreFullError,
  COMPANION_STORE_FILE,
  createCompanionStore,
} from "../src/companion-store"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-companions-"))
  dirs.push(dir)
  return dir
}

const clock = () => new Date("2026-12-17T10:00:00.000Z")
const input = (sessionID: string, displayName = "Kai") => ({
  agentID: "general",
  sessionID,
  displayName,
})

describe("companion store", () => {
  it("creates, lists, gets, updates and removes records for one user", async () => {
    const dir = await tempDir()
    const store = createCompanionStore({ dir, now: clock })
    const created = store.create("owner", input("s-1"))
    expect(created).toMatchObject({
      agentID: "general",
      sessionID: "s-1",
      displayName: "Kai",
      createdAt: clock().toISOString(),
      updatedAt: clock().toISOString(),
    })
    expect(created.id).toEqual(expect.any(String))
    expect(store.list("owner")).toEqual([created])
    expect(store.get("owner", created.id)).toEqual(created)
    expect(store.get("other", created.id)).toBeUndefined()

    const updated = store.update("owner", created.id, { systemPrompt: "Keep notes." })
    expect(updated).toMatchObject({ displayName: "Kai", systemPrompt: "Keep notes." })
    expect(store.get("owner", created.id)).toEqual(updated)
    expect(store.update("owner", "missing", { displayName: "X" })).toBeUndefined()
    expect(store.remove("owner", created.id)).toBe(true)
    expect(store.remove("owner", created.id)).toBe(false)
    expect(store.list("owner")).toEqual([])
  })

  it("writes one 0600 atomic file and reloads it", async () => {
    const dir = await tempDir()
    const store = createCompanionStore({ dir, now: clock })
    const created = store.create("owner", {
      ...input("s-1"),
      petID: "cat-1",
      petNickname: "Mimi",
      frozenScheduleIDs: ["job-1"],
    })
    const path = join(dir, COMPANION_STORE_FILE)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
      version: 1,
      companions: { owner: [created] },
    })
    expect(createCompanionStore({ dir }).get("owner", created.id)).toEqual(created)
  })

  it("returns defensive copies so callers cannot mutate stored state", async () => {
    const store = createCompanionStore({ dir: await tempDir(), now: clock })
    const created = store.create("owner", { ...input("s-1"), frozenScheduleIDs: ["job-1"] })
    const listed = store.list("owner")[0]!
    listed.displayName = "changed"
    listed.frozenScheduleIDs?.push("job-2")
    expect(store.get("owner", created.id)).toEqual(created)
  })

  it("starts empty on a corrupt file and replaces it on the next write", async () => {
    const dir = await tempDir()
    await writeFile(join(dir, COMPANION_STORE_FILE), "not json", "utf8")
    const store = createCompanionStore({ dir, now: clock })
    expect(store.list("owner")).toEqual([])
    const created = store.create("owner", input("s-1"))
    expect(createCompanionStore({ dir }).list("owner")).toEqual([created])
  })

  it("caps each user independently", async () => {
    const store = createCompanionStore({ dir: await tempDir(), maxPerUser: 2, now: clock })
    store.create("owner", input("s-1", "One"))
    store.create("owner", input("s-2", "Two"))
    expect(() => store.create("owner", input("s-3", "Three"))).toThrow(CompanionStoreFullError)
    expect(store.list("owner")).toHaveLength(2)
    expect(store.create("other", input("s-4"))).toMatchObject({ displayName: "Kai" })
  })

  it("does not change in-memory state when the file write fails", async () => {
    const dir = await tempDir()
    const blocked = join(dir, "a-file")
    await writeFile(blocked, "occupied", "utf8")
    const store = createCompanionStore({ dir: blocked, now: clock })
    expect(() => store.create("owner", input("s-1"))).toThrow()
    expect(store.list("owner")).toEqual([])
  })

  it("ignores malformed rows when reloading a partially bad file", async () => {
    const dir = await tempDir()
    const bad: Companion = { ...input("s-1") } as Companion
    await writeFile(
      join(dir, COMPANION_STORE_FILE),
      JSON.stringify({ version: 1, companions: { owner: [bad, { id: "no-fields" }] } }),
      "utf8",
    )
    expect(createCompanionStore({ dir }).list("owner")).toEqual([])
  })
})
