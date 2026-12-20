import { describe, expect, it } from "vitest"
import { FakeBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import { basicHeader, json, login, makeConfig, makeServer, testAccountStore, TEST_PASSWORD_HASH } from "./helpers"

const UID = "uid-abc.123"
const PEER = "172.18.0.7"
const OTHER_PEER = "203.0.113.9"
const END_SESSION = "https://auth.example.com/application/o/logout/"

function headerServer(externalId = UID, opts: { disabled?: boolean } = {}) {
  const config = makeConfig({
    AUTH_MODE: "header",
    AUTH_IDENTITY_HEADER: "x-authentik-uid",
    AUTH_HEADER_TRUSTED_PROXY: "172.18.0.7/32",
    AUTHENTIK_END_SESSION_URL: END_SESSION,
    OPENCHAT_PASSWORD: "kept-for-rollback",
  })
  const accountStore = testAccountStore({ externalId })
  if (opts.disabled) {
    const admin = accountStore.users()[0]
    if (admin) accountStore.disable(admin.id)
  }
  const app = createApp({
    config,
    backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
    accountStore,
  })
  return { app, config, accountStore }
}

function request(
  server: ReturnType<typeof headerServer>,
  path: string,
  init: RequestInit = {},
  remoteAddress: string | null = PEER,
): Promise<Response> {
  return Promise.resolve(
    server.app.request(path, init, { remoteAddress: remoteAddress ?? undefined }),
  )
}

/** POST bodies still carry the gate identity: the browser never supplies it. */
function gatedPost(body: unknown, value = UID): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json", "x-authentik-uid": value },
    body: JSON.stringify(body),
  }
}

/** A request carrying the gate's identity header. */
function identified(value = UID, extra: Record<string, string> = {}): RequestInit {
  return { headers: { "x-authentik-uid": value, ...extra } }
}

