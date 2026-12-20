import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ACCOUNT_STORE_FILE, AccountStoreError, createAccountStore } from "../src/account-store"
import {
  bindAdminExternalId,
  bootstrapAdminAccount,
  hashAccountPassword,
  requireUsableHeaderIdentity,
} from "../src/account-bootstrap"
import { loadEnv } from "../src/env"

/**
 * The super-admin bootstrap and the one-time gate-identity bind (#94/#112).
 * Split from `account-store.test.ts` to keep both files inside the length
 * budget; the helpers here are local on purpose.
 */

const dirs: string[] = []
async function directory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-account-admin-"))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** bcrypt cost 4 keeps the suite fast; production hashes at cost 12. */
function digest(password = "correct horse"): Promise<string> {
  return hashAccountPassword(password, 4)
}

function storeFile(dir: string): string {
  return join(dir, ACCOUNT_STORE_FILE)
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof AccountStoreError ? error.code : undefined
  }
  return undefined
}

describe("admin bootstrap", () => {
  it("creates exactly one super-admin on the first boot without plaintext", async () => {
    const dir = await directory()
    const config = loadEnv({
      source: { OPENCHAT_PASSWORD: "first-password" },
      warn: () => {},
    })
    const admin = await bootstrapAdminAccount(createAccountStore({ dir }), {
      email: config.OPENCHAT_ADMIN_EMAIL,
      password: config.OPENCHAT_PASSWORD,
      passwordHash: config.OPENCHAT_PASSWORD_HASH,
      bcryptCost: 4,
    })

    expect(admin?.role).toBe("super-admin")
    expect(admin?.email).toBe("owner@localhost")
    const store = createAccountStore({ dir })
    expect(store.count()).toBe(1)
    expect(store.users()[0]?.id).toBe(admin?.id)
    const text = readFileSync(storeFile(dir), "utf8")
    expect(text).not.toContain("first-password")
    expect(store.users()[0]?.passwordHash).toMatch(/^\$2[aby]\$/)
    expect(await store.verifyPassword("owner@localhost", "first-password")).toMatchObject({
      id: admin?.id,
    })
  })

  it("changes nothing on a later boot even when the env password changed", async () => {
    const dir = await directory()
    const first = loadEnv({ source: { OPENCHAT_PASSWORD: "first-password" }, warn: () => {} })
    const admin = await bootstrapAdminAccount(createAccountStore({ dir }), {
      email: first.OPENCHAT_ADMIN_EMAIL,
      password: first.OPENCHAT_PASSWORD,
      passwordHash: first.OPENCHAT_PASSWORD_HASH,
      bcryptCost: 4,
    })
    const before = readFileSync(storeFile(dir), "utf8")

    const second = loadEnv({
      source: { OPENCHAT_PASSWORD: "second-password", OPENCHAT_ADMIN_EMAIL: "new@example.com" },
      warn: () => {},
    })
    const again = await bootstrapAdminAccount(createAccountStore({ dir }), {
      email: second.OPENCHAT_ADMIN_EMAIL,
      password: second.OPENCHAT_PASSWORD,
      passwordHash: second.OPENCHAT_PASSWORD_HASH,
      bcryptCost: 4,
    })

    expect(again).toBeUndefined()
    expect(readFileSync(storeFile(dir), "utf8")).toBe(before)
    const store = createAccountStore({ dir })
    expect(store.count()).toBe(1)
    expect(store.users()[0]?.id).toBe(admin?.id)
    expect(store.users()[0]?.sessionEpoch).toBe(admin?.sessionEpoch)
    expect(await store.verifyPassword("owner@localhost", "second-password")).toBeNull()
    expect(await store.verifyPassword("owner@localhost", "first-password")).toMatchObject({
      id: admin?.id,
    })
  })

  it("keeps an existing bcrypt hash byte for byte", async () => {
    const dir = await directory()
    const hash = await digest("hash-password")
    const admin = await bootstrapAdminAccount(createAccountStore({ dir }), {
      email: "owner@localhost",
      password: "",
      passwordHash: hash,
    })
    expect(admin?.passwordHash).toBe(hash)
    expect(await createAccountStore({ dir }).verifyPassword("owner@localhost", "hash-password")).toMatchObject({
      id: admin?.id,
    })
  })
})

