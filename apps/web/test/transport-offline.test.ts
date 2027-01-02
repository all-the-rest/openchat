import { afterEach, describe, expect, it, vi } from "vitest"
import { request } from "../src/api/transport"
import { getOfflineSnapshot, reportNetworkSuccess } from "../src/pwa/offline"

afterEach(() => {
  reportNetworkSuccess()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("transport offline detection", () => {
  it("does not report cancellation as lost connectivity, but reports a real network failure", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true)
    const abort = new AbortController()
    vi.stubGlobal("fetch", vi.fn().mockImplementation((_path: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })
      })))
    const pending = request("/api/models", { signal: abort.signal })
    abort.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    expect(getOfflineSnapshot()).toBe(false)
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Network unavailable")))
    await expect(request("/api/models")).rejects.toThrow("Network unavailable")
    expect(getOfflineSnapshot()).toBe(true)
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    await expect(request("/api/models")).resolves.toBeUndefined()
    expect(getOfflineSnapshot()).toBe(false)
  })
})