describe("AUTH_MODE=header", () => {
  it("maps the trusted identity to the account and reports the mode", async () => {
    const server = headerServer()
    const response = await request(server, "/api/auth/me", identified())
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({
      user: "owner@localhost",
      role: "super-admin",
      authMode: "header",
    })
  })

  it("shows the Authentik name only from the trusted proxy and never keys by it (#197)", async () => {
    const server = headerServer()
    // A second account whose email equals a display header: resolution keyed
    // by the display name would land on it instead of the uid's account.
    server.accountStore.createUser({
      email: "other@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "user",
      externalId: "uid-other",
    })

    const named = await request(
      server,
      "/api/auth/me",
      identified(UID, {
        "x-authentik-username": "Owner Name",
        "x-authentik-email": "owner@example.com",
      }),
    )
    expect(named.status).toBe(200)
    expect(await json(named)).toMatchObject({
      user: "owner@localhost",
      role: "super-admin",
      displayName: "Owner Name",
      authMode: "header",
    })

    // A display name matching another account changes neither account nor role.
    const spoofed = await request(
      server,
      "/api/auth/me",
      identified(UID, { "x-authentik-username": "other@example.com" }),
    )
    expect(await json(spoofed)).toMatchObject({
      user: "owner@localhost",
      role: "super-admin",
      displayName: "other@example.com",
    })

    // A non-proxy peer is not trusted for identity or display metadata.
    const untrusted = await request(
      server,
      "/api/auth/me",
      identified(UID, { "x-authentik-username": "Owner Name" }),
      OTHER_PEER,
    )
    expect(untrusted.status).toBe(401)
    expect(await json(untrusted)).not.toHaveProperty("displayName")

    // The display header alone never authenticates.
    const displayOnly = await request(server, "/api/auth/me", {
      headers: { "x-authentik-username": "owner@localhost" },
    })
    expect(displayOnly.status).toBe(401)
  })

  it("accepts the trimmed value and rejects missing, foreign or disabled identities", async () => {
    const server = headerServer()
    expect((await request(server, "/api/auth/me", identified("  uid-abc.123  "))).status).toBe(200)

    const anonymous = await request(server, "/api/auth/me")
    expect(anonymous.status).toBe(401)
    expect(await json(anonymous)).toEqual({
      error: {
        code: "no_account_for_identity",
        message: "No account for this identity",
      },
    })

    const foreign = await request(server, "/api/auth/me", identified("uid-someone-else"))
    expect(foreign.status).toBe(401)
    expect(await json(foreign)).toEqual({
      error: { code: "no_account_for_identity", message: "No account for this identity" },
    })

    const disabled = headerServer(UID, { disabled: true })
    expect((await request(disabled, "/api/auth/me", identified())).status).toBe(401)
  })

  it("never trusts X-Forwarded-For or a non-gate peer", async () => {
    const server = headerServer()
    const spoofed = identified(UID, { "x-forwarded-for": PEER })
    expect((await request(server, "/api/auth/me", spoofed, OTHER_PEER)).status).toBe(401)
    expect((await request(server, "/api/auth/me", identified(), null)).status).toBe(401)
    expect((await request(server, "/api/auth/me", identified(), "172.18.0.6")).status).toBe(401)
  })

  it("ignores a session cookie and a Basic credential", async () => {
    const session = makeServer()
    const cookie = await login(session)
    const server = headerServer()

    const withCookie = await request(server, "/api/auth/me", { headers: { cookie } })
    expect(withCookie.status).toBe(401)
    const withBasic = await request(server, "/api/auth/me", {
      headers: { authorization: basicHeader() },
    })
    expect(withBasic.status).toBe(401)
    // The configured header name is the only one read.
    const wrongName = await request(server, "/api/auth/me", {
      headers: { "x-authentik-username": UID },
    })
    expect(wrongName.status).toBe(401)
  })

  it("has no password oracle: repeated denials never throttle", async () => {
    const server = headerServer()
    const statuses: number[] = []
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await request(server, "/api/auth/me", identified("uid-unknown"))
      statuses.push(response.status)
      expect(response.headers.get("www-authenticate")).toBeNull()
    }
    expect(statuses.every((status) => status === 401)).toBe(true)
    expect((await request(server, "/api/auth/me", identified())).status).toBe(200)
  })

  it("disables login and sends the Authentik end-session URL on logout", async () => {
    const server = headerServer()
    const loginResponse = await request(server, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: "owner", password: "anything" }),
    })
    expect(loginResponse.status).toBe(404)
    expect(await json(loginResponse)).toMatchObject({
      error: { code: "not_found" },
    })

    const logout = await request(server, "/api/auth/logout", { ...identified(), method: "POST" }, PEER)
    expect(logout.status).toBe(200)
    expect(await json(logout)).toEqual({ url: END_SESSION })
    expect(logout.headers.get("set-cookie")).toBeNull()
  })

  it("keeps a passwordless account impossible without an invite", async () => {
    const server = headerServer()
    const response = await request(
      server,
      "/api/auth/invite/accept",
      gatedPost({ token: "x".repeat(40), email: "new@example.com" }),
      PEER,
    )
    // The identity is trusted but no invite exists, so no account is created.
    expect(response.status).toBe(400)
    expect(await json(response)).toMatchObject({ error: { code: "invite_invalid" } })
    expect(server.accountStore.findByExternalId("x".repeat(40))).toBeUndefined()
    expect(server.accountStore.findByEmail("new@example.com")).toBeUndefined()
  })

  it("binds the trusted identity to a newly invited account without a cookie", async () => {
    const server = headerServer("uid-owner")
    // The bootstrap admin is the actor for provisioning, but no provisioner is
    // wired here; an invite still mints a normal user bound to the header uid.
    const invite = server.accountStore.createInvite({ createdBy: "bootstrap" })
    const response = await request(
      server,
      "/api/auth/invite/accept",
      gatedPost({ token: invite.token, email: "new@example.com" }),
      PEER,
    )
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({
      user: "new@example.com",
      role: "user",
      authMode: "header",
    })
    expect(response.headers.get("set-cookie")).toBeNull()

    const bound = server.accountStore.findByExternalId(UID)
    expect(bound?.email).toBe("new@example.com")
    // The random, unknown password cannot be used to log in: that route is off.
    expect((await request(server, "/api/auth/me", identified())).status).toBe(200)
  })

  it("streams events for the gate identity and refuses the stream without it", async () => {
    const server = headerServer()
    const anonymous = await request(server, "/api/events")
    expect(anonymous.status).toBe(401)

    const response = await request(server, "/api/events", identified())
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("text/event-stream")
    // Cancel so the route's cleanup runs and the heartbeat interval stops.
    await response.body?.cancel()
  })

  it("refuses invite acceptance without a trusted identity or with a used identity", async () => {
    const server = headerServer("uid-owner")
    const invite = server.accountStore.createInvite({ createdBy: "bootstrap" })
    const accept = (token: string, peer: string | undefined = PEER) =>
      request(
        server,
        "/api/auth/invite/accept",
        gatedPost({ token, email: "new@example.com" }),
        peer,
      )

    const noIdentity = await accept(invite.token, OTHER_PEER)
    expect(noIdentity.status).toBe(401)
    expect(await json(noIdentity)).toMatchObject({ error: { code: "identity_required" } })
    // The failed attempt did not consume the invite.
    expect((await accept(invite.token)).status).toBe(200)
    const second = server.accountStore.createInvite({ createdBy: "bootstrap" })
    const again = await accept(second.token)
    expect(again.status).toBe(409)
    expect(await json(again)).toMatchObject({ error: { code: "conflict" } })
  })
})
