import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PetAtlasMetadata } from "@openchat/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { createCompanionStore } from "../src/companion-store"
import { PETS_CREATION_DIR_NAME } from "../src/pets-paths"
import { createPetsStore, PETS_SHEETS_DIR_NAME, petUserKey } from "../src/pets-store"
import {
  migratePrincipalOnce,
  mergedPrincipalFor,
  readPrincipalMarker,
  upgradePrincipalMarker,
  PRINCIPAL_MIGRATION_FILE,
} from "../src/principal-migration"
import type { PrincipalStores } from "../src/principal-migration"
import { createPushStore } from "../src/push-store"

const LEGACY = "owner"
const ADMIN = "u_firstadmin"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

const clock = () => new Date("2026-12-17T10:00:00.000Z")
const atlas: PetAtlasMetadata = { width: 1536, height: 2288, version: 2 }
const sheet = Buffer.alloc(64, 0x89)

interface DeploymentOptions {
  pushMax?: number
  companionMax?: number
  petsMax?: number
  petsBytes?: number
  petsSheet?: number
}

/** Fresh stores over one workspace root: a second call is a restart. */
function deployment(root: string, options: DeploymentOptions = {}): PrincipalStores {
  return {
    push: createPushStore({
      dir: join(root, "push"),
      now: clock,
      maxPerUser: options.pushMax,
    }),
    companions: createCompanionStore({
      dir: join(root, "companions"),
      now: clock,
      maxPerUser: options.companionMax,
    }),
    pets: createPetsStore({
      dir: join(root, "pets"),
      now: clock,
      maxPerUser: options.petsMax,
      maxBytesPerUser: options.petsBytes,
      maxSheetBytes: options.petsSheet,
    }),
  }
}

function markerDir(root: string): string {
  return join(root, "accounts")
}

function migrate(stores: PrincipalStores, root: string) {
  return migratePrincipalOnce(LEGACY, ADMIN, stores, {
    markerDir: markerDir(root),
    now: clock,
    warn: () => {},
  })
}

const subscription = (endpoint = "https://push.example/a") => ({
  endpoint,
  keys: { p256dh: "p256dh-value", auth: "auth-value" },
})

