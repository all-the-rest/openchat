import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  ACCOUNT_STORE_FILE,
  DEFAULT_INVITE_TTL_SECONDS,
  AccountStoreError,
  createAccountStore,
  hashInviteToken,
} from "../src/account-store"
import { hashAccountPassword } from "../src/account-bootstrap"
import { loadEnv } from "../src/env"

const dirs: string[] = []
async function directory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-account-store-"))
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

interface StoredFile {
  version: number
  users: Array<Record<string, unknown>>
  invites: Array<Record<string, unknown>>
}

function readStore(dir: string): StoredFile {
  return JSON.parse(readFileSync(storeFile(dir), "utf8")) as StoredFile
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof AccountStoreError ? error.code : undefined
  }
  return undefined
}

describe("account store", () => {
  it("writes a versioned 0600 JSON record and reloads it", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    const user = store.createUser({ email: " Owner@Example.COM ", passwordHash: await digest() })

    expect(user.id).toMatch(/^u_[A-Za-z0-9_-]+$/)
    expect(user.email).toBe("owner@example.com")
    expect(user.role).toBe("user")
    expect(user.sessionEpoch).toBe(1)
    expect(user.disabledAt).toBeUndefined()

    const persisted = readStore(dir)
    expect(persisted.version).toBe(1)
    expect(persisted.users).toHaveLength(1)
    expect(persisted.invites).toEqual([])
    if (process.platform !== "win32") {
      expect(statSync(storeFile(dir)).mode & 0o777).toBe(0o600)
    }

    const reloaded = createAccountStore({ dir })
    expect(reloaded.count()).toBe(1)
    expect(reloaded.findByEmail("OWNER@example.COM")?.id).toBe(user.id)
    expect(reloaded.findById(user.id)?.email).toBe("owner@example.com")
  })

  it("accepts the admin role and keeps it across a reload", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    const admin = store.createUser({
      email: "Admin@Example.com",
      passwordHash: await digest(),
      role: "admin",
    })
    expect(admin.role).toBe("admin")
    const reloaded = createAccountStore({ dir })
    expect(reloaded.findById(admin.id)?.role).toBe("admin")
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "tightens a loose directory and store file on load",
    async () => {
      const dir = await directory()
      const store = createAccountStore({ dir })
      store.createUser({ email: "owner@example.com", passwordHash: await digest() })
      chmodSync(dir, 0o755)
      chmodSync(storeFile(dir), 0o644)

      createAccountStore({ dir })

      expect(statSync(dir).mode & 0o777).toBe(0o700)
      expect(statSync(storeFile(dir)).mode & 0o777).toBe(0o600)
    },
  )

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "tightens the directory even when the store file does not exist yet",
    async () => {
      const dir = await directory()
      chmodSync(dir, 0o755)

      const store = createAccountStore({ dir })

      expect(store.count()).toBe(0)
      expect(statSync(dir).mode & 0o777).toBe(0o700)
    },
  )

  it.skipIf(process.platform === "win32")(
    "refuses a symlinked store file instead of chmod'ing through it",
    async () => {
      const dir = await directory()
      const target = join(await directory(), "elsewhere.json")
      writeFileSync(target, JSON.stringify({ version: 1, users: [], invites: [] }))
      chmodSync(target, 0o644)
      symlinkSync(target, storeFile(dir))

      expect(codeOf(() => createAccountStore({ dir }))).toBe("account_store_corrupt")
      expect(statSync(target).mode & 0o777).toBe(0o644)
    },
  )

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps the record intact when the atomic write fails",
    async () => {
      const dir = await directory()
      const store = createAccountStore({ dir })
      store.createUser({
        email: "owner@example.com",
        passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq",
      })
      const before = readFileSync(storeFile(dir), "utf8")

      // A read-only directory makes the temp write fail after the store was
      // loaded: the record on disk and the in-memory state must not change.
      chmodSync(dir, 0o500)
      try {
        expect(() =>
          store.createUser({
            email: "second@example.com",
            passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq",
          }),
        ).toThrow()
      } finally {
        chmodSync(dir, 0o700)
      }
      expect(readFileSync(storeFile(dir), "utf8")).toBe(before)
      expect(store.count()).toBe(1)
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([])
      expect(createAccountStore({ dir }).count()).toBe(1)
    },
  )

  it("fails loudly on a corrupt, malformed, unreadable or future-version file", async () => {
    const dir = await directory()
    writeFileSync(storeFile(dir), "not json")
    expect(codeOf(() => createAccountStore({ dir }))).toBe("account_store_corrupt")

    writeFileSync(storeFile(dir), JSON.stringify({ version: 2, users: [], invites: [] }))
    expect(() => createAccountStore({ dir })).toThrow(/schema version/)

    writeFileSync(
      storeFile(dir),
      JSON.stringify({ version: 1, users: [{ id: "u_short" }], invites: [] }),
    )
    expect(() => createAccountStore({ dir })).toThrow(/user row/)

    writeFileSync(
      storeFile(dir),
      JSON.stringify({
        version: 1,
        users: [
          {
            id: "u_aaaaaaaa",
            email: "owner@example.com",
            passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq",
            role: "user",
            sessionEpoch: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          {
            id: "u_bbbbbbbb",
            email: "OWNER@example.com",
            passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq",
            role: "user",
            sessionEpoch: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        invites: [],
      }),
    )
    // The second row is not normalized, so validation rejects it before the
    // duplicate rule could even apply.
    expect(() => createAccountStore({ dir })).toThrow(/user row/)

    // An unreadable record (here: a directory at the file path) is corruption,
    // never an empty store that could be re-bootstrapped.
    const unreadable = await directory()
    mkdirSync(storeFile(unreadable))
    expect(codeOf(() => createAccountStore({ dir: unreadable }))).toBe("account_store_corrupt")
  })

  it("normalizes email and refuses a duplicate in another case", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    store.createUser({ email: "Owner@Example.com", passwordHash: await digest() })

    expect(codeOf(() => store.createUser({ email: " owner@EXAMPLE.com ", passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq" }))).toBe(
      "email_taken",
    )
    expect(store.count()).toBe(1)
    expect(store.findByEmail("OWNER@example.COM")?.email).toBe("owner@example.com")
  })

  it("refuses a plaintext password value", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    expect(codeOf(() => store.createUser({ email: "owner@example.com", passwordHash: "hunter2" }))).toBe(
      "invalid_password_hash",
    )
    expect(store.count()).toBe(0)
  })

  it("stores only the invite hash and records its single use", async () => {
    let clock = Date.parse("2026-12-18T00:00:00.000Z")
    const dir = await directory()
    const store = createAccountStore({ dir, now: () => new Date(clock) })
    const admin = store.createUser({
      email: "admin@example.com",
      passwordHash: await digest(),
      role: "super-admin",
    })

    const { token, invite } = store.createInvite({ createdBy: admin.id })
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(invite.tokenHash).toBe(hashInviteToken(token))
    expect(invite.role).toBe("user")
    expect(Date.parse(invite.expiresAt) - clock).toBe(DEFAULT_INVITE_TTL_SECONDS * 1000)
    expect(readFileSync(storeFile(dir), "utf8")).not.toContain(token)
    expect(readStore(dir).invites[0]?.tokenHash).toBe(invite.tokenHash)

    const invited = store.consumeInvite(token, {
      email: "Invited@Example.com",
      passwordHash: await digest(),
    })
    expect(invited.role).toBe("user")
    expect(invited.email).toBe("invited@example.com")
    const used = store.invites().find((row) => row.tokenHash === invite.tokenHash)
    expect(used?.usedAt).toBe(new Date(clock).toISOString())
    expect(used?.usedBy).toBe(invited.id)

    expect(() =>
      store.consumeInvite(token, {
        email: "second@example.com",
        passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq",
      }),
    ).toThrow(/already used/)
    expect(store.count()).toBe(2)
  })

  it("expires invites and rejects an unknown token", async () => {
    let clock = Date.parse("2026-12-18T00:00:00.000Z")
    const dir = await directory()
    const store = createAccountStore({ dir, now: () => new Date(clock) })
    const { token } = store.createInvite({ createdBy: "u_creator1", ttlSeconds: 60 })

    expect(codeOf(() => store.consumeInvite("unknown-token", { email: "a@example.com", passwordHash: "x" }))).toBe(
      "invite_invalid",
    )
    clock += 61_000
    expect(
      codeOf(() =>
        store.consumeInvite(token, {
          email: "a@example.com",
          passwordHash: "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq",
        }),
      ),
    ).toBe("invite_expired")
    expect(store.count()).toBe(0)
  })

  it("prunes expired invites on the next write", async () => {
    let clock = Date.parse("2026-12-18T00:00:00.000Z")
    const dir = await directory()
    const store = createAccountStore({ dir, now: () => new Date(clock) })
    const expired = store.createInvite({ createdBy: "u_creator1", ttlSeconds: 60 })
    const live = store.createInvite({ createdBy: "u_creator1", ttlSeconds: 600 })

    clock += 61_000
    // A create is a write: the expired row is dropped from memory and file.
    store.createInvite({ createdBy: "u_creator1", ttlSeconds: 60 })
    expect(store.invites().map((row) => row.tokenHash)).not.toContain(expired.invite.tokenHash)
    expect(readStore(dir).invites.map((row) => row.tokenHash)).not.toContain(expired.invite.tokenHash)

    const expiring = store.createInvite({ createdBy: "u_creator1", ttlSeconds: 60 })
    clock += 61_000
    // A consume is a write too; the live invite is still in its window.
    store.consumeInvite(live.token, {
      email: "pruned@example.com",
      passwordHash: await digest(),
    })
    expect(store.invites().map((row) => row.tokenHash)).not.toContain(expiring.invite.tokenHash)
    expect(store.invites().find((row) => row.tokenHash === live.invite.tokenHash)?.usedAt).toBeDefined()
  })

  it("refuses an externalId outside the shared alphabet", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    const user = store.createUser({
      email: "owner@example.com",
      passwordHash: await digest(),
    })
    // The validator is shared with OPENCHAT_ADMIN_EXTERNAL_ID and the header
    // reader: a comma or control byte can never be stored and then fail auth.
    for (const value of ["a,b", "a\nb", " ", "x".repeat(257)]) {
      expect(codeOf(() => store.setExternalId(user.id, value)), value).toBe(
        "invalid_external_id",
      )
    }
    expect(
      codeOf(() =>
        store.createUser({
          email: "second@example.com",
          passwordHash: "not-used",
          externalId: "a,b",
        }),
      ),
    ).toBe("invalid_password_hash")
    const secondHash = await digest()
    expect(
      codeOf(() =>
        store.createUser({
          email: "second@example.com",
          passwordHash: secondHash,
          externalId: "a,b",
        }),
      ),
    ).toBe("invalid_external_id")
    expect(store.setExternalId(user.id, "uid-ok")?.externalId).toBe("uid-ok")
  })

  it("bumps the epoch on password changes and blocks a disabled account", async () => {
    const dir = await directory()
    const store = createAccountStore({ dir })
    const user = store.createUser({
      email: "owner@example.com",
      passwordHash: await digest("owner-secret"),
    })

    expect(await store.verifyPassword("owner@example.com", "owner-secret")).toMatchObject({
      id: user.id,
    })
    expect(await store.verifyPassword("owner@example.com", "wrong")).toBeNull()
    expect(await store.verifyPassword("nobody@example.com", "owner-secret")).toBeNull()

    const bumped = store.bumpSessionEpoch(user.id)
    expect(bumped?.sessionEpoch).toBe(user.sessionEpoch + 1)
    // A session carrying the old value is stale.
    expect(bumped?.sessionEpoch).not.toBe(user.sessionEpoch)

    const disabled = store.disable(user.id)
    expect(disabled?.disabledAt).toBeTruthy()
    expect(disabled?.sessionEpoch).toBe(user.sessionEpoch + 2)
    expect(await store.verifyPassword("owner@example.com", "owner-secret")).toBeNull()
    // Disabling twice neither rewrites nor bumps again.
    expect(store.disable(user.id)?.sessionEpoch).toBe(disabled?.sessionEpoch)
  })
})

