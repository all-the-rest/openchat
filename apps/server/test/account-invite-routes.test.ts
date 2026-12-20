import { afterEach, describe, expect, it, vi } from "vitest"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InviteCreateResponse } from "@openchat/contracts"
import { hashAccountPassword } from "../src/account-bootstrap"
import { createAccountStore } from "../src/account-store"
import { FixedWindowThrottle } from "../src/throttle"
import {
  TEST_ADMIN_EMAIL,
  TEST_PASSWORD_HASH,
  type TestServer,
  json,
  login,
  makeServer,
} from "./helpers"

// Spy on the real digest so a test can prove a bad token never buys bcrypt.
vi.mock("../src/account-bootstrap", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/account-bootstrap")>()
  return { ...original, hashAccountPassword: vi.fn(original.hashAccountPassword) }
})

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const INVITED_PASSWORD = "new-password-123"

async function create(server: TestServer, cookie: string): Promise<Response> {
  return server.app.request("/api/accounts/invites", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  })
}

async function mint(server: TestServer, cookie: string): Promise<InviteCreateResponse> {
  const response = await create(server, cookie)
  expect(response.status).toBe(201)
  return json<InviteCreateResponse>(response)
}

async function accept(
  server: TestServer,
  body: { token: string; email: string; password: string } | Record<string, unknown>,
): Promise<Response> {
  return server.app.request("/api/auth/invite/accept", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const invitation = (token: string, email: string, password = INVITED_PASSWORD) => ({ token, email, password })

describe("account invite HTTP flow", () => {
  it("mints a token once for admins only and never persists the raw token", async () => {
    const server = makeServer()
    const admin = server.accounts.createUser({
      email: "admin2@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "admin",
    })
    const member = server.accounts.createUser({
      email: "member@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    // Sequential: the shared verification gate allows only two bcrypt rounds
    // at a time, so concurrent logins would answer 429 for the third one.
    const superCookie = await login(server)
    const adminCookie = await login(server, "secret-password", admin.email)
    const memberCookie = await login(server, "secret-password", member.email)

    expect((await create(server, memberCookie)).status).toBe(403)
    expect(
      (await server.app.request("/api/accounts/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })).status,
    ).toBe(401)
    const response = await create(server, adminCookie)
    expect(response.status).toBe(201)
    const body = await json<InviteCreateResponse>(response)
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Number.isNaN(Date.parse(body.expiresAt))).toBe(false)
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "token"])

    // The store keeps only a digest; the invite is for a regular user.
    const stored = server.accounts.invites()[0]
    expect(stored?.tokenHash).not.toBe(body.token)
    expect(readFileSync(server.accounts.dir + "/accounts.json", "utf8")).not.toContain(body.token)
    expect(stored?.role).toBe("user")
    expect(stored?.createdBy).toBe(admin.id)
  })

  it("consumes a token once, creates a user account and issues a session", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const { token } = await mint(server, cookie)

    const accepted = await accept(server, invitation(token, "Invited@Example.com"))
    expect(accepted.status).toBe(200)
    expect(await json(accepted)).toEqual({ user: "invited@example.com", role: "user" })
    const session = accepted.headers.get("set-cookie") ?? ""
    expect(session).toMatch(/oc_session=/)
    const cookieValue = session.split(";")[0] ?? ""
    expect((await server.app.request("/api/auth/me", { headers: { cookie: cookieValue } })).status).toBe(200)

    const created = server.accounts.findByEmail("invited@example.com")
    expect(created?.role).toBe("user")
    expect(server.accounts.invites()[0]?.usedBy).toBe(created?.id)

    const reused = await accept(server, invitation(token, "second@example.com"))
    expect(reused.status).toBe(400)
    expect(await json(reused)).toMatchObject({ error: { code: "invite_invalid" } })
    expect(reused.headers.get("set-cookie")).toBeNull()
    expect(server.accounts.count()).toBe(2)
  })

  it("spends no password hash on an unknown or already-used token", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const { token } = await mint(server, cookie)
    const hashed = vi.mocked(hashAccountPassword)
    hashed.mockClear()

    expect((await accept(server, invitation("unknown-token", "a@example.com"))).status).toBe(400)
    expect(hashed).not.toHaveBeenCalled()

    expect((await accept(server, invitation(token, "first@example.com"))).status).toBe(200)
    hashed.mockClear()
    const reused = await accept(server, invitation(token, "second@example.com"))
    expect(reused.status).toBe(400)
    expect(await json(reused)).toMatchObject({ error: { code: "invite_invalid" } })
    expect(hashed).not.toHaveBeenCalled()
  })

  it("rejects unknown, malformed and expired invitations without a cookie", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openchat-invite-expiry-"))
    dirs.push(dir)
    let clock = Date.parse("2026-12-19T00:00:00.000Z")
    const store = createAccountStore({ dir, now: () => new Date(clock), inviteTtlSeconds: 60 })
    store.createUser({
      email: TEST_ADMIN_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    const server = makeServer({ accountStore: store })
    const cookie = await login(server)
    const { token } = await mint(server, cookie)

    const unknown = await accept(server, invitation("unknown-token", "a@example.com"))
    expect(unknown.status).toBe(400)
    const malformed = await accept(server, { token: "x", email: "a@example.com", password: "short" })
    expect(malformed.status).toBe(400)
    expect(await json(malformed)).toMatchObject({ error: { code: "invalid_request" } })

    clock += 61_000
    const expired = await accept(server, invitation(token, "late@example.com"))
    expect(expired.status).toBe(400)
    expect(expired.headers.get("set-cookie")).toBeNull()
    expect(store.count()).toBe(1)
  })

  it("throttles invite attempts per address without locking the email bucket", async () => {
    const accountThrottle = new FixedWindowThrottle({ limit: 2 })
    const server = makeServer({
      loginThrottle: new FixedWindowThrottle({ limit: 2 }),
      accountThrottle,
    })
    const cookie = await login(server)
    const { token } = await mint(server, cookie)
    const attempt = () => accept(server, invitation(token.slice(0, -1) + "x", "spray@example.com"))

    expect((await attempt()).status).toBe(400)
    expect((await attempt()).status).toBe(400)
    const limited = await attempt()
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toBeTruthy()
    // The address bucket absorbed the spray; the invitee's own bucket is
    // untouched, so an anonymous attempt cannot lock them out (#189).
    expect(accountThrottle.check("spray@example.com").limited).toBe(false)
  })

  it("calls the provision seam with the enabled super-admin before setting a cookie", async () => {
    const provisionAccount = vi.fn(async (_account: unknown, _actorId: unknown) => undefined)
    const server = makeServer({ provisionAccount })
    const cookie = await login(server)
    const { token } = await mint(server, cookie)
    provisionAccount.mockClear()

    const accepted = await accept(server, invitation(token, "provisioned@example.com"))
    expect(accepted.status).toBe(200)
    expect(accepted.headers.get("set-cookie")).toMatch(/oc_session=/)
    expect(provisionAccount).toHaveBeenCalledTimes(1)
    expect(provisionAccount).toHaveBeenCalledWith(
      expect.objectContaining({ email: "provisioned@example.com", role: "user" }),
      server.principal,
    )
    expect(provisionAccount.mock.calls[0]?.[0]).not.toHaveProperty("passwordHash")
  })

  it("answers a fixed 503 with no cookie when provisioning fails", async () => {
    const provisionAccount = vi.fn(async () => undefined)
    const server = makeServer({ provisionAccount })
    const cookie = await login(server)
    const { token } = await mint(server, cookie)
    provisionAccount.mockRejectedValueOnce(new Error("upstream-secret-token-detail"))

    const accepted = await accept(server, invitation(token, "failed@example.com"))
    expect(accepted.status).toBe(503)
    expect(accepted.headers.get("set-cookie")).toBeNull()
    const body = await json<{ error: { code: string; message: string } }>(accepted)
    expect(body.error.code).toBe("provisioning_unavailable")
    expect(body.error.message).not.toContain("upstream")
    expect(body.error.message).not.toContain(token)

    // #187: the pending account is removed and the invite reopens, so a failed
    // provisioning cannot leave a usable account behind.
    expect(server.accounts.findByEmail("failed@example.com")).toBeUndefined()
    const retried = await accept(server, invitation(token, "failed@example.com"))
    expect(retried.status).toBe(200)
    expect(server.accounts.findByEmail("failed@example.com")?.disabledAt).toBeUndefined()
  })

  it("creates the accepted account pending until provisioning succeeds", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let observed: { disabledAt?: string } | undefined
    let armed = false
    const provisionAccount = vi.fn(async (account: { disabledAt?: string }) => {
      if (!armed) return
      observed = account
      await gate
    })
    const server = makeServer({ provisionAccount })
    const cookie = await login(server)
    const { token } = await mint(server, cookie)

    provisionAccount.mockClear()
    armed = true
    const pendingAccept = accept(server, invitation(token, "pending@example.com"))
    // The accept path hashes the password before provisioning; under a full
    // parallel suite that can take well over the 1 s default.
    await vi.waitFor(() => expect(provisionAccount).toHaveBeenCalledTimes(1), {
      timeout: 15_000,
    })
    // While the downstream mapping runs, the account exists but cannot sign
    // in, so a failed provision has nothing usable to leave behind.
    expect(observed?.disabledAt).toBeUndefined()
    expect(server.accounts.findByEmail("pending@example.com")?.disabledAt).toBeTruthy()

    release()
    expect((await pendingAccept).status).toBe(200)
    expect(server.accounts.findByEmail("pending@example.com")?.disabledAt).toBeUndefined()
  })

  it("refuses to issue a session without an enabled super-admin actor", async () => {
    const provisionAccount = vi.fn(async () => undefined)
    const server = makeServer({ provisionAccount })
    const cookie = await login(server)
    const { token } = await mint(server, cookie)
    provisionAccount.mockClear()
    const admin = server.accounts.users().find((user) => user.id === server.principal)
    if (!admin) throw new Error("bootstrap admin missing")
    server.accounts.disable(admin.id)

    const accepted = await accept(server, invitation(token, "orphan@example.com"))
    expect(accepted.status).toBe(503)
    expect(accepted.headers.get("set-cookie")).toBeNull()
    expect(provisionAccount).not.toHaveBeenCalled()
  })
})
