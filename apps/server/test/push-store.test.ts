import { statSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { createPushStore, PUSH_STORE_FILE } from "../src/push-store"
import type { PushSubscriptionInput } from "@openchat/contracts"

const dirs: string[] = []
async function directory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-push-store-"))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function subscription(endpoint: string): PushSubscriptionInput {
  return { endpoint, keys: { p256dh: "p256dh-value", auth: "auth-value" } }
}

describe("push subscription store", () => {
  it("writes a 0600 atomic JSON record and dedupes by user + endpoint", async () => {
    const dir = await directory()
    let clock = 1_700_000_000_000
    const store = createPushStore({ dir, now: () => new Date(clock) })
    const first = store.upsert("owner", subscription("https://push.test/a"))
    clock += 1000
    store.upsert("owner", subscription("https://push.test/a"))
    store.upsert("owner", subscription("https://push.test/b"))
    store.upsert("other", subscription("https://push.test/a"))

    expect(store.list("owner")).toHaveLength(2)
    expect(store.all()).toHaveLength(3)
    const stored = JSON.parse(await readFile(join(dir, PUSH_STORE_FILE), "utf8")) as {
      subscriptions: Array<{ userId: string; createdAt: string; updatedAt: string }>
    }
    expect(stored.subscriptions).toHaveLength(3)
    expect(stored.subscriptions[0]).toMatchObject({ userId: "owner" })
    expect(stored.subscriptions[0]?.createdAt).toBe(new Date(1_700_000_000_000).toISOString())
    expect(stored.subscriptions[0]?.updatedAt).toBe(stored.subscriptions[0]?.createdAt)
    if (process.platform !== "win32") {
      expect(statSync(join(dir, PUSH_STORE_FILE)).mode & 0o777).toBe(0o600)
    }
  })

  it("updates keys on a repeated endpoint without adding a row", async () => {
    const dir = await directory()
    const store = createPushStore({ dir })
    store.upsert("owner", subscription("https://push.test/a"))
    const changed = store.upsert("owner", {
      endpoint: "https://push.test/a",
      keys: { p256dh: "new-p256dh", auth: "new-auth" },
    })
    expect(store.list("owner")).toHaveLength(1)
    expect(changed.keys).toEqual({ p256dh: "new-p256dh", auth: "new-auth" })
  })

  it("removes only the requested user's endpoint", async () => {
    const dir = await directory()
    const store = createPushStore({ dir })
    store.upsert("owner", subscription("https://push.test/a"))
    store.upsert("other", subscription("https://push.test/a"))
    expect(store.remove("owner", "https://push.test/a")).toBe(true)
    expect(store.remove("owner", "https://push.test/a")).toBe(false)
    expect(store.list("owner")).toEqual([])
    expect(store.list("other")).toHaveLength(1)
  })

  it("bounds devices per user by evicting the oldest", async () => {
    const dir = await directory()
    const store = createPushStore({ dir, maxPerUser: 2 })
    store.upsert("owner", subscription("https://push.test/1"))
    store.upsert("owner", subscription("https://push.test/2"))
    store.upsert("owner", subscription("https://push.test/3"))
    expect(store.list("owner").map((row) => row.endpoint)).toEqual([
      "https://push.test/2",
      "https://push.test/3",
    ])
  })

  it("persists default and explicit category preferences per user", async () => {
    const dir = await directory()
    const store = createPushStore({ dir })
    expect(store.getPreferences("owner")).toEqual({
      enabled: false, turns: true, automations: true, permissions: true,
    })
    store.setPreferences("owner", {
      enabled: true, turns: false, automations: true, permissions: false,
    })
    expect(store.getPreferences("owner")).toEqual({
      enabled: true, turns: false, automations: true, permissions: false,
    })
    expect(store.getPreferences("other").enabled).toBe(false)
    const reloaded = createPushStore({ dir })
    expect(reloaded.getPreferences("owner").turns).toBe(false)
  })

  it("starts empty on a corrupt file and recovers on the next write", async () => {
    const dir = await directory()
    await writeFile(join(dir, PUSH_STORE_FILE), "not json")
    const store = createPushStore({ dir })
    expect(store.all()).toEqual([])
    store.upsert("owner", subscription("https://push.test/a"))
    expect(createPushStore({ dir }).all()).toHaveLength(1)
  })
})
