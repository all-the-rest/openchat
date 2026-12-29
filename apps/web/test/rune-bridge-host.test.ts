import { afterEach, describe, expect, it, vi } from "vitest"
import { api } from "../src/api/client"
import { createScopedStorage, setStorageScope } from "../src/storage/scope"
import {
  installRuneBridgeHost,
  registerRuneDictationAdapter,
  registerRuneIframeSlot,
  registerRunePushAdapter,
} from "../src/rune/bridge-host"

const KEY = "openchat.rune.bridge.test.preference"
const backing = window.localStorage
const ARTIFACT_ID = "a".repeat(64)
const SIGNATURE = "s".repeat(43)
const ARTIFACT_URL = `https://artifacts.example.test/a/${ARTIFACT_ID}?exp=1763488800&sig=${SIGNATURE}`

afterEach(() => {
  setStorageScope(null)
  backing.removeItem(KEY)
  backing.removeItem(`openchat.user:alice:${KEY}`)
  backing.removeItem(`openchat.user:bob:${KEY}`)
})

describe("Rune plain-JS bridge host", () => {
  it("corrects the last-user hint without moving drafts between accounts", () => {
    const host = installRuneBridgeHost({})
    const draft = "openchat.rune.draft.alice:s1"
    try {
      backing.setItem("openchat.lastUser", "alice")
      host.authHint?.()
      host.storage.setItem(draft, "private")
      host.authScope?.("bob", false, false)
      expect(host.storage.getItem(draft)).toBeNull()
      expect(backing.getItem("openchat.lastUser")).toBe("bob")
      host.authScope?.(undefined, false, false)
      expect(backing.getItem("openchat.lastUser")).toBeNull()
      expect(host.storage.getItem(draft)).toBeNull()
      host.authScope?.("alice", false, false)
      expect(host.storage.getItem(draft)).toBe("private")
    } finally {
      backing.removeItem("openchat.lastUser")
      backing.removeItem(`openchat.user:alice:${draft}`)
    }
  })

  it("shares the export lock across scopes but not hosts", async () => {
    const list = vi.spyOn(api, "listSessions").mockResolvedValue([])
    try {
      const first = installRuneBridgeHost({})
      const second = installRuneBridgeHost({})
      const session = { scope: "session", sessionID: "s1" } as const
      const pending = first.exportData({ scope: "all" }, "de")
      const busy = first.exportData(session, "en")
      expect(list).toHaveBeenCalledTimes(1)
      const independent = second.exportData(session, "en")
      expect(list).toHaveBeenCalledTimes(2)
      expect(await Promise.all([pending, busy, independent])).toEqual(["error", "error", "error"])
      // @ts-expect-error Reject invalid locales even from untyped callers.
      expect(await first.exportData(session, "fr")).toBe("error")
      expect(list).toHaveBeenCalledTimes(2)
    } finally {
      list.mockRestore()
    }
  })

  it("installs one invite service per host and validates closed intents", async () => {
    const create = vi
      .spyOn(api, "createInvite")
      .mockResolvedValue({ token: "test-token", expiresAt: "2026-12-20T00:00:00.000Z" })
    const writeText = vi.fn(async (_text: string) => undefined)
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    })
    try {
      const root = {}
      const host = installRuneBridgeHost(root, createScopedStorage(() => backing))
      // Generation 0 is valid; the revealed URL stays in the host overlay.
      await expect(host.inviteCreate(0, "en")).resolves.toBe("created")
      expect(create).toHaveBeenCalledTimes(1)
      const inputs = Array.from(
        document.querySelectorAll<HTMLInputElement>('[data-testid="invite-url"]'),
      )
      expect(inputs.some((input) => input.value.includes("#token=test-token"))).toBe(true)
      await expect(host.inviteCopy(0)).resolves.toBe("copied")
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText.mock.calls[0]?.[0]).toContain("#token=test-token")
      await expect(host.inviteDismiss(0)).resolves.toBe("no-invite")
      await expect(host.inviteCopy(0)).resolves.toBe("no-invite")
      // Malformed generation/locale are failure variants without a service call.
      // @ts-expect-error Reject invalid locales even from untyped callers.
      await expect(host.inviteCreate(1, "fr")).resolves.toBe("create-failed")
      await expect(host.inviteCreate(-1, "en")).resolves.toBe("create-failed")
      await expect(host.inviteCreate(1.5, "de")).resolves.toBe("create-failed")
      // @ts-expect-error Reject non-number generations even from untyped callers.
      await expect(host.inviteCreate("1", "en")).resolves.toBe("create-failed")
      await expect(host.inviteCopy(-1)).resolves.toBe("copy-failed")
      await expect(host.inviteDismiss(-1)).resolves.toBe("no-invite")
      expect(create).toHaveBeenCalledTimes(1)
      // A second host owns an independent service: nothing was ever created there.
      const other = installRuneBridgeHost({}, createScopedStorage(() => backing))
      await expect(other.inviteCopy(0)).resolves.toBe("no-invite")
      expect(create).toHaveBeenCalledTimes(1)
    } finally {
      create.mockRestore()
      if (clipboard) {
        Object.defineProperty(navigator, "clipboard", clipboard)
      } else {
        Reflect.deleteProperty(navigator, "clipboard")
      }
    }
  })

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

  it("scopes the default host storage exactly once for plain Rune keys", () => {
    // The full-app Rune Models screen reads/writes the plain completion key
    // through this default storage; the account prefix must apply once.
    const root = {}
    const host = installRuneBridgeHost(root)
    const plain = "openchat.completion"
    const scoped = `openchat.user:alice:${plain}`

    setStorageScope("alice")
    host.storage.setItem(plain, '{"model":"m1"}')
    expect(backing.getItem(scoped)).toBe('{"model":"m1"}')
    expect(backing.getItem(`openchat.user:alice:${scoped}`)).toBeNull()
    expect(host.storage.getItem(plain)).toBe('{"model":"m1"}')

    backing.removeItem(scoped)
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

  it("routes the artifact id to the TS sink for a second signed-URL check", () => {
    const root = {}
    const host = installRuneBridgeHost(root, createScopedStorage(() => backing))
    const slot = document.createElement("div")
    const unregister = registerRuneIframeSlot(root, "proof", slot)

    host.mountIframe?.({
      url: ARTIFACT_URL,
      artifactId: ARTIFACT_ID,
      allowedOrigin: "https://artifacts.example.test",
      slotId: "proof",
      title: "Artifact preview",
    })
    expect((slot.firstElementChild as HTMLIFrameElement).src).toBe(
      ARTIFACT_URL,
    )
    for (const request of [
      {
        url: `https://evil.example.test/a/${ARTIFACT_ID}?exp=1763488800&sig=${SIGNATURE}`,
        artifactId: ARTIFACT_ID,
      },
      {
        url: `https://artifacts.example.test/item?exp=1763488800&sig=${SIGNATURE}`,
        artifactId: ARTIFACT_ID,
      },
      { url: ARTIFACT_URL, artifactId: "b".repeat(64) },
      { url: ARTIFACT_URL, artifactId: "" },
    ]) {
      expect(() =>
        host.mountIframe?.({
          ...request,
          allowedOrigin: "https://artifacts.example.test",
          slotId: "proof",
          title: "Artifact preview",
        }),
      ).toThrow(TypeError)
      expect(slot.children).toHaveLength(0)
    }
    unregister()
  })
})
