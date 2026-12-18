import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * The password check must run even when the email is unknown: a made-up
 * address has to cost the same bcrypt round as a real one, otherwise the
 * response time confirms which accounts exist.
 *
 * `bcryptjs` is mocked here (and only here) so the assertion is "the check ran",
 * not a wall-clock measurement that a loaded CI box could occasionally miss.
 */
const { compare } = vi.hoisted(() => ({ compare: vi.fn(async () => false) }))
vi.mock("bcryptjs", () => ({ compare }))

import { createAccountStore } from "../src/account-store"
import type { AccountStore } from "../src/account-store"

const HASH = "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq"
const EMAIL = "owner@localhost"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function storeWith(hash = HASH): AccountStore {
  const dir = mkdtempSync(join(tmpdir(), "openchat-verify-"))
  dirs.push(dir)
  const store = createAccountStore({ dir })
  store.createUser({ email: EMAIL, passwordHash: hash, role: "super-admin" })
  return store
}

describe("AccountStore.verifyPassword", () => {
  it("runs the bcrypt check even for an unknown email", async () => {
    compare.mockClear()
    const result = await storeWith().verifyPassword("nobody@localhost", "secret-password")

    expect(result).toBeNull()
    expect(compare).toHaveBeenCalledTimes(1)
    // With a stored hash available the dummy compare reuses it, so the cost
    // matches a real account instead of a separate fixed-cost constant.
    expect(compare).toHaveBeenCalledWith("secret-password", HASH)
  })

  it("runs the bcrypt check for a known email with the wrong password", async () => {
    compare.mockClear()
    const result = await storeWith().verifyPassword(EMAIL, "wrong")

    expect(result).toBeNull()
    expect(compare).toHaveBeenCalledTimes(1)
  })

  it("probes an unknown email at the strongest stored cost, not the first row", async () => {
    compare.mockClear()
    const store = storeWith()
    // A mixed store: an imported low-cost digest beside a production one.
    const strong = `$2b$10$${"a".repeat(53)}`
    store.createUser({ email: "strong@localhost", passwordHash: strong })

    await store.verifyPassword("nobody@localhost", "secret-password")

    expect(compare).toHaveBeenCalledWith("secret-password", strong)
  })

  it("returns the account only when the password matches", async () => {
    compare.mockClear()
    compare.mockResolvedValueOnce(true)
    const result = await storeWith().verifyPassword(EMAIL, "secret-password")

    expect(result).toMatchObject({ email: EMAIL, role: "super-admin" })
    expect(compare).toHaveBeenCalledTimes(1)
  })

  it("never authenticates an unknown email, even if the dummy compare matches", async () => {
    compare.mockClear()
    compare.mockResolvedValueOnce(true)
    const result = await storeWith().verifyPassword("nobody@localhost", "secret-password")

    expect(result).toBeNull()
  })

  it("denies instead of throwing when bcrypt rejects the stored hash", async () => {
    compare.mockClear()
    compare.mockRejectedValueOnce(new Error("Invalid salt version"))
    const result = await storeWith().verifyPassword(EMAIL, "secret-password")

    expect(result).toBeNull()
    expect(compare).toHaveBeenCalledTimes(1)
  })

  it("answers null for a disabled account even with the right password", async () => {
    compare.mockClear()
    compare.mockResolvedValue(true)
    const store = storeWith()
    const admin = store.users()[0]
    if (!admin) throw new Error("test admin missing")
    store.disable(admin.id)

    expect(await store.verifyPassword(EMAIL, "secret-password")).toBeNull()
  })
})
