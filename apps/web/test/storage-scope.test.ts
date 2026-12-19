import { beforeEach, describe, expect, it } from "vitest"
import {
  migrateLegacyStorage,
  scopedKey,
  scopedStorage,
  setStorageScope,
} from "../src/storage/scope"

beforeEach(() => {
  window.localStorage.clear()
  setStorageScope(null)
})

describe("per-account browser storage (#94)", () => {
  it("keeps the plain key while signed out", () => {
    expect(scopedKey("openchat.theme")).toBe("openchat.theme")
    scopedStorage.setItem("openchat.theme", "dark")
    expect(window.localStorage.getItem("openchat.theme")).toBe("dark")
  })

  it("namespaces reads and writes per account", () => {
    setStorageScope("a@example.com")
    scopedStorage.setItem("openchat.theme", "dark")
    expect(window.localStorage.getItem("openchat.user:a@example.com:openchat.theme")).toBe("dark")

    setStorageScope("b@example.com")
    expect(scopedStorage.getItem("openchat.theme")).toBeNull()
    scopedStorage.setItem("openchat.theme", "light")

    setStorageScope("a@example.com")
    expect(scopedStorage.getItem("openchat.theme")).toBe("dark")
  })

  it("never lets clear() or enumeration reach another account", () => {
    setStorageScope("a@example.com")
    scopedStorage.setItem("k", "a")
    setStorageScope("b@example.com")
    scopedStorage.setItem("k", "b")
    scopedStorage.setItem("only-b", "b")

    expect(scopedStorage.length).toBe(2)
    expect([scopedStorage.key(0), scopedStorage.key(1)].sort()).toEqual(["k", "only-b"])
    scopedStorage.clear()

    expect(scopedStorage.length).toBe(0)
    setStorageScope("a@example.com")
    expect(scopedStorage.getItem("k")).toBe("a")
  })

  it("migrates the legacy keys once into the admin namespace", () => {
    window.localStorage.setItem("openchat.theme", "dark")
    window.localStorage.setItem("openchat.surface", "code")
    window.localStorage.setItem("openchat.lastUser", "admin@example.com")
    setStorageScope("admin@example.com")

    migrateLegacyStorage()
    expect(window.localStorage.getItem("openchat.theme")).toBeNull()
    expect(scopedStorage.getItem("openchat.theme")).toBe("dark")
    expect(scopedStorage.getItem("openchat.surface")).toBe("code")
    // The login prefill is device state, never account data.
    expect(window.localStorage.getItem("openchat.lastUser")).toBe("admin@example.com")

    // The marker stops a second sweep from overwriting the admin's values.
    window.localStorage.setItem("openchat.theme", "light")
    migrateLegacyStorage()
    expect(scopedStorage.getItem("openchat.theme")).toBe("dark")
    expect(window.localStorage.getItem("openchat.theme")).toBe("light")
  })

  it("does nothing without a scope", () => {
    window.localStorage.setItem("openchat.theme", "dark")
    migrateLegacyStorage()
    expect(window.localStorage.getItem("openchat.theme")).toBe("dark")
  })
})
