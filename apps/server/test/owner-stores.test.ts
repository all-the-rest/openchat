import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  createOwnedArtifactDocumentStore,
  createOwnedArtifactStore,
  createOwnedMemoryStore,
  ownerStoreDir,
  ownerStoreKey,
  ownerStoreNamespace,
  resolveOwnerPrincipal,
} from "../src/owner-stores"

/**
 * #187: memory, artifacts and documents are per owner. The owner keeps the
 * legacy directory (existing history stays visible); every other principal
 * gets a hashed directory it cannot share with anyone else.
 */
describe("legacy owner", () => {
  it("stays the first account when its role or enabled state changes", () => {
    const users = [
      { id: "u_first", role: "super-admin", disabledAt: undefined as string | undefined },
      { id: "u_second", role: "admin", disabledAt: undefined as string | undefined },
    ]
    const store = { users: () => users }
    expect(resolveOwnerPrincipal(store, "legacy")).toBe("u_first")

    // A demotion or disable must not move the legacy directories to someone
    // else on the next boot.
    users[0]!.role = "user"
    users[0]!.disabledAt = "2026-01-01T00:00:00.000Z"
    expect(resolveOwnerPrincipal(store, "legacy")).toBe("u_first")
  })

  it("falls back without an account store", () => {
    expect(resolveOwnerPrincipal(undefined, "legacy")).toBe("legacy")
    expect(resolveOwnerPrincipal({ users: () => [] }, "legacy")).toBe("legacy")
  })

  it("names a signed URL after the directory the store selects", () => {
    expect(ownerStoreNamespace("u_owner", "u_owner")).toBe("")
    expect(ownerStoreNamespace(undefined, "u_any")).toBe("")
    expect(ownerStoreNamespace("u_owner", undefined)).toBe("")
    expect(ownerStoreNamespace("u_owner", "u_other")).toBe(ownerStoreKey("u_other"))
  })
})

const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-owner-stores-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function as<T>(principal: string | undefined, run: () => T | Promise<T>): Promise<T> {
  // The stores read the principal from this resolver, mirroring the request
  // context the auth middleware installs around every route. Awaiting keeps the
  // context alive for the whole async body, as runWithHansUser does.
  current = principal
  try {
    return await run()
  } finally {
    current = undefined
  }
}

let current: string | undefined

const OWNER = "u_owner"
const ALICE = "u_alice"
const BOB = "u_bob"

describe("owner-scoped stores", () => {
  it("derives one stable hashed directory per principal", () => {
    expect(ownerStoreKey(ALICE)).toMatch(/^[0-9a-f]{32}$/)
    expect(ownerStoreKey(ALICE)).toBe(ownerStoreKey(ALICE))
    expect(ownerStoreKey(ALICE)).not.toBe(ownerStoreKey(BOB))
    expect(ownerStoreDir("/data", ALICE)).toBe(join("/data", "owners", ownerStoreKey(ALICE)))
  })

  it("isolates memory facts between accounts while the owner keeps the legacy store", async () => {
    const root = await tempDir()
    const store = createOwnedMemoryStore({
      rootDir: root,
      ownerPrincipal: OWNER,
      principal: () => current,
    })
    const write = (text: string) =>
      store.write([{ kind: "preference", text, topic: "test" }], "agent")

    await as(OWNER, () => write("owner fact"))
    await as(ALICE, () => write("alice fact"))
    await as(BOB, () => write("bob fact"))

    expect(await as(OWNER, () => store.facts().map((fact) => fact.text))).toEqual(["owner fact"])
    expect(await as(ALICE, () => store.facts().map((fact) => fact.text))).toEqual(["alice fact"])
    expect(await as(BOB, () => store.facts().map((fact) => fact.text))).toEqual(["bob fact"])
    // No principal context (internal background work) resolves to the owner.
    expect(await as(undefined, () => store.facts().map((fact) => fact.text))).toEqual(["owner fact"])
  })

  it("isolates artifact listings and document lineages per account", async () => {
    const root = await tempDir()
    const artifacts = createOwnedArtifactStore({
      rootDir: root,
      ownerPrincipal: OWNER,
      principal: () => current,
    })
    const documents = createOwnedArtifactDocumentStore({
      rootDir: root,
      ownerPrincipal: OWNER,
      principal: () => current,
      artifacts,
    })
    const html = "<!doctype html><p>secret</p>"

    await as(ALICE, async () => {
      expect((await artifacts.create({ title: "A", html })).ok).toBe(true)
    })
    await as(BOB, async () => {
      expect(await artifacts.list({ limit: 100 })).toHaveLength(0)
    })
    expect(await as(ALICE, () => artifacts.list({ limit: 100 }))).toHaveLength(1)

    // Saving a document version also writes its content as an artifact, so the
    // lineage check runs after the artifact count and only asks who sees it.
    await as(ALICE, async () => {
      expect((await documents.createDocumentVersion({ title: "A", kind: "text", content: "a" })).ok).toBe(true)
    })
    await as(BOB, async () => {
      expect(await documents.listDocumentVersions()).toHaveLength(0)
    })
    expect(await as(ALICE, () => documents.listDocumentVersions())).toHaveLength(1)
  })
})
