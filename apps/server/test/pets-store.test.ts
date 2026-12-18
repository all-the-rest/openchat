import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PetAtlasMetadata } from "@openchat/contracts"
import { afterEach, describe, expect, it } from "vitest"
import {
  createPetsStore,
  PetsStoreFullError,
  PetsStoreQuotaError,
  PetsStoreSheetTooLargeError,
  PETS_DIR_NAME,
  PETS_SHEETS_DIR_NAME,
  PETS_STORE_FILE,
  petUserKey,
} from "../src/pets-store"
import { PETS_CREATION_DIR_NAME } from "../src/pets-paths"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-pets-"))
  dirs.push(dir)
  return dir
}

const clock = () => new Date("2026-12-17T10:00:00.000Z")
const atlas = (version: 1 | 2 = 2): PetAtlasMetadata => ({
  width: 1536,
  height: version === 2 ? 2288 : 1872,
  version,
})
const input = (name = "Mochi", version: 1 | 2 = 2) => ({ name, atlas: atlas(version) })
const sheet = (size = 64) => Buffer.alloc(size, 0x89)

describe("pets store", () => {
  it("creates, lists, gets, updates and removes records for one user", async () => {
    const store = createPetsStore({ dir: await tempDir(), now: clock })
    const created = store.create("owner", input(), sheet())
    expect(created).toMatchObject({
      name: "Mochi",
      atlas: atlas(2),
      createdAt: clock().toISOString(),
      updatedAt: clock().toISOString(),
    })
    expect(created.id).toEqual(expect.any(String))
    expect(store.list("owner")).toEqual([created])
    expect(store.get("owner", created.id)).toEqual(created)
    expect(store.get("other", created.id)).toBeUndefined()

    const updated = store.update("owner", created.id, { description: "Quiet." })
    expect(updated).toMatchObject({ name: "Mochi", description: "Quiet." })
    expect(store.get("owner", created.id)).toEqual(updated)
    expect(store.update("owner", "missing", { name: "X" })).toBeUndefined()
    expect(store.remove("owner", created.id)).toBe(true)
    expect(store.remove("owner", created.id)).toBe(false)
    expect(store.list("owner")).toEqual([])
  })

  it("writes one 0600 atomic file and reloads it", async () => {
    const dir = await tempDir()
    const store = createPetsStore({ dir, now: clock })
    const created = store.create("owner", { ...input(), description: "A cat." }, sheet())
    const path = join(dir, PETS_STORE_FILE)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
      version: 1,
      pets: { owner: [created] },
    })
    expect(createPetsStore({ dir }).get("owner", created.id)).toEqual(created)
  })

  it("stores the sheet as 0600 under a derived user key and reads it back", async () => {
    const dir = await tempDir()
    const bytes = sheet(80)
    const store = createPetsStore({ dir, now: clock })
    const created = store.create("owner/../admin", input(), bytes)
    const userDir = join(dir, PETS_SHEETS_DIR_NAME, petUserKey("owner/../admin"))
    const path = join(userDir, `${created.id}.png`)
    expect(existsSync(path)).toBe(true)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await stat(userDir)).mode & 0o777).toBe(0o700)
    expect(store.readSheet("owner/../admin", created.id)).toEqual(bytes)
    expect(store.readSheet("other", created.id)).toBeUndefined()
    expect(userDir).not.toContain("owner")
    expect(userDir).not.toContain("..")
  })

  it("returns defensive copies of records and their atlas", async () => {
    const store = createPetsStore({ dir: await tempDir(), now: clock })
    const created = store.create("owner", input(), sheet())
    const listed = store.list("owner")[0]!
    listed.name = "changed"
    listed.atlas.height = 1
    expect(store.get("owner", created.id)).toEqual(created)
  })

  it("starts empty on a corrupt file and replaces it on the next write", async () => {
    const dir = await tempDir()
    await writeFile(join(dir, PETS_STORE_FILE), "not json", "utf8")
    const store = createPetsStore({ dir, now: clock })
    expect(store.list("owner")).toEqual([])
    const created = store.create("owner", input(), sheet())
    expect(createPetsStore({ dir }).list("owner")).toEqual([created])
  })

  it("ignores malformed rows when reloading a partially bad file", async () => {
    const dir = await tempDir()
    await writeFile(
      join(dir, PETS_STORE_FILE),
      JSON.stringify({
        version: 1,
        pets: { owner: [input(), { id: "../escape", name: "Bad" }, { id: "no-atlas" }] },
      }),
      "utf8",
    )
    expect(createPetsStore({ dir }).list("owner")).toEqual([])
  })

  it("caps the number of pets per user independently", async () => {
    const store = createPetsStore({ dir: await tempDir(), maxPerUser: 2, now: clock })
    store.create("owner", input("One"), sheet())
    store.create("owner", input("Two", 1), sheet())
    expect(() => store.create("owner", input("Three"), sheet())).toThrow(PetsStoreFullError)
    expect(store.list("owner")).toHaveLength(2)
    expect(store.create("other", input("Three"), sheet())).toMatchObject({ name: "Three" })
  })

  it("refuses a sheet above the per-sheet cap", async () => {
    const store = createPetsStore({ dir: await tempDir(), maxSheetBytes: 32, now: clock })
    expect(() => store.create("owner", input(), sheet(33))).toThrow(PetsStoreSheetTooLargeError)
    expect(store.list("owner")).toEqual([])
  })

  it("refuses a create that would cross the per-user byte cap", async () => {
    const store = createPetsStore({
      dir: await tempDir(),
      maxBytesPerUser: 100,
      now: clock,
    })
    expect(store.create("owner", input("One"), sheet(60)).name).toBe("One")
    expect(() => store.create("owner", input("Two"), sheet(41))).toThrow(PetsStoreQuotaError)
    expect(store.list("owner")).toHaveLength(1)
  })

  it("does not change in-memory state when the file write fails", async () => {
    const dir = await tempDir()
    const blocked = join(dir, "a-file")
    await writeFile(blocked, "occupied", "utf8")
    const store = createPetsStore({ dir: blocked, now: clock })
    expect(() => store.create("owner", input(), sheet())).toThrow()
    expect(store.list("owner")).toEqual([])
  })

  it("clears only the requested user's records and sheets", async () => {
    const dir = await tempDir()
    const store = createPetsStore({ dir, now: clock })
    const mine = store.create("owner", input("Mine"), sheet())
    const mine2 = store.create("owner", input("Mine 2", 1), sheet())
    const theirs = store.create("other", input("Theirs"), sheet())
    expect(store.clearUser("owner")).toBe(2)
    expect(store.list("owner")).toEqual([])
    expect(store.get("owner", mine.id)).toBeUndefined()
    expect(store.readSheet("owner", mine2.id)).toBeUndefined()
    expect(existsSync(join(dir, PETS_SHEETS_DIR_NAME, petUserKey("owner")))).toBe(false)
    expect(store.list("other")).toEqual([theirs])
    expect(store.readSheet("other", theirs.id)).toEqual(sheet())
    expect(store.clearUser("owner")).toBe(0)
  })

  it("rejects unsafe ids when reading a sheet", async () => {
    const store = createPetsStore({ dir: await tempDir(), now: clock })
    expect(store.readSheet("owner", "../pets.json")).toBeUndefined()
    expect(store.readSheet("owner", "a/b")).toBeUndefined()
  })

  it("persists a creation session id and drops an invalid one on reload", async () => {
    const dir = await tempDir()
    const store = createPetsStore({ dir, now: clock })
    const created = store.create(
      "owner",
      { ...input(), creationSessionID: "ses_abc-1" },
      sheet(),
    )
    expect(created.creationSessionID).toBe("ses_abc-1")
    expect(createPetsStore({ dir }).get("owner", created.id)).toEqual(created)

    await writeFile(
      join(dir, PETS_STORE_FILE),
      JSON.stringify({
        version: 1,
        pets: { owner: [{ ...created, creationSessionID: "../../escape" }] },
      }),
      "utf8",
    )
    expect(createPetsStore({ dir }).list("owner")).toEqual([])
  })

  it("counts the pending creation area against the per-user byte cap", async () => {
    const dir = await tempDir()
    const store = createPetsStore({ dir, maxBytesPerUser: 100, now: clock })
    const creation = join(dir, PETS_CREATION_DIR_NAME, petUserKey("owner"), "creation-1")
    await mkdir(creation, { recursive: true })
    await writeFile(join(creation, "pet.png"), Buffer.alloc(90))
    expect(() => store.assertCreationFits("owner", 20)).toThrow(PetsStoreQuotaError)
    expect(() => store.assertCreationFits("other", 20)).not.toThrow()
  })

  it("fails closed when the creation tree exceeds the entry budget", async () => {
    const dir = await tempDir()
    const store = createPetsStore({ dir, now: clock })
    const creation = join(dir, PETS_CREATION_DIR_NAME, petUserKey("owner"), "creation-1")
    await mkdir(creation, { recursive: true })
    // Empty files cost no bytes, so only an entry budget bounds the walk.
    await Promise.all(
      Array.from({ length: 600 }, (_, index) => writeFile(join(creation, `f${index}`), "")),
    )
    expect(() => store.assertCreationFits("owner", 0)).toThrow(PetsStoreQuotaError)
  })

  it("clears the user's pet-creation sessions with the rest of their data", async () => {
    const dir = await tempDir()
    const store = createPetsStore({ dir, now: clock })
    const mine = join(dir, PETS_CREATION_DIR_NAME, petUserKey("owner"))
    const theirs = join(dir, PETS_CREATION_DIR_NAME, petUserKey("other"))
    await mkdir(mine, { recursive: true })
    await mkdir(theirs, { recursive: true })
    store.clearUser("owner")
    expect(existsSync(mine)).toBe(false)
    expect(existsSync(theirs)).toBe(true)
  })

  it("rolls back a sheet whose record write fails", async () => {
    const dir = await tempDir()
    // The JSON target is a directory, so rename fails after the sheet landed.
    await mkdir(join(dir, PETS_STORE_FILE))
    const store = createPetsStore({ dir, now: clock })
    expect(() => store.create("owner", input(), sheet())).toThrow()
    expect(store.list("owner")).toEqual([])
    const userDir = join(dir, PETS_SHEETS_DIR_NAME, petUserKey("owner"))
    expect(existsSync(userDir) ? await readdir(userDir) : []).toEqual([])
  })
})
