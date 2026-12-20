import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createAccountStore } from "../src/account-store"
import { ACCOUNT_IMPORT_FILE, importLegacyAccountStore } from "../src/account-store-import"
import { ACCOUNT_STORE_FILE } from "../src/account-store-file"
import { PRINCIPAL_MIGRATION_FILE } from "../src/principal-migration"
import { TEST_PASSWORD_HASH } from "./helpers"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function roots(): { legacy: string; target: string } {
  const root = mkdtempSync(join(tmpdir(), "openchat-account-import-"))
  dirs.push(root)
  return { legacy: join(root, "chats", ".accounts"), target: join(root, "accounts") }
}

/** Writes a valid legacy store; returns its users' emails. */
function seedLegacy(
  legacy: string,
  users: Array<{ email: string; role?: "super-admin" | "user" }> = [
    { email: "owner@example.com", role: "super-admin" },
  ],
): string[] {
  const store = createAccountStore({ dir: legacy })
  for (const user of users) {
    store.createUser({
      email: user.email,
      passwordHash: TEST_PASSWORD_HASH,
      role: user.role ?? "user",
    })
  }
  return users.map((user) => user.email)
}

describe("legacy account store import", () => {
  it("does nothing without a legacy store", () => {
    const { legacy, target } = roots()
    expect(importLegacyAccountStore({ targetDir: target, legacyDir: legacy })).toBe(false)
    expect(existsSync(target)).toBe(false)
  })

  it("copies the store and the migration marker once, then warns about trust", () => {
    const { legacy, target } = roots()
    seedLegacy(legacy, [
      { email: "owner@example.com", role: "super-admin" },
      { email: "member@example.com" },
    ])
    writeFileSync(join(legacy, PRINCIPAL_MIGRATION_FILE), "{\"version\":1,\"merges\":[]}\n")
    const messages: string[] = []
    const warnings: string[] = []

    expect(
      importLegacyAccountStore({
        targetDir: target,
        legacyDir: legacy,
        log: (message) => messages.push(message),
        warn: (message) => warnings.push(message),
      }),
    ).toBe(true)
    expect(readFileSync(join(target, ACCOUNT_STORE_FILE), "utf8")).toContain("owner@example.com")
    expect(existsSync(join(target, PRINCIPAL_MIGRATION_FILE))).toBe(true)
    const record = JSON.parse(readFileSync(join(target, ACCOUNT_IMPORT_FILE), "utf8")) as {
      version: number
      source: string
    }
    expect(record).toMatchObject({ version: 1, source: legacy })
    expect(statSync(join(target, ACCOUNT_STORE_FILE)).mode & 0o777).toBe(0o600)
    expect(messages).toHaveLength(1)
    // The agent-writable source is called out with what was imported, but the
    // account addresses are personal data and stay out of the log (#189).
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).not.toContain("owner@example.com")
    expect(warnings[0]).not.toContain("member@example.com")
    expect(warnings[0]).toContain("2 account(s), 1 admin(s)")
    expect(warnings[0]).toContain("rotate their credentials")

    // A later boot, or a rollback image that writes the legacy store again,
    // never re-imports.
    const store = createAccountStore({ dir: legacy })
    store.createUser({ email: "later@example.com", passwordHash: TEST_PASSWORD_HASH })
    expect(importLegacyAccountStore({ targetDir: target, legacyDir: legacy })).toBe(false)
    expect(readFileSync(join(target, ACCOUNT_STORE_FILE), "utf8")).not.toContain("later@example.com")
  })

  it("finishes an import that crashed after the copy but before the record", () => {
    const { legacy, target } = roots()
    seedLegacy(legacy)
    // The crash window: an identical store is already in the target.
    const source = readFileSync(join(legacy, ACCOUNT_STORE_FILE))
    createAccountStore({ dir: target }).createUser({
      email: "owner@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    writeFileSync(join(target, ACCOUNT_STORE_FILE), source)

    expect(importLegacyAccountStore({ targetDir: target, legacyDir: legacy })).toBe(true)
    expect(existsSync(join(target, ACCOUNT_IMPORT_FILE))).toBe(true)
  })

  it("stops loudly on a conflict instead of guessing which store wins", () => {
    const { legacy, target } = roots()
    seedLegacy(legacy)
    createAccountStore({ dir: target }).createUser({
      email: "other@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })

    expect(() => importLegacyAccountStore({ targetDir: target, legacyDir: legacy })).toThrow(
      /reconcile/,
    )
    expect(existsSync(join(target, ACCOUNT_IMPORT_FILE))).toBe(false)
    // Neither side was overwritten.
    expect(readFileSync(join(target, ACCOUNT_STORE_FILE), "utf8")).toContain("other@example.com")
    expect(readFileSync(join(legacy, ACCOUNT_STORE_FILE), "utf8")).toContain("owner@example.com")
  })

  it("does nothing when the target is the legacy directory itself", () => {
    const { legacy } = roots()
    seedLegacy(legacy)
    expect(importLegacyAccountStore({ targetDir: legacy, legacyDir: legacy })).toBe(false)
    expect(existsSync(join(legacy, ACCOUNT_IMPORT_FILE))).toBe(false)
  })

  it("skips the import when it is disabled, leaving the legacy store alone", () => {
    const { legacy, target } = roots()
    seedLegacy(legacy)
    expect(
      importLegacyAccountStore({ targetDir: target, legacyDir: legacy, enabled: false }),
    ).toBe(false)
    expect(existsSync(target)).toBe(false)
    expect(existsSync(join(legacy, ACCOUNT_STORE_FILE))).toBe(true)
  })

  it("records nothing for a corrupt legacy store, then imports it after repair", () => {
    const { legacy, target } = roots()
    seedLegacy(legacy)
    const valid = readFileSync(join(legacy, ACCOUNT_STORE_FILE))
    writeFileSync(join(legacy, ACCOUNT_STORE_FILE), "{not json")

    expect(() => importLegacyAccountStore({ targetDir: target, legacyDir: legacy })).toThrow()
    expect(existsSync(join(target, ACCOUNT_IMPORT_FILE))).toBe(false)
    // The corrupt copy is gone, so a repaired legacy store is not a conflict.
    expect(existsSync(join(target, ACCOUNT_STORE_FILE))).toBe(false)

    writeFileSync(join(legacy, ACCOUNT_STORE_FILE), valid)
    expect(importLegacyAccountStore({ targetDir: target, legacyDir: legacy })).toBe(true)
    expect(existsSync(join(target, ACCOUNT_IMPORT_FILE))).toBe(true)
  })
})
