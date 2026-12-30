import { afterEach, expect, it, vi } from "vitest"
import { translate } from "../src/i18n"
import { bootNative } from "../src/rune/boot"
import type { RuneBridgeHost } from "../src/rune/bridge-host"
import { setStorageScope } from "../src/storage/scope"

const key = Symbol.for("openchat.rune.bridge.host")
const globals = globalThis as unknown as Record<symbol, RuneBridgeHost>

afterEach(() => {
  delete globals[key]
  setStorageScope(null)
  localStorage.clear()
  document.documentElement.lang = "en"
  document.title = "OpenChat"
})

it("seeds before loading and mounts once, including concurrent and late callers", async () => {
  localStorage.setItem("openchat.lastUser", "alice")
  localStorage.setItem("openchat.user:alice:openchat.theme", "light")
  localStorage.setItem("openchat.user:alice:openchat.locale", "de")
  const root = document.createElement("div")
  const mountOpenchatApp = vi.fn()
  const init = vi.fn(async () => {
    expect(mountOpenchatApp).not.toHaveBeenCalled()
    expect(root.childElementCount).toBe(0)
  })
  const load = vi.fn(async () => {
    expect(globals[key]?.storage.getItem("openchat.theme")).toBe("light")
    expect(document.documentElement.dataset.theme).toBe("openchat-light")
    expect(document.documentElement.lang).toBe("de")
    expect(document.title).toBe(translate("de", "app.loading"))
    return { default: init, mountOpenchatApp }
  })
  await Promise.all([bootNative(root, load), bootNative(root, load)])
  await bootNative(root, load)
  expect(load).toHaveBeenCalledOnce()
  expect(init).toHaveBeenCalledOnce()
  expect(mountOpenchatApp).toHaveBeenCalledOnce()
  globals[key]?.authScope?.("bob", false, false)
  expect(localStorage.getItem("openchat.lastUser")).toBe("bob")
  expect(globals[key]?.storage.getItem("openchat.theme")).toBeNull()
})

it("shows only a localized alert and retry on wasm failure", async () => {
  localStorage.setItem("openchat.lastUser", "alice")
  localStorage.setItem("openchat.user:alice:openchat.locale", "de")
  const root = document.createElement("div")
  const mountOpenchatApp = vi.fn()
  await bootNative(root, async () => ({
    default: () => Promise.reject(new Error("unsupported")),
    mountOpenchatApp,
  }))
  expect(mountOpenchatApp).not.toHaveBeenCalled()
  expect(document.title).toBe(translate("de", "auth.bootFailed"))
  expect(root.querySelectorAll("[role=alert], [role=status]")).toHaveLength(1)
  expect(root.querySelector("[role=alert]")?.textContent).toBe(translate("de", "auth.bootFailed"))
  expect(root.querySelector("button")?.textContent).toBe(translate("de", "auth.retry"))
})
