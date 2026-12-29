import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import {
  EMAIL_SENDER_POLICY_DEFAULT,
  type EmailSettings,
  type EmailTestResult,
} from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { EmailStore } from "../src/email-store"
import { writeEmailSidecar } from "../src/email-sidecar"
import type { EmailProbe } from "../src/email-probe"
import { EMAIL_ACTION_LIMIT, registerEmailRoutes } from "../src/email-routes"
import { FixedWindowThrottle } from "../src/throttle"
import { json, login, makeConfig, makeServer } from "./helpers"

const KEY = Buffer.alloc(32, 3).toString("base64")
const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Fixture {
  app: Hono<AppEnv>
  store: EmailStore
  root: { dir: string; mcpDir: string }
}

function fixture(
  options: { principal?: string; ownerPrincipal?: string; probe?: EmailProbe; limit?: number; publish?: typeof writeEmailSidecar } = {},
): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "openchat-email-routes-"))
  dirs.push(dir)
  const root = { dir, mcpDir: join(dir, "mcp") }
  const config = makeConfig({ EMAIL_DATA_DIR: dir, EMAIL_SECRET_KEY: KEY })
  const store = new EmailStore({ dir, key: Buffer.from(KEY, "base64") })
  const app = new Hono<AppEnv>()
  app.use("*", async (c, next) => {
    c.set("user", options.principal ?? "u_owner")
    await next()
  })
  registerEmailRoutes(app, {
    config,
    ...(options.ownerPrincipal === undefined ? {} : { ownerPrincipal: options.ownerPrincipal }),
    store,
    ...(options.publish ? { publish: options.publish } : {}),
    probe: options.probe ?? (async () => ({ ok: true, code: "ok" })),
    throttle: new FixedWindowThrottle({
      limit: options.limit ?? EMAIL_ACTION_LIMIT,
      windowMs: 60_000,
    }),
  })
  return { app, store, root }
}

const accountBody = {
  label: "Work",
  address: "me@example.com",
  imap: { host: "imap.example.com", port: 993, secure: true },
  smtp: { host: "smtp.example.com", port: 465, secure: true },
  authKind: "password",
  password: "super-secret-app-password",
}

