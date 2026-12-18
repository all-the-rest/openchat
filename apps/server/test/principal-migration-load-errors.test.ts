import { chmodSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PetAtlasMetadata } from "@openchat/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { createCompanionStore, COMPANION_STORE_FILE } from "../src/companion-store"
import { createPetsStore, PETS_STORE_FILE } from "../src/pets-store"
import { migratePrincipalOnce, readPrincipalMarker } from "../src/principal-migration"
import type { PrincipalStores } from "../src/principal-migration"
import { createPushStore, PUSH_STORE_FILE } from "../src/push-store"

const LEGACY = "owner"
const ADMIN = "u_firstadmin"
const clock = () => new Date("2026-12-17T10:00:00.000Z")
const atlas: PetAtlasMetadata = { width: 1536, height: 2288, version: 2 }
const subscription = {
  endpoint: "https://push.example/a",
  keys: { p256dh: "p256dh-value", auth: "auth-value" },
}

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "openchat-migration-load-"))
  roots.push(root)
  return root
}

function stores(root: string): PrincipalStores {
  return {
    push: createPushStore({ dir: join(root, "push"), now: clock }),
    companions: createCompanionStore({ dir: join(root, "companions"), now: clock }),
    pets: createPetsStore({ dir: join(root, "pets"), now: clock }),
  }
}

function migrate(current: PrincipalStores, root: string, warn: (message: string) => void = () => {}) {
  return migratePrincipalOnce(LEGACY, ADMIN, current, {
    markerDir: join(root, "accounts"),
    now: clock,
    warn,
  })
}

describe("principal migration load errors", () => {
  it.skipIf(process.getuid?.() === 0)(
    "fails closed when a legacy store file cannot be read, then merges after repair",
    () => {
      const root = tempRoot()
      const seed = stores(root)
      seed.push.upsert(LEGACY, subscription)
      const storeFile = join(root, "push", PUSH_STORE_FILE)
      chmodSync(storeFile, 0o000)

      const broken = stores(root)
      expect(broken.push.loadError).toBe(PUSH_STORE_FILE)
      const warnings: string[] = []
      expect(migrate(broken, root, (message) => warnings.push(message))).toBeNull()
      // The marker must stay absent: the rows are still on disk, unread.
      expect(readPrincipalMarker(join(root, "accounts"))).toEqual({ state: "absent" })
      expect(warnings.join(" ")).toContain("skipped")

      chmodSync(storeFile, 0o600)
      const repaired = stores(root)
      expect(repaired.push.loadError).toBeUndefined()
      expect(migrate(repaired, root)).toMatchObject({ push: 1 })
      expect(readPrincipalMarker(join(root, "accounts")).state).toBe("done")
    },
  )

  it.skipIf(process.getuid?.() === 0)(
    "fails closed when the store DIRECTORY cannot be searched, then merges after repair",
    () => {
      // The regression: `existsSync` answers false for EACCES on the parent,
      // so an unreadable directory used to look like an empty store and the
      // marker was written over rows that were never merged.
      const root = tempRoot()
      const seed = stores(root)
      seed.push.upsert(LEGACY, subscription)
      const storeDir = join(root, "push")
      chmodSync(storeDir, 0o000)

      const broken = stores(root)
      expect(broken.push.loadError).toBe(PUSH_STORE_FILE)
      const warnings: string[] = []
      expect(migrate(broken, root, (message) => warnings.push(message))).toBeNull()
      expect(readPrincipalMarker(join(root, "accounts"))).toEqual({ state: "absent" })
      expect(warnings.join(" ")).toContain("skipped")

      chmodSync(storeDir, 0o700)
      const repaired = stores(root)
      expect(repaired.push.loadError).toBeUndefined()
      expect(migrate(repaired, root)).toMatchObject({ push: 1 })
      expect(readPrincipalMarker(join(root, "accounts")).state).toBe("done")
    },
  )

  it.skipIf(process.getuid?.() === 0)(
    "reports an unreadable directory in every per-user store",
    () => {
      const root = tempRoot()
      const seed = stores(root)
      seed.push.upsert(LEGACY, subscription)
      seed.companions.create(LEGACY, {
        agentID: "general", sessionID: "s-legacy", displayName: "Kai",
      })
      seed.pets.create(LEGACY, { name: "Mochi", atlas }, Buffer.alloc(8, 0x89))

      for (const name of ["push", "companions", "pets"]) chmodSync(join(root, name), 0o000)
      const broken = stores(root)
      expect(broken.push.loadError).toBe(PUSH_STORE_FILE)
      expect(broken.companions.loadError).toBe(COMPANION_STORE_FILE)
      expect(broken.pets.loadError).toBe(PETS_STORE_FILE)

      for (const name of ["push", "companions", "pets"]) chmodSync(join(root, name), 0o700)
    },
  )
})
