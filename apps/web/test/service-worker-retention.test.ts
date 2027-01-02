import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"
import { describe, expect, it, vi } from "vitest"
import type { WorkerApi } from "./service-worker-types"

const SOURCE = readFileSync(join(dirname(dirname(fileURLToPath(import.meta.url))), "public", "sw.js"), "utf8")
const ORIGIN = "https://app.test"
const OLD = "openchat-shell-123456abcdef"
const ASSET = "/assets/route-oldAbc12.js"

function harness() {
  const cached = new Response("old chunk")
  Object.defineProperty(cached, "url", { value: ORIGIN + ASSET })
  const clients = vi.fn(async () => [{ id: "old" }, { id: "fresh" }])
  const claim = vi.fn(async () => undefined)
  const cacheDelete = vi.fn(async (_key: string) => true)
  const cacheMatch = vi.fn(async (request: Request, _options: { cacheName: string }) =>
    request.url === ORIGIN + ASSET ? cached : undefined)
  const cacheOpen = vi.fn(async () => { throw new Error("unexpected cache open") })
  const fetchMock = vi.fn(async () => new Response("network"))
  const scope = { location: { origin: ORIGIN }, clients: { matchAll: clients, claim }, addEventListener: () => undefined }
  runInNewContext(SOURCE, {
    self: scope, Request, Response, URL, fetch: fetchMock,
    caches: {
      keys: async () => [OLD, "unrelated", "openchat-shell-dev"],
      delete: cacheDelete, match: cacheMatch, open: cacheOpen,
    },
  })
  const api = (scope as unknown as { __openchatSW: WorkerApi }).__openchatSW
  function route(path: string) {
    let result: Promise<Response> | undefined
    api.handleFetch({ request: new Request(ORIGIN + path), respondWith: (response) => {
      result = Promise.resolve(response)
    } })
    return result
  }
  return { api, clients, claim, cacheDelete, cacheMatch, cacheOpen, fetchMock, route }
}

describe("service worker previous-version retention", () => {
  it("retains old chunks while clients exist and prunes at a client-free activation", async () => {
    const { api, clients, claim, cacheDelete, route, cacheMatch, cacheOpen, fetchMock } = harness()
    await api.activate()
    expect(cacheDelete).not.toHaveBeenCalled()
    expect(claim).toHaveBeenCalledTimes(1)
    expect(await (await route(ASSET)!).text()).toBe("old chunk")
    expect(cacheMatch).toHaveBeenCalledWith(expect.any(Request), { cacheName: OLD })
    expect(cacheOpen).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    clients.mockResolvedValueOnce([])
    await api.activate()
    expect(cacheDelete.mock.calls).toEqual([[OLD]])
  })

  it("keeps retention fail-safe and never consults old shells for mutable or API paths", async () => {
    const { api, clients, cacheDelete, route, cacheMatch, cacheOpen, fetchMock } = harness()
    clients.mockRejectedValueOnce(new Error("unavailable"))
    await api.activate()
    expect(cacheDelete).not.toHaveBeenCalled()
    expect(route(`${ASSET}?changed=1`)).toBeUndefined()
    expect(route("/pets/pet.png")).toBeUndefined()
    expect(await (await route("/api/assets/route-oldAbc12.js")!).text()).toBe("network")
    expect(cacheMatch).not.toHaveBeenCalled()
    expect(await (await route("/assets/new-AbCd1234.js")!).text()).toBe("network")
    expect(cacheMatch).toHaveBeenCalledTimes(1)
    expect(cacheOpen).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