async function send(
  fixture: Fixture,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  return await fixture.app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function create(fixture: Fixture, patch: Record<string, unknown> = {}) {
  const response = await send(fixture, "POST", "/api/email/accounts", {
    ...accountBody,
    ...patch,
  })
  expect(response.status).toBe(201)
  return { response, account: (await response.json()) as { id: string; hasSecret: boolean } }
}

describe("email routes", () => {
  it("returns this principal's empty settings with the deny-by-default policy", async () => {
    const f = fixture()
    const response = await f.app.request("/api/email")
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const settings = (await response.json()) as EmailSettings
    expect(settings.accounts).toEqual([])
    expect(settings.policy).toEqual(EMAIL_SENDER_POLICY_DEFAULT)
    expect(settings.active).toBe(false)
    expect(settings.publication).toBe("published")
  })

  it("creates, lists, updates and deletes a mailbox without echoing its secret", async () => {
    const f = fixture()
    const { account } = await create(f)
    expect(account.hasSecret).toBe(true)

    const listed = (await (await f.app.request("/api/email")).json()) as EmailSettings
    expect(listed.accounts.map((entry) => entry.id)).toEqual([account.id])
    expect(JSON.stringify(listed)).not.toContain("super-secret-app-password")
    expect(Object.keys(listed.accounts[0] ?? {})).not.toContain("secret")

    const patched = await send(f, "PATCH", `/api/email/accounts/${account.id}`, {
      label: "Personal",
      allowDelete: true,
    })
    expect(patched.status).toBe(200)
    const updated = (await patched.json()) as { label: string; allowDelete: boolean; hasSecret: boolean }
    expect(updated.label).toBe("Personal")
    expect(updated.allowDelete).toBe(true)
    // An omitted secret keeps the stored one.
    expect(updated.hasSecret).toBe(true)

    expect((await send(f, "DELETE", `/api/email/accounts/${account.id}`)).status).toBe(200)
    const empty = (await (await f.app.request("/api/email")).json()) as EmailSettings
    expect(empty.accounts).toEqual([])
  })

  it("keeps the stored file encrypted and 0600 on every write", async () => {
    const f = fixture()
    await create(f)
    const file = f.store.fileFor("u_owner")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(existsSync(join(f.root.mcpDir, "revision.json"))).toBe(true)
  })

  it("keeps a failed canonical publication pending and requires a fresh exact readiness acknowledgement", async () => {
    let fail = true
    const f = fixture({ publish: async (dir, record) => {
      if (fail) throw new Error("synthetic publication failure")
      await writeEmailSidecar(dir, record)
    } })
    const failed = await send(f, "POST", "/api/email/accounts", accountBody)
    expect(failed.status).toBe(502)
    expect(await failed.json()).toMatchObject({ error: { code: "email_publication_pending" } })
    const pending = (await (await f.app.request("/api/email")).json()) as EmailSettings
    expect(pending.accounts).toHaveLength(1)
    expect(pending.active).toBe(false)
    expect(pending.publication).toBe("pending")

    fail = false
    const published = (await (await f.app.request("/api/email")).json()) as EmailSettings
    expect(published.publication).toBe("published")
    expect(published.active).toBe(false)
    const { revision } = await f.store.load("u_owner")
    const statusDir = join(f.root.dir, "mcp-status")
    mkdirSync(statusDir, { recursive: true })
    const statusFile = join(statusDir, "status.json")
    writeFileSync(statusFile, JSON.stringify({ version: 1, revision: "wrong", ready: true, updatedAt: Date.now() }))
    expect(((await (await f.app.request("/api/email")).json()) as EmailSettings).active).toBe(false)
    writeFileSync(statusFile, JSON.stringify({ version: 1, revision, ready: true, updatedAt: Date.now() - 60_000 }))
    expect(((await (await f.app.request("/api/email")).json()) as EmailSettings).active).toBe(false)
    writeFileSync(statusFile, JSON.stringify({ version: 1, revision, ready: true, updatedAt: Date.now() }))
    const applied = (await (await f.app.request("/api/email")).json()) as EmailSettings
    expect(applied.publication).toBe("applied")
    expect(applied.active).toBe(true)
    const external = join(f.root.dir, "fake-status.json")
    writeFileSync(external, JSON.stringify({ version: 1, revision, ready: true, updatedAt: Date.now() }))
    unlinkSync(statusFile)
    symlinkSync(external, statusFile)
    expect(((await (await f.app.request("/api/email")).json()) as EmailSettings).active).toBe(false)
  })

  it("answers fixed errors for an invalid body and an unknown mailbox", async () => {
    const f = fixture()
    const invalid = await send(f, "POST", "/api/email/accounts", {
      ...accountBody,
      password: undefined,
    })
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ error: { code: "email_invalid" } })

    expect((await send(f, "POST", "/api/email/accounts", "not-an-object")).status).toBe(400)
    expect((await send(f, "PATCH", "/api/email/accounts/mail_ffffffffffffffff", { label: "x" })).status).toBe(404)
    expect((await send(f, "PATCH", "/api/email/accounts/nope", { label: "x" })).status).toBe(404)
    expect((await send(f, "DELETE", `/api/email/accounts/mail_${"0".repeat(16)}`)).status).toBe(404)
  })

  it("persists the sender policy and validates it", async () => {
    const f = fixture()
    const policy = { ...EMAIL_SENDER_POLICY_DEFAULT, allow: ["friend@example.com"], allowSelf: true }
    const response = await send(f, "PUT", "/api/email/policy", policy)
    expect(response.status).toBe(200)
    const saved = (await (await f.app.request("/api/email")).json()) as EmailSettings
    expect(saved.policy).toEqual(policy)

    const bad = await send(f, "PUT", "/api/email/policy", { ...policy, allow: ["x".repeat(400)] })
    expect(bad.status).toBe(400)
  })

  it("answers the injected probe result, never an upstream message", async () => {
    const answers: EmailTestResult[] = [{ ok: false, code: "smtp_auth" }]
    const f = fixture({ probe: async () => answers[0] as EmailTestResult })
    const { account } = await create(f)
    const response = await send(f, "POST", `/api/email/accounts/${account.id}/test`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: false, code: "smtp_auth" })
    expect((await send(f, "POST", "/api/email/accounts/mail_ffffffffffffffff/test")).status).toBe(404)
  })

  it("throttles mutations per address with Retry-After", async () => {
    const f = fixture({ limit: 1 })
    await create(f)
    const second = await send(f, "POST", "/api/email/accounts", accountBody)
    expect(second.status).toBe(429)
    expect(Number(second.headers.get("retry-after"))).toBeGreaterThan(0)
  })

  it("isolates principals and feeds the sidecar only from the owner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openchat-email-owner-"))
    dirs.push(dir)
    const mcpDir = join(dir, "mcp")
    const shared = new EmailStore({ dir, key: Buffer.from(KEY, "base64") })
    // Both apps share one store directory; only the principal differs.
    const build = (principal: string) => {
      const app = new Hono<AppEnv>()
      app.use("*", async (c, next) => {
        c.set("user", principal)
        await next()
      })
      registerEmailRoutes(app, {
        config: makeConfig({ EMAIL_DATA_DIR: dir, EMAIL_SECRET_KEY: KEY }),
        ownerPrincipal: "u_owner",
        store: shared,
        probe: async () => ({ ok: true, code: "ok" }),
      })
      return app
    }
    const ownerApp = build("u_owner")
    const otherApp = build("u_other")
    const post = (app: Hono<AppEnv>, body: unknown) =>
      app.request("/api/email/accounts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })

    expect((await post(otherApp, accountBody)).status).toBe(201)
    const otherView = (await (await otherApp.request("/api/email")).json()) as EmailSettings
    const ownerView = (await (await ownerApp.request("/api/email")).json()) as EmailSettings
    expect(otherView.accounts).toHaveLength(1)
    expect(otherView.active).toBe(false)
    expect(ownerView.accounts).toHaveLength(0)
    // Boot wrote the empty deny-by-default config; a non-owner's save must not
    // replace the sidecar's active configuration.
    const boot = JSON.parse(readFileSync(join(mcpDir, "revision.json"), "utf8")) as {
      config: { accounts: Record<string, unknown> }
    }
    expect(boot.config.accounts).toEqual({})

    expect((await post(ownerApp, accountBody)).status).toBe(201)
    expect(existsSync(join(mcpDir, "revision.json"))).toBe(true)
    const rendered = JSON.parse(readFileSync(join(mcpDir, "revision.json"), "utf8")) as {
      config: { accounts: Record<string, unknown> }
    }
    expect(Object.keys(rendered.config.accounts)).toHaveLength(1)
    expect(statSync(join(mcpDir, "revision.json")).mode & 0o777).toBe(0o600)
  })

  it("is absent without a key and unauthenticated on the real app", async () => {
    const off = makeServer()
    // Authenticated: the surface is truly absent, not merely guarded.
    expect((await off.app.request("/api/email", { headers: { cookie: await login(off) } })).status).toBe(404)

    const dir = mkdtempSync(join(tmpdir(), "openchat-email-app-"))
    dirs.push(dir)
    const on = makeServer({ env: { EMAIL_DATA_DIR: dir, EMAIL_SECRET_KEY: KEY } })
    const response = await on.app.request("/api/email")
    expect(response.status).toBe(401)
    expect(await json(response)).toMatchObject({ error: { code: expect.any(String) } })
    const owner = await on.app.request("/api/email", { headers: { cookie: await login(on) } })
    expect(owner.status).toBe(200)
    expect(((await owner.json()) as EmailSettings).active).toBe(false)
  })
})
