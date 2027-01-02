import { afterEach, describe, expect, it, vi } from "vitest"
import { downloadPublishedOutput } from "../src/api/published-outputs"

const network = vi.hoisted(() => ({ reportNetworkFailure: vi.fn(), reportNetworkSuccess: vi.fn() }))
vi.mock("../src/pwa/offline", () => network)

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe("published output download transport", () => {
  it("uses the authorized encoded same-origin path and forwards cancellation without falsely reporting offline", async () => {
    const controller = new AbortController()
    const failure = new DOMException("Aborted", "AbortError")
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(failure), { once: true })
    }))
    vi.stubGlobal("fetch", fetch)
    const result = downloadPublishedOutput("s id", "a".repeat(32), "42", controller.signal)
    controller.abort()
    await expect(result).rejects.toBe(failure)
    expect(fetch).toHaveBeenCalledWith(
      `/api/sessions/s%20id/published-outputs/${"a".repeat(32)}/download?before=42`,
      expect.objectContaining({ credentials: "same-origin", signal: controller.signal }),
    )
    expect(network.reportNetworkFailure).not.toHaveBeenCalled()
  })

  it("continues reporting genuine fetch failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")))
    await expect(downloadPublishedOutput("s", "a".repeat(32))).rejects.toThrow("offline")
    expect(network.reportNetworkFailure).toHaveBeenCalledOnce()
  })
})
