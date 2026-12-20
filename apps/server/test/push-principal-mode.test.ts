import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createPushStore } from "../src/push-store"
import { basicHeader, json, login, makeServer, testAccountStore } from "./helpers"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const subscription = {
  endpoint: "https://push.test/merged",
  keys: { p256dh: "p256dh-value", auth: "auth-value" },
}

async function pushStore(): Promise<ReturnType<typeof createPushStore>> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-push-principal-"))
  dirs.push(dir)
  return createPushStore({ dir })
}

interface Send {
  userId: string
}

/** Triggers the fake event stream and waits until the notifier delivered. */
async function trigger(
  server: ReturnType<typeof makeServer>,
  headers: Record<string, string>,
  remoteAddress?: string,
): Promise<Send[]> {
  const peer = remoteAddress ? { remoteAddress } : undefined
  const response = await server.app.request(
    "/api/__fake/push-trigger",
    {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ kind: "turn.finished" }),
    },
    peer,
  )
  expect(response.status).toBe(200)
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const body = await json<{ sends: Send[] }>(
      await server.app.request("/api/__fake/push-sends", { headers }, peer),
    )
    if (body.sends.length > 0) return body.sends
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return []
}

describe("push principal in each auth mode", () => {
  it("delivers as OPENCHAT_USER in Basic mode, despite a wired merge", async () => {
    // Basic mode is the documented rollback: it authenticates as the legacy
    // principal, so the notifier must not suppress it there.
    const store = await pushStore()
    store.upsert("owner", subscription)
    store.setPreferences("owner", {
      enabled: true, turns: true, automations: true, permissions: true,
    })
    const server = makeServer({
      env: { AUTH_MODE: "basic" },
      principalMerge: true,
      pushStore: store,
    })
    const headers = { authorization: basicHeader() }

    expect((await trigger(server, headers)).map((send) => send.userId)).toEqual(["owner"])
  })

  it("delivers as the account id in session mode, once per endpoint", async () => {
    const store = await pushStore()
    const server = makeServer({ principalMerge: true, pushStore: store })
    const target = server.accounts.users()[0]?.id ?? ""
    for (const user of ["owner", target]) {
      store.upsert(user, subscription)
      store.setPreferences(user, {
        enabled: true, turns: true, automations: true, permissions: true,
      })
    }
    const cookie = await login(server)

    const sends = await trigger(server, { cookie })
    expect(sends.map((send) => send.userId)).toEqual([target])
  })

  it("delivers as the account id in header mode, once per endpoint", async () => {
    // Header mode authenticates an account like session mode; the merge must
    // apply there too, or a device would be notified twice (account + legacy).
    const store = await pushStore()
    const server = makeServer({
      env: {
        AUTH_MODE: "header",
        AUTH_HEADER_TRUSTED_PROXY: "172.18.0.7/32",
        AUTHENTIK_END_SESSION_URL: "https://auth.example.com/logout",
      },
      accountStore: testAccountStore({ externalId: "uid-owner" }),
      principalMerge: true,
      pushStore: store,
    })
    const target = server.accounts.users()[0]?.id ?? ""
    for (const user of ["owner", target]) {
      store.upsert(user, subscription)
      store.setPreferences(user, {
        enabled: true, turns: true, automations: true, permissions: true,
      })
    }

    const sends = await trigger(server, { "x-authentik-uid": "uid-owner" }, "172.18.0.7")
    expect(sends.map((send) => send.userId)).toEqual([target])
  })
})
