import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FakeBackend } from "@openchat/opencode"
import { afterEach, describe, expect, it } from "vitest"
import { createApp } from "../src/app"
import { createPushStore } from "../src/push-store"
import { FAKE_VAPID_PUBLIC_KEY } from "../src/push-routes"
import { json, login, makeConfig, testAccountStore } from "./helpers"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function server(mode: "fake" | "live" = "fake") {
  const dir = await mkdtemp(join(tmpdir(), "openchat-push-routes-"))
  dirs.push(dir)
  const config = makeConfig(mode === "fake" ? {} : {
    BACKEND_MODE: "live", OPENCODE_PASSWORD: "unused",
  })
  const backend = new FakeBackend({ workspace: config.WORKSPACE_DIR })
  const store = createPushStore({ dir })
  const accounts = testAccountStore()
  const app = createApp({ accountStore: accounts, config, backend, pushStore: store })
  const cookie = await login({ app, backend, config })
  return { app, store, cookie, user: accounts.users()[0]?.id ?? "" }
}

const subscription = {
  endpoint: "https://push.test/a",
  keys: { p256dh: "p256dh-value", auth: "auth-value" },
}

function auth(cookie: string): Record<string, string> {
  return { cookie, "content-type": "application/json" }
}

describe("push routes", () => {
  it("exposes a fake public key in fake mode and an empty one when unconfigured", async () => {
    const fake = await server("fake")
    expect(await json<{ publicKey: string }>(
      await fake.app.request("/api/push/vapid-public-key", { headers: { cookie: fake.cookie } }),
    )).toEqual({ publicKey: FAKE_VAPID_PUBLIC_KEY })
    const live = await server("live")
    expect(await json<{ publicKey: string }>(
      await live.app.request("/api/push/vapid-public-key", { headers: { cookie: live.cookie } }),
    )).toEqual({ publicKey: "" })
  })

  it("requires authentication for every push route", async () => {
    const { app } = await server()
    for (const path of ["/api/push/vapid-public-key", "/api/push/preferences"]) {
      expect((await app.request(path)).status).toBe(401)
    }
    expect((await app.request("/api/push/subscriptions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(subscription),
    })).status).toBe(401)
    expect((await app.request("/api/push/preferences", {
      method: "PUT", headers: { "content-type": "application/json" }, body: "{}",
    })).status).toBe(401)
  })

  it("accepts a valid subscription, dedupes it and deletes by endpoint", async () => {
    const { app, store, cookie, user } = await server()
    for (let i = 0; i < 2; i += 1) {
      const response = await app.request("/api/push/subscriptions", {
        method: "POST", headers: auth(cookie), body: JSON.stringify(subscription),
      })
      expect(response.status).toBe(201)
      expect(await json<{ ok: boolean; endpoint: string }>(response)).toEqual({
        ok: true, endpoint: subscription.endpoint,
      })
    }
    expect(store.all()).toHaveLength(1)
    expect(store.all()[0]).toMatchObject({ userId: user, endpoint: subscription.endpoint })

    const removed = await app.request("/api/push/subscriptions", {
      method: "DELETE", headers: auth(cookie), body: JSON.stringify({ endpoint: subscription.endpoint }),
    })
    expect(removed.status).toBe(200)
    expect(store.all()).toHaveLength(0)
  })

  it.each([
    { endpoint: "http://push.test/a", keys: subscription.keys },
    { endpoint: "https://push.test/a", keys: { p256dh: "bad value", auth: "ok" } },
    { endpoint: "https://push.test/a" },
    { endpoint: "https://push.test/a", keys: subscription.keys, extra: 1 },
    { endpoint: "https://user:pass@push.test/a", keys: subscription.keys },
  ])("rejects an invalid subscription %#", async (body) => {
    const { app, store, cookie } = await server()
    const response = await app.request("/api/push/subscriptions", {
      method: "POST", headers: auth(cookie), body: JSON.stringify(body),
    })
    expect(response.status).toBe(400)
    expect((await json<{ error: { code: string } }>(response)).error.code).toBe("invalid_request")
    expect(store.all()).toHaveLength(0)
  })

  it("rejects malformed JSON and refuses anonymous subscribe on a live host", async () => {
    const { app, cookie } = await server("live")
    const invalid = await app.request("/api/push/subscriptions", {
      method: "POST", headers: auth(cookie), body: "not json",
    })
    expect(invalid.status).toBe(400)
    const unsupported = await app.request("/api/push/subscriptions", {
      method: "POST", headers: auth(cookie), body: JSON.stringify(subscription),
    })
    expect(unsupported.status).toBe(501)
    expect((await json<{ error: { code: string } }>(unsupported)).error.code).toBe("unsupported")
  })

  it("reads and writes master and category preferences", async () => {
    const { app, store, cookie, user } = await server()
    expect(await json(await app.request("/api/push/preferences", { headers: { cookie } }))).toEqual({
      enabled: false, turns: true, automations: true, permissions: true,
    })
    const preferences = {
      enabled: true, turns: false, automations: true, permissions: false,
    }
    const written = await app.request("/api/push/preferences", {
      method: "PUT", headers: auth(cookie), body: JSON.stringify(preferences),
    })
    expect(written.status).toBe(200)
    expect(await json(written)).toEqual(preferences)
    expect(store.getPreferences(user)).toEqual(preferences)

    const partial = await app.request("/api/push/preferences", {
      method: "PUT", headers: auth(cookie), body: JSON.stringify({ enabled: true }),
    })
    expect(partial.status).toBe(400)
  })
})
