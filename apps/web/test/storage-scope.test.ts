import { beforeEach, describe, expect, it } from "vitest"
import {
  migrateLegacyStorage,
  renameStorageScope,
  scopedKey,
  scopedStorage,
  setStorageScope,
} from "../src/storage/scope"

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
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

  it("moves a renamed account's namespace instead of orphaning it", () => {
    setStorageScope("old@example.com")
    scopedStorage.setItem("openchat.theme", "dark")
    scopedStorage.setItem("openchat.draft.ses_1", "hello")
    window.sessionStorage.setItem(
      "openchat.user:old@example.com:openchat.draft.ses_2",
      "tab only",
    )
    setStorageScope("other@example.com")
    scopedStorage.setItem("openchat.theme", "light")
    window.localStorage.setItem("openchat.lastUser", "old@example.com")

    renameStorageScope("old@example.com", "new@example.com")

    // Another account's namespace is untouched, including the live one.
    expect(scopedKey("openchat.theme")).toBe("openchat.user:other@example.com:openchat.theme")
    expect(scopedStorage.getItem("openchat.theme")).toBe("light")
    // The device prefill follows the rename so the next first paint reads it.
    expect(window.localStorage.getItem("openchat.lastUser")).toBe("new@example.com")
    expect(
      Object.keys(window.localStorage).some((key) =>
        key.startsWith("openchat.user:old@example.com:"),
      ),
    ).toBe(false)

    setStorageScope("new@example.com")
    expect(scopedStorage.getItem("openchat.theme")).toBe("dark")
    expect(scopedStorage.getItem("openchat.draft.ses_1")).toBe("hello")
    // The sessionStorage draft fallback moves with the same rename.
    expect(window.sessionStorage.getItem("openchat.user:new@example.com:openchat.draft.ses_2"))
      .toBe("tab only")
    setStorageScope(null)
  })

  it("keeps the destination value on a rename collision", () => {
    window.localStorage.setItem("openchat.user:old@example.com:k", "old")
    window.localStorage.setItem("openchat.user:new@example.com:k", "new")

    renameStorageScope("old@example.com", "new@example.com")

    // The destination was written after the rename and is newer: never lose it.
    expect(window.localStorage.getItem("openchat.user:new@example.com:k")).toBe("new")
    expect(window.localStorage.getItem("openchat.user:old@example.com:k")).toBeNull()
  })

  it("follows the rename in the live scope only for that account", () => {
    setStorageScope("old@example.com")
    renameStorageScope("old@example.com", "new@example.com")
    expect(scopedKey("k")).toBe("openchat.user:new@example.com:k")

    setStorageScope("other@example.com")
    renameStorageScope("old@example.com", "third@example.com")
    expect(scopedKey("k")).toBe("openchat.user:other@example.com:k")
    setStorageScope(null)
  })

  it("ignores an unchanged or empty rename", () => {
    window.localStorage.setItem("openchat.user:same@example.com:k", "v")
    renameStorageScope("same@example.com", "same@example.com")
    renameStorageScope("", "new@example.com")
    renameStorageScope("same@example.com", "")
    expect(window.localStorage.getItem("openchat.user:same@example.com:k")).toBe("v")
  })
})
