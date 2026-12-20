import { describe, expect, it, vi } from "vitest"
import type { PushBrowser, PushApi } from "../src/push/client"
import { clearPushSubscription, loadPushState, urlBase64ToUint8Array } from "../src/push/client"

const PREFERENCES = { enabled: false, turns: true, automations: true, permissions: true }

function api(overrides: Partial<PushApi> = {}): PushApi {
  return {
    vapidPublicKey: async () => ({ publicKey: "test-key" }),
    subscribePush: async () => ({ ok: true }),
    unsubscribePush: async () => ({ ok: true }),
    pushPreferences: async () => PREFERENCES,
    setPushPreferences: async (value) => value,
    ...overrides,
  }
}

function browser(overrides: Partial<PushBrowser> = {}): PushBrowser {
  return {
    supported: () => true,
    permission: () => "default",
    requestPermission: async () => "granted",
    subscribe: async () => ({
      endpoint: "https://push.test/a",
      keys: { p256dh: "p", auth: "a" },
    }),
    currentEndpoint: async () => null,
    unsubscribe: async () => true,
    ...overrides,
  }
}

describe("push client helpers", () => {
  it("decodes an unpadded base64url VAPID key", () => {
    expect([...urlBase64ToUint8Array("AAECAw")]).toEqual([0, 1, 2, 3])
    expect([...urlBase64ToUint8Array("____")]).toHaveLength(3)
  })

  it("reads public key, permission and preferences without prompting", async () => {
    const requestPermission = vi.fn()
    const state = await loadPushState(api(), browser({ requestPermission }))
    expect(state).toEqual({
      supported: true,
      permission: "default",
      publicKey: "test-key",
      preferences: PREFERENCES,
    })
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it("degrades gracefully when the host has no key or preferences fail", async () => {
    const state = await loadPushState(api({
      vapidPublicKey: async () => ({ publicKey: "" }),
      pushPreferences: async () => { throw new Error("offline") },
    }), browser())
    expect(state.publicKey).toBe("")
    expect(state.preferences).toBeNull()
  })

  it("reports unsupported browsers without calling browser permission APIs", async () => {
    const permission = vi.fn()
    const state = await loadPushState(api(), browser({ supported: () => false, permission }))
    expect(state.supported).toBe(false)
    expect(permission).not.toHaveBeenCalled()
  })

  it("drops the subscription on sign-out", async () => {
    const unsubscribePush = vi.fn(async () => ({}))
    const unsubscribe = vi.fn(async () => true)
    await clearPushSubscription(
      api({ unsubscribePush }),
      browser({ currentEndpoint: async () => "https://push.test/a", unsubscribe }),
    )
    expect(unsubscribePush).toHaveBeenCalledWith("https://push.test/a")
    expect(unsubscribe).toHaveBeenCalledWith("https://push.test/a", expect.any(Function))
  })

  it("gives push cleanup a deadline instead of blocking sign-out", async () => {
    // `navigator.serviceWorker.ready` can stay pending forever.
    const state = await clearPushSubscription(
      api(),
      browser({ currentEndpoint: () => new Promise<string | null>(() => {}) }),
      10,
    )
    expect(state).toBeUndefined()
  })

  it("never unsubscribes after the deadline", async () => {
    let release!: (endpoint: string) => void
    const unsubscribePush = vi.fn(async () => ({}))
    const unsubscribe = vi.fn(async () => true)
    await clearPushSubscription(
      api({ unsubscribePush }),
      browser({
        currentEndpoint: () => new Promise<string>((resolve) => {
          release = resolve
        }),
        unsubscribe,
      }),
      10,
    )
    // The worker becomes ready only after sign-out moved on.
    release("https://push.test/late")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(unsubscribePush).not.toHaveBeenCalled()
    expect(unsubscribe).not.toHaveBeenCalled()
  })

  it("passes the expiry into the browser unsubscribe", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const unsubscribe = vi.fn(async (_endpoint: string, cancelled?: () => boolean) => {
      await gate
      // The real implementation refuses when the cleanup has expired.
      return !cancelled?.()
    })
    await clearPushSubscription(
      api({ unsubscribePush: async () => ({}) }),
      browser({ currentEndpoint: async () => "https://push.test/a", unsubscribe }),
      10,
    )
    // The worker becomes ready after the deadline: the real unsubscribe checks
    // the same callback before touching the subscription.
    release()
    await expect(unsubscribe.mock.results[0]?.value).resolves.toBe(false)
  })
})
