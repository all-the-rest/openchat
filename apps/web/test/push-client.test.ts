import { describe, expect, it, vi } from "vitest"
import type { PushBrowser, PushApi } from "../src/push/client"
import { loadPushState, urlBase64ToUint8Array } from "../src/push/client"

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
})