describe("header identity preflight", () => {
  it("requires an enabled bound account for a header boot", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    const admin = await bootstrapAdminAccount(store, {
      email: "owner@localhost",
      password: "first-password",
      passwordHash: "",
      bcryptCost: 4,
    })
    expect(() => requireUsableHeaderIdentity(store, "")).toThrow(/nobody could sign in/)
    expect(() => requireUsableHeaderIdentity(store, "  ")).toThrow(/nobody could sign in/)
    // A configured id must actually belong to an enabled account; the bind
    // step runs first in the real boot.
    expect(() => requireUsableHeaderIdentity(store, "uid-owner")).toThrow(/enabled account/)
    bindAdminExternalId(store, { externalId: "uid-owner", adminEmail: "owner@localhost" })
    expect(() => requireUsableHeaderIdentity(store, "uid-owner")).not.toThrow()

    // A bound but DISABLED account cannot authenticate (findIdentityAccount
    // rejects it), so it must not satisfy the preflight either.
    store.disable(admin?.id ?? "")
    expect(() => requireUsableHeaderIdentity(store, "")).toThrow(/nobody could sign in/)
    expect(() => requireUsableHeaderIdentity(store, "uid-owner")).toThrow(/enabled account/)
    store.enable(admin?.id ?? "")
    expect(() => requireUsableHeaderIdentity(store, "")).not.toThrow()
  })
})

describe("admin external id binding", () => {
  async function seeded(): Promise<{ dir: string; id: string }> {
    const dir = await directory()
    const admin = await bootstrapAdminAccount(createAccountStore({ dir }), {
      email: "owner@localhost",
      password: "first-password",
      passwordHash: "",
      bcryptCost: 4,
    })
    return { dir, id: admin?.id ?? "" }
  }

  it("binds once, logs once and is a no-op on the next boot", async () => {
    const { dir, id } = await seeded()
    const lines: string[] = []
    const bound = bindAdminExternalId(createAccountStore({ dir }), {
      externalId: " uid-owner ",
      adminEmail: "owner@localhost",
      log: (line) => lines.push(line),
    })
    expect(bound?.id).toBe(id)
    expect(bound?.externalId).toBe("uid-owner")
    expect(lines).toHaveLength(1)
    const after = readFileSync(storeFile(dir), "utf8")

    const again = bindAdminExternalId(createAccountStore({ dir }), {
      externalId: "uid-owner",
      adminEmail: "owner@localhost",
      log: (line) => lines.push(line),
    })
    expect(again).toBeUndefined()
    expect(lines).toHaveLength(1)
    expect(readFileSync(storeFile(dir), "utf8")).toBe(after)
  })

  it("falls back to the single enabled super-admin and ignores a disabled one", async () => {
    const { dir, id } = await seeded()
    const bound = bindAdminExternalId(createAccountStore({ dir }), {
      externalId: "uid-owner",
      adminEmail: "someone-else@localhost",
    })
    expect(bound?.id).toBe(id)

    const other = await seeded()
    const store = createAccountStore({ dir: other.dir })
    store.disable(other.id)
    expect(
      codeOf(() =>
        bindAdminExternalId(store, { externalId: "uid-x", adminEmail: "nobody@localhost" }),
      ),
    ).toBe("external_id_ambiguous")
  })

  it("refuses an id held by another account", async () => {
    const { dir } = await seeded()
    const store = createAccountStore({ dir })
    store.createUser({ email: "second@example.com", passwordHash: await digest(), externalId: "uid-taken" })
    expect(
      codeOf(() => bindAdminExternalId(store, { externalId: "uid-taken", adminEmail: "owner@localhost" })),
    ).toBe("external_id_taken")
  })

  it("refuses to overwrite a different existing id", async () => {
    const { dir, id } = await seeded()
    const store = createAccountStore({ dir })
    store.setExternalId(id, "uid-old")
    expect(
      codeOf(() => bindAdminExternalId(store, { externalId: "uid-new", adminEmail: "owner@localhost" })),
    ).toBe("external_id_conflict")
    expect(store.findByExternalId("uid-old")?.id).toBe(id)
  })

  it("refuses to bind to a regular or disabled account named by email", async () => {
    const { dir, id } = await seeded()
    const store = createAccountStore({ dir })
    store.createUser({ email: "regular@example.com", passwordHash: await digest(), role: "user" })
    expect(
      codeOf(() =>
        bindAdminExternalId(store, { externalId: "uid-x", adminEmail: "regular@example.com" }),
      ),
    ).toBe("external_id_conflict")

    store.disable(id)
    expect(
      codeOf(() =>
        bindAdminExternalId(store, { externalId: "uid-x", adminEmail: "owner@localhost" }),
      ),
    ).toBe("external_id_conflict")
    expect(store.findByExternalId("uid-x")).toBeUndefined()
  })

  it("refuses an ambiguous target and an empty id", async () => {
    const { dir } = await seeded()
    const store = createAccountStore({ dir })
    store.createUser({ email: "second@example.com", passwordHash: await digest(), role: "super-admin" })
    expect(
      codeOf(() => bindAdminExternalId(store, { externalId: "uid-x", adminEmail: "nobody@localhost" })),
    ).toBe("external_id_ambiguous")
    // An empty id is simply not configured: no error, no write.
    expect(bindAdminExternalId(store, { externalId: "  ", adminEmail: "owner@localhost" })).toBeUndefined()
  })
})
