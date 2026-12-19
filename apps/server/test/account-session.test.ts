import { afterEach, describe, expect, it } from "vitest"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readSessionValue, createSessionValue, deriveUserSigningKey } from "../src/auth"
import type { AuthSettings } from "../src/auth"
import { createAccountStore } from "../src/account-store"
import type { AccountStore } from "../src/account-store"
import { TEST_ADMIN_EMAIL, TEST_PASSWORD_HASH, json, login, makeServer } from "./helpers"

const ROTATED_PASSWORD_HASH =
  "$2b$04$OCLI8Vi2JpKJ.A60UjwIkeIuzIOf74xTTlYUIULhAuj.NO9S1mb4S"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** One store with A (the helper admin) and B (a second account). */
function twoAccounts(): AccountStore {
  const dir = mkdtempSync(join(tmpdir(), "openchat-sessions-"))
  dirs.push(dir)
  const store = createAccountStore({ dir })
  store.createUser({
    email: TEST_ADMIN_EMAIL,
    passwordHash: TEST_PASSWORD_HASH,
    role: "super-admin",
  })
  store.createUser({
    email: "second@localhost",
    passwordHash: TEST_PASSWORD_HASH,
    role: "user",
  })
  return store
}

function accountId(store: AccountStore, email: string): string {
  const found = store.findByEmail(email)
  if (!found) throw new Error(`missing account ${email}`)
  return found.id
}

async function me(
  server: { app: ReturnType<typeof makeServer>["app"] },
  cookie: string,
): Promise<number> {
  const response = await server.app.request("/api/auth/me", { headers: { cookie } })
  return response.status
}

describe("account-backed sessions", () => {
  it("rejects a stale epoch while a freshly minted cookie still works", async () => {
    const accounts = twoAccounts()
    const server = makeServer({ accountStore: accounts })
    const stale = await login(server)

    accounts.bumpSessionEpoch(accountId(accounts, TEST_ADMIN_EMAIL))

    expect(await me(server, stale)).toBe(401)
    const fresh = await login(server)
    expect(await me(server, fresh)).toBe(200)
  })

  it("revokes only the changed account's cookies", async () => {
    const accounts = twoAccounts()
    const server = makeServer({ accountStore: accounts })
    const cookieA = await login(server)
    const cookieB = await login(server, "secret-password", "second@localhost")

    accounts.changePassword(accountId(accounts, TEST_ADMIN_EMAIL), ROTATED_PASSWORD_HASH)

    expect(await me(server, cookieA)).toBe(401)
    expect(await me(server, cookieB)).toBe(200)
  })

  it("revokes only the disabled account's cookies and refuses its login", async () => {
    const accounts = twoAccounts()
    const server = makeServer({ accountStore: accounts })
    const cookieA = await login(server)
    const cookieB = await login(server, "secret-password", "second@localhost")

    accounts.disable(accountId(accounts, "second@localhost"))

    expect(await me(server, cookieB)).toBe(401)
    expect(await me(server, cookieA)).toBe(200)
    const refused = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: "second@localhost", password: "secret-password" }),
    })
    expect(refused.status).toBe(401)
    expect(await json(refused)).toEqual({
      error: { code: "invalid_credentials", message: "Invalid user or password" },
    })
  })

})

describe("session value format", () => {
  const settings: AuthSettings = {
    mode: "session",
    user: "owner",
    password: "secret-password",
    passwordHash: "",
    secret: "0123456789abcdef0123456789abcdef",
    ttlSeconds: 3600,
    secureCookie: false,
    identityHeader: "x-authentik-uid",
    trustedProxy: "172.18.0.7/32",
  }

  function store(): AccountStore {
    const dir = mkdtempSync(join(tmpdir(), "openchat-session-format-"))
    dirs.push(dir)
    const created = createAccountStore({ dir })
    created.createUser({
      email: TEST_ADMIN_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    return created
  }

  it("round-trips a fresh account cookie without exposing the password hash", () => {
    const accounts = store()
    const account = accounts.users()[0]
    if (!account) throw new Error("test admin missing")
    const value = createSessionValue(settings, account)
    const read = readSessionValue(value, settings, accounts)
    expect(read).toMatchObject({ id: account.id, email: account.email })
    // The Hono context gets this value; the bcrypt digest must never be in it.
    expect(read).not.toHaveProperty("passwordHash")
  })

  it("rejects an expired value even with a valid signature", () => {
    const accounts = store()
    const account = accounts.users()[0]
    if (!account) throw new Error("test admin missing")
    const past = Date.now() - (settings.ttlSeconds + 10) * 1000
    const value = createSessionValue(settings, account, past)
    expect(readSessionValue(value, settings, accounts)).toBeNull()
  })

  it("rejects garbage, a two-part legacy payload and an unknown account", () => {
    const accounts = store()
    const expires = Math.floor(Date.now() / 1000) + 3600
    for (const value of [
      "",
      "no-dots",
      `owner.${expires}.c2ln`,
      `u_unknownaccount.1.${expires}.c2ln`,
      "u_1.2.3.4.5",
    ]) {
      expect(readSessionValue(value, settings, accounts)).toBeNull()
    }
  })

  it("derives a different key per account, none equal to the secret", () => {
    const keyA = deriveUserSigningKey(settings.secret, "u_aaaa")
    const keyB = deriveUserSigningKey(settings.secret, "u_bbbb")
    expect(keyA).not.toBe(keyB)
    expect(keyA).not.toBe(settings.secret)
    expect(keyA).toHaveLength(43)
  })
})
