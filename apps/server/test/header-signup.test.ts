import { afterEach, describe, expect, it, vi } from "vitest"
import { FakeBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import { FixedWindowThrottle } from "../src/throttle"
import { TEST_PASSWORD_HASH, json, makeConfig, testAccountStore } from "./helpers"

/**
 * JIT account creation from the gate's group claim (#204), at the route level:
 * the group is the project's access list, the identity still comes only from
 * the trusted peer, and a created account is an ordinary enabled `user`.
 */

const UID = "uid-new.1"
const PEER = "172.18.0.7"
const OTHER_PEER = "203.0.113.9"
const GROUP = "openchat"
const END_SESSION = "https://auth.example.com/application/o/logout/"

interface SignupServer {
  app: ReturnType<typeof createApp>
  config: ReturnType<typeof makeConfig>
  accounts: ReturnType<typeof testAccountStore>
  principal: string
  logs: string[]
}

function signupServer(
  options: {
    signupGroup?: string
    externalId?: string
    throttle?: FixedWindowThrottle
    provisionAccount?: (account: unknown, actorId: string) => Promise<void>
    env?: Record<string, string | undefined>
  } = {},
): SignupServer {
  const config = makeConfig({
    AUTH_MODE: "header",
    AUTH_IDENTITY_HEADER: "x-authentik-uid",
    AUTH_HEADER_TRUSTED_PROXY: `${PEER}/32`,
    AUTHENTIK_END_SESSION_URL: END_SESSION,
    AUTH_SIGNUP_GROUP: options.signupGroup ?? GROUP,
    OPENCHAT_PASSWORD: "kept-for-rollback",
    ...options.env,
  })
  const accountStore = testAccountStore({ externalId: options.externalId ?? "uid-owner" })
  const logs: string[] = []
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(" "))
  })
  const app = createApp({
    config,
    backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
    accountStore,
    loginThrottle: options.throttle,
    provisionAccount: options.provisionAccount,
  })
  return {
    app,
    config,
    accounts: accountStore,
    principal: accountStore.users()[0]?.id ?? "",
    logs,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

/** GET /api/auth/me carrying the gate's headers, as Caddy would deliver them. */
function gated(
  server: SignupServer,
  headers: Record<string, string> = {},
  peer: string | null = PEER,
): Promise<Response> {
  return Promise.resolve(
    server.app.request(
      "/api/auth/me",
      {
        headers: {
          "x-authentik-uid": UID,
          "x-authentik-groups": GROUP,
          ...headers,
        },
      },
      { remoteAddress: peer ?? undefined },
    ),
  )
}

describe("Authentik group signup", () => {
  it("creates exactly one enabled user account and authenticates the next request", async () => {
    const server = signupServer()
    const first = await gated(server)
    expect(first.status).toBe(200)
    expect(await json(first)).toMatchObject({ role: "user", authMode: "header" })

    const created = server.accounts.findByExternalId(UID)
    expect(created?.role).toBe("user")
    expect(created?.disabledAt).toBeUndefined()
    // The digest is real bcrypt over a random unknown value; no login form
    // exists in header mode, so it can never be supplied.
    expect(created?.passwordHash).toMatch(/^\$2[aby]\$/)

    // The identity now maps like any other account; no second is created.
    const before = server.accounts.count()
    const second = await gated(server)
    expect(second.status).toBe(200)
    expect(server.accounts.count()).toBe(before)

    const audit = server.logs.filter((line) => line.includes("header signup"))
    expect(audit).toHaveLength(1)
    expect(audit[0]).toContain(created?.id ?? "")
    expect(audit[0]).toContain(GROUP)
    // No identity, address or digest in the audit line.
    expect(audit[0]).not.toContain(UID)
    expect(audit[0]).not.toContain(created?.email ?? "")
  })

  it("creates nothing for a non-matching group, an empty config or an untrusted peer", async () => {
    const nonMatching = signupServer()
    expect((await gated(nonMatching, { "x-authentik-groups": "other" })).status).toBe(401)
    expect(nonMatching.accounts.findByExternalId(UID)).toBeUndefined()

    const unconfigured = signupServer({ signupGroup: "" })
    expect((await gated(unconfigured)).status).toBe(401)
    expect(unconfigured.accounts.findByExternalId(UID)).toBeUndefined()

    const untrusted = signupServer()
    expect((await gated(untrusted, {}, OTHER_PEER)).status).toBe(401)
    expect((await gated(untrusted, {}, null)).status).toBe(401)
    expect(untrusted.accounts.findByExternalId(UID)).toBeUndefined()

    // An ambiguous identity value is refused before any group is considered.
    const ambiguous = signupServer()
    expect((await gated(ambiguous, { "x-authentik-uid": "uid-a,uid-b" })).status).toBe(401)
    expect(ambiguous.accounts.count()).toBe(1)
  })

  it("never resurrects a disabled account bound to the identity", async () => {
    const server = signupServer()
    const created = server.accounts.createUser({
      email: "disabled@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      externalId: UID,
    })
    server.accounts.disable(created.id)

    const response = await gated(server)
    expect(response.status).toBe(401)
    expect(server.accounts.findByExternalId(UID)?.disabledAt).toBeDefined()
    expect(server.accounts.count()).toBe(2)
  })

  it("uses the Authentik email only when free, else a synthetic reserved address", async () => {
    const taken = signupServer()
    taken.accounts.createUser({ email: "taken@example.com", passwordHash: TEST_PASSWORD_HASH })
    expect((await gated(taken, { "x-authentik-email": "Taken@Example.com" })).status).toBe(200)
    const fallback = taken.accounts.findByExternalId(UID)
    expect(fallback?.email).toMatch(/^authentik-[0-9a-f]{16}@authentik\.invalid$/)
    expect(fallback?.email).not.toBe("taken@example.com")

    const free = signupServer()
    expect((await gated(free, { "x-authentik-email": "New@Example.com" })).status).toBe(200)
    expect(free.accounts.findByExternalId(UID)?.email).toBe("new@example.com")

    const missing = signupServer()
    expect((await gated(missing)).status).toBe(200)
    expect(missing.accounts.findByExternalId(UID)?.email).toMatch(/@authentik\.invalid$/)
  })

  it("creates one account for concurrent duplicate requests", async () => {
    const server = signupServer()
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => gated(server)),
    )
    expect(responses.every((response) => response.status === 200)).toBe(true)
    expect(server.accounts.users().filter((user) => user.externalId === UID)).toHaveLength(1)
    expect(server.accounts.count()).toBe(2)
  })

  it("refuses a second account when Hans would share one identity", async () => {
    // No forwarded SSO header: a second enabled account would reach Hans as
    // the same service user, the same refusal invites answer with 409.
    const server = signupServer({
      env: { BACKEND_MODE: "hans", HANS_PASSWORD: "service-password", HANS_SSO_HEADER: "" },
    })
    const response = await gated(server)
    expect(response.status).toBe(409)
    expect(await json(response)).toMatchObject({ error: { code: "conflict" } })
    expect(server.accounts.findByExternalId(UID)).toBeUndefined()
  })

  it("throttles creation through the per-address login limiter", async () => {
    const server = signupServer({ throttle: new FixedWindowThrottle({ limit: 2 }) })
    const attempt = (uid: string) => gated(server, { "x-authentik-uid": uid })

    expect((await attempt("uid-a")).status).toBe(200)
    expect((await attempt("uid-b")).status).toBe(200)
    const limited = await attempt("uid-c")
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).not.toBeNull()
    expect(server.accounts.findByExternalId("uid-c")).toBeUndefined()
    expect(server.accounts.count()).toBe(3)
  })

  it("provisions the created account best effort", async () => {
    const seen: { account: Record<string, unknown>; actorId: string }[] = []
    const server = signupServer({
      provisionAccount: async (account, actorId) => {
        seen.push({ account: account as Record<string, unknown>, actorId })
      },
    })
    expect((await gated(server)).status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.actorId).toBe(server.principal)
    expect(seen[0]?.account.role).toBe("user")
    // The downstream seam never sees the digest.
    expect(seen[0]?.account).not.toHaveProperty("passwordHash")

    // A failing provisioner does not keep the user out: the account exists.
    const failing = signupServer({
      provisionAccount: async () => {
        throw new Error("hans down")
      },
    })
    expect((await gated(failing)).status).toBe(200)
    expect(failing.accounts.findByExternalId(UID)).toBeDefined()
  })
})
