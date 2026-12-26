import { afterEach, describe, expect, it } from "vitest"
import { createScopedStorage, setStorageScope } from "../src/storage/scope"
import {
  installRuneBridgeHost,
  registerRuneDictationAdapter,
  registerRuneIframeSlot,
  registerRunePushAdapter,
} from "../src/rune/bridge-host"

const KEY = "openchat.rune.bridge.test.preference"
const backing = window.localStorage

afterEach(() => {
  setStorageScope(null)
  backing.removeItem(KEY)
  backing.removeItem(`openchat.user:alice:${KEY}`)
  backing.removeItem(`openchat.user:bob:${KEY}`)
})

describe("Rune plain-JS bridge host", () => {
  it("keeps React-only mounts usable when no Rune host is installed", () => {
    const root = {}
    expect(() => registerRunePushAdapter(root, () => undefined)()).not.toThrow()
    expect(() =>
      registerRuneDictationAdapter(root, {
        start: () => undefined,
        stop: () => undefined,
      })(),
    ).not.toThrow()
  })

  it("uses the current account namespace and preserves raw scalar preferences", () => {
    const root = {}
    const storage = createScopedStorage(() => backing)
    const host = installRuneBridgeHost(root, storage)

    setStorageScope(null)
    host.storage.setItem(KEY, "en")
    expect(backing.getItem(KEY)).toBe("en")
    expect(host.storage.getItem(KEY)).toBe("en")

    setStorageScope("alice")
    host.storage.setItem(KEY, "de")
    expect(backing.getItem(`openchat.user:alice:${KEY}`)).toBe("de")
    expect(host.storage.getItem(KEY)).toBe("de")

    setStorageScope("bob")
    expect(host.storage.getItem(KEY)).toBeNull()
    host.storage.setItem(KEY, "dark")
    expect(backing.getItem(`openchat.user:bob:${KEY}`)).toBe("dark")
    expect(backing.getItem(KEY)).toBe("en")
  })

  it("runs an installed React-owned push action and returns no payload", async () => {
    const root = {}
    const host = installRuneBridgeHost(root, createScopedStorage(() => backing))
    let called = false
    const unregister = registerRunePushAdapter(root, () => {
      called = true
    })

    await expect(host.pushSubscribe?.()).resolves.toEqual({ supported: true, accepted: true })
    expect(called).toBe(true)
    unregister()
    await expect(host.pushSubscribe?.()).resolves.toEqual({ supported: false, accepted: false })
  })

  it("delegates dictation through the React controller and fails closed on errors", async () => {
    const root = {}
    const host = installRuneBridgeHost(root, createScopedStorage(() => backing))
    let started = false
    let stopped = false
    const unregister = registerRuneDictationAdapter(root, {
      start: () => {
        started = true
      },
      stop: () => {
        stopped = true
        throw new Error("private controller detail")
      },
    })

    await expect(host.dictationStart?.()).resolves.toEqual({
      supported: true,
      accepted: true,
    })
    await expect(host.dictationStop?.()).resolves.toEqual({
      supported: true,
      accepted: false,
    })
    expect(started).toBe(true)
    expect(stopped).toBe(true)
    unregister()
    await expect(host.dictationStart?.()).resolves.toEqual({
      supported: false,
      accepted: false,
    })
  })

  it("routes iframe mounts to the TS sink for a second exact-origin check", () => {
    const root = {}
    const host = installRuneBridgeHost(root, createScopedStorage(() => backing))
    const slot = document.createElement("div")
    const unregister = registerRuneIframeSlot(root, "proof", slot)

    host.mountIframe?.({
      url: "https://artifacts.example.test/view",
      allowedOrigin: "https://artifacts.example.test",
      slotId: "proof",
      title: "Artifact preview",
    })
    expect((slot.firstElementChild as HTMLIFrameElement).src).toBe(
      "https://artifacts.example.test/view",
    )
    expect(() =>
      host.mountIframe?.({
        url: "https://evil.example.test/view",
        allowedOrigin: "https://artifacts.example.test",
        slotId: "proof",
        title: "Artifact preview",
      }),
    ).toThrow(TypeError)
    expect(slot.children).toHaveLength(0)
    unregister()
  })
})