describe("principal migration", () => {
  it("merges once, records the marker and keeps the legacy rows readable", () => {
    const root = tempDir("openchat-migration-")
    const stores = deployment(root)
    stores.push.upsert(LEGACY, subscription())
    stores.push.setPreferences(LEGACY, {
      enabled: true,
      turns: false,
      automations: true,
      permissions: false,
    })
    stores.companions.create(LEGACY, {
      agentID: "general",
      sessionID: "s-legacy",
      displayName: "Kai",
    })
    stores.pets.create(LEGACY, { name: "Mochi", atlas }, sheet)

    expect(migrate(stores, root)).toEqual({ push: 1, companions: 1, pets: 1 })
    expect(readPrincipalMarker(markerDir(root))).toEqual({
      state: "done",
      merges: [{ sourceId: LEGACY, targetId: ADMIN, migratedAt: clock().toISOString() }],
    })
    expect(stores.push.list(ADMIN)).toMatchObject([{ userId: ADMIN }])
    expect(stores.push.getPreferences(ADMIN)).toMatchObject({ turns: false })
    expect(stores.companions.list(ADMIN)).toHaveLength(1)
    expect(stores.pets.list(ADMIN)).toHaveLength(1)

    // Rollback / Basic-mode boot: the legacy principal still reads its rows.
    expect(stores.push.list(LEGACY)).toHaveLength(1)
    expect(stores.push.getPreferences(LEGACY)).toMatchObject({ turns: false })
    expect(stores.companions.list(LEGACY)).toHaveLength(1)
    expect(stores.pets.list(LEGACY)).toHaveLength(1)

    // A second session boot does not merge again: a row written under the
    // legacy key afterwards stays there.
    stores.push.upsert(LEGACY, subscription("https://push.example/later"))
    expect(migrate(stores, root)).toBeNull()
    expect(stores.push.list(ADMIN).map((row) => row.endpoint)).toEqual([
      subscription().endpoint,
    ])
  })

  it("does not resurrect a row deleted under the account id after a restart", () => {
    const root = tempDir("openchat-migration-")
    const first = deployment(root)
    first.push.upsert(LEGACY, subscription())
    migrate(first, root)
    const merged = first.push.list(ADMIN)
    expect(merged).toHaveLength(1)
    first.push.remove(ADMIN, merged[0]?.endpoint ?? "")

    const restarted = deployment(root)
    expect(migrate(restarted, root)).toBeNull()
    expect(restarted.push.list(ADMIN)).toEqual([])
    // The rollback copy is untouched for a Basic-mode boot.
    expect(restarted.push.list(LEGACY)).toHaveLength(1)
  })

  it("does not resurrect Companion or pet rows deleted under the account id", () => {
    const root = tempDir("openchat-migration-")
    const first = deployment(root)
    const companion = first.companions.create(LEGACY, {
      agentID: "general", sessionID: "s-legacy", displayName: "Kai",
    })
    const pet = first.pets.create(LEGACY, { name: "Mochi", atlas }, sheet)
    migrate(first, root)
    expect(first.companions.remove(ADMIN, companion.id)).toBe(true)
    expect(first.pets.remove(ADMIN, pet.id)).toBe(true)

    const restarted = deployment(root)
    expect(migrate(restarted, root)).toBeNull()
    expect(restarted.companions.list(ADMIN)).toEqual([])
    expect(restarted.pets.list(ADMIN)).toEqual([])
    expect(restarted.companions.list(LEGACY)).toHaveLength(1)
    expect(restarted.pets.list(LEGACY)).toHaveLength(1)
  })

  it("finishes a pet merge after a crash left the sheet but not the record", () => {
    const root = tempDir("openchat-migration-")
    const seed = deployment(root)
    const pet = seed.pets.create(LEGACY, { name: "Mochi", atlas }, sheet)
    // The crash window: the sheet is copied, the record write never happened.
    const targetSheetDir = join(root, "pets", PETS_SHEETS_DIR_NAME, petUserKey(ADMIN))
    mkdirSync(targetSheetDir, { recursive: true })
    copyFileSync(
      join(root, "pets", PETS_SHEETS_DIR_NAME, petUserKey(LEGACY), `${pet.id}.png`),
      join(targetSheetDir, `${pet.id}.png`),
    )

    const retry = deployment(root)
    expect(migrate(retry, root)).toMatchObject({ pets: 1 })
    expect(retry.pets.list(ADMIN).map((row) => row.id)).toEqual([pet.id])
    // The marker follows the completed record write, never the sheet copy.
    expect(readPrincipalMarker(markerDir(root)).state).toBe("done")
  })

  it("merges the pet creation area and keeps the source", () => {
    const root = tempDir("openchat-migration-")
    const stores = deployment(root)
    const source = join(root, "pets", PETS_CREATION_DIR_NAME, petUserKey(LEGACY))
    mkdirSync(source, { recursive: true })
    writeFileSync(join(source, "session.json"), "{}")

    migrate(stores, root)

    const target = join(root, "pets", PETS_CREATION_DIR_NAME, petUserKey(ADMIN), "session.json")
    expect(existsSync(target)).toBe(true)
    expect(existsSync(join(source, "session.json"))).toBe(true)
  })

  it("writes no marker when a store merge throws", () => {
    const root = tempDir("openchat-migration-")
    const stores = deployment(root)
    stores.push.upsert(LEGACY, subscription())
    const failing = {
      ...stores,
      companions: {
        ...stores.companions,
        merge: () => {
          throw new Error("disk")
        },
      },
    } as PrincipalStores

    expect(() => migrate(failing, root)).toThrow("disk")
    expect(readPrincipalMarker(markerDir(root))).toEqual({ state: "absent" })
  })

  it("attributes an interim marker to the legacy principal, once", () => {
    const root = tempDir("openchat-migration-")
    mkdirSync(markerDir(root), { recursive: true })
    const migratedAt = clock().toISOString()
    writeFileSync(
      join(markerDir(root), PRINCIPAL_MIGRATION_FILE),
      `${JSON.stringify({ version: 1, targetId: ADMIN, migratedAt })}\n`,
    )

    upgradePrincipalMarker(markerDir(root), LEGACY)
    expect(readPrincipalMarker(markerDir(root))).toEqual({
      state: "done",
      merges: [{ sourceId: LEGACY, targetId: ADMIN, migratedAt }],
    })
    // Already current: a later boot with another OPENCHAT_USER keeps the
    // recorded source instead of rewriting history.
    upgradePrincipalMarker(markerDir(root), "renamed")
    expect(readPrincipalMarker(markerDir(root))).toEqual({
      state: "done",
      merges: [{ sourceId: LEGACY, targetId: ADMIN, migratedAt }],
    })
  })

  it("stops instead of re-merging when the marker cannot be read", () => {
    const root = tempDir("openchat-migration-")
    mkdirSync(markerDir(root), { recursive: true })
    writeFileSync(join(markerDir(root), PRINCIPAL_MIGRATION_FILE), "{not json")
    const stores = deployment(root)
    stores.push.upsert(LEGACY, subscription())
    const warnings: string[] = []

    expect(
      migratePrincipalOnce(LEGACY, ADMIN, stores, {
        markerDir: markerDir(root),
        warn: (message) => warnings.push(message),
      }),
    ).toBeNull()
    expect(stores.push.list(ADMIN)).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  it("remembers the merged source, so a changed OPENCHAT_USER is merged too", () => {
    const root = tempDir("openchat-migration-")
    const stores = deployment(root)
    stores.push.upsert(LEGACY, subscription("https://push.example/a"))
    migrate(stores, root)

    stores.push.upsert("renamed", subscription("https://push.example/b"))
    expect(
      migratePrincipalOnce("renamed", ADMIN, stores, { markerDir: markerDir(root) }),
    ).toMatchObject({ push: 1 })

    const marker = readPrincipalMarker(markerDir(root))
    // Both sources are suppressed for the target, and the renamed source is
    // not merged a second time.
    expect(mergedPrincipalFor(marker, "renamed", () => true)).toEqual({
      target: ADMIN,
      legacy: [LEGACY, "renamed"],
    })
    expect(
      migratePrincipalOnce("renamed", ADMIN, stores, { markerDir: markerDir(root) }),
    ).toBeNull()
  })

  it("drops merge authority when the target account is gone or disabled", () => {
    const root = tempDir("openchat-migration-")
    const stores = deployment(root)
    stores.push.upsert(LEGACY, subscription())
    migrate(stores, root)
    const marker = readPrincipalMarker(markerDir(root))

    expect(mergedPrincipalFor(marker, LEGACY, () => false)).toBeUndefined()
    expect(mergedPrincipalFor(marker, "never-merged", () => true)).toBeUndefined()
  })

  it("enforces the per-user push and Companion caps during the merge", () => {
    const root = tempDir("openchat-migration-")
    const seed = deployment(root)
    seed.push.upsert(ADMIN, subscription("https://push.example/admin"))
    seed.push.upsert(LEGACY, subscription("https://push.example/1"))
    seed.push.upsert(LEGACY, subscription("https://push.example/2"))
    seed.companions.create(ADMIN, { agentID: "general", sessionID: "s-0", displayName: "Ada" })
    for (let index = 1; index <= 3; index += 1) {
      seed.companions.create(LEGACY, {
        agentID: "general",
        sessionID: `s-${index}`,
        displayName: `Kai ${index}`,
      })
    }

    const stores = deployment(root, { pushMax: 2, companionMax: 2 })
    expect(migrate(stores, root)).toMatchObject({ push: 1, companions: 1 })
    expect(stores.push.list(ADMIN)).toHaveLength(2)
    expect(stores.companions.list(ADMIN)).toHaveLength(2)
    // What did not fit stays under the legacy key.
    expect(stores.push.list(LEGACY)).toHaveLength(2)
    expect(stores.companions.list(LEGACY)).toHaveLength(3)
  })

  it("enforces the per-user pet record and byte caps during the merge", () => {
    const recordsRoot = tempDir("openchat-migration-")
    const seed = deployment(recordsRoot)
    seed.pets.create(ADMIN, { name: "Admin pet", atlas }, sheet)
    seed.pets.create(LEGACY, { name: "One", atlas }, sheet)
    seed.pets.create(LEGACY, { name: "Two", atlas }, sheet)

    const records = deployment(recordsRoot, { petsMax: 1 })
    expect(migrate(records, recordsRoot)).toMatchObject({ pets: 0 })
    expect(records.pets.list(ADMIN)).toHaveLength(1)
    expect(records.pets.list(LEGACY)).toHaveLength(2)

    const bytesRoot = tempDir("openchat-migration-")
    const bytesSeed = deployment(bytesRoot)
    bytesSeed.pets.create(LEGACY, { name: "One", atlas }, sheet)
    bytesSeed.pets.create(LEGACY, { name: "Two", atlas }, sheet)

    // Two 64-byte sheets, an 80-byte budget: exactly one whole record fits.
    const bounded = deployment(bytesRoot, { petsBytes: 80 })
    expect(migrate(bounded, bytesRoot)).toMatchObject({ pets: 1 })
    expect(bounded.pets.list(ADMIN)).toHaveLength(1)
    expect(bounded.pets.list(LEGACY)).toHaveLength(2)
  })

  it("does not adopt a sheet over the per-sheet cap", () => {
    const root = tempDir("openchat-migration-")
    const seed = deployment(root)
    seed.pets.create(LEGACY, { name: "Big", atlas }, Buffer.alloc(64, 0x89))

    const capped = deployment(root, { petsSheet: 32 })
    expect(migrate(capped, root)).toMatchObject({ pets: 0 })
    expect(capped.pets.list(ADMIN)).toEqual([])
    expect(capped.pets.list(LEGACY)).toHaveLength(1)
  })

  it("is a no-op for an empty source or an unchanged principal", () => {
    const root = tempDir("openchat-migration-")
    const stores = deployment(root)
    stores.push.upsert(LEGACY, subscription())

    expect(migratePrincipalOnce("", ADMIN, stores, { markerDir: markerDir(root) })).toBeNull()
    expect(
      migratePrincipalOnce(LEGACY, LEGACY, stores, { markerDir: markerDir(root) }),
    ).toBeNull()
    expect(stores.push.list(ADMIN)).toEqual([])
    expect(stores.push.list(LEGACY)).toHaveLength(1)
  })
})
