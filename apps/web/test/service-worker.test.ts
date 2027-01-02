import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import { describe, expect, it, vi } from "vitest"

const WEB_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const SOURCE = readFileSync(join(WEB_DIR, "public", "sw.js"), "utf8")
const ORIGIN = "https://app.test"

type Listener = (event: FakeEvent) => void

interface FakeEvent {
  request?: Request
  mode?: string
  data?: unknown
  notification?: { close(): void; data?: unknown }
  respondWith?: (result: Promise<Response> | Response) => void
  waitUntil?: (promise: Promise<unknown>) => void
}

interface WorkerApi {
  VERSION: string
  SHELL_CACHE: string
  PRECACHE: string[]
  isApi(url: URL): boolean
  isCacheable(request: Request, url: URL): boolean
  offlineApiResponse(): Response
  install(): Promise<void>
  activate(): Promise<void>
  handleFetch(event: FakeEvent): void
  titleFor(kind: string): string
  safeSameOriginPath(value: unknown): string
  readPushData(event: FakeEvent): unknown
  handlePush(event: FakeEvent): void
  focusOrOpen(path: string): Promise<unknown>
  handleNotificationClick(event: FakeEvent): void
  PUSH_TITLES: Record<string, Record<string, string>>
}

interface Harness {
  api: WorkerApi
  listeners: Map<string, Listener[]>
  store: Map<string, Response>
  cachesOpen: ReturnType<typeof vi.fn>
  cacheDelete: ReturnType<typeof vi.fn>
  fetchMock: ReturnType<typeof vi.fn>
  skipWaiting: ReturnType<typeof vi.fn>
  claim: ReturnType<typeof vi.fn>
  showNotification: ReturnType<typeof vi.fn>
  openWindow: ReturnType<typeof vi.fn>
  clientsMatchAll: ReturnType<typeof vi.fn>
  client: { url: string; focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> }
  scope: { navigator: { language: string } }
}

function keyOf(value: Request | string): string {
  return typeof value === "string" ? new URL(value, ORIGIN).href : value.url
}

function fakeRequest(url: string, mode = "no-cors"): Request {
  return { url: new URL(url, ORIGIN).href, method: "GET", mode } as unknown as Request
}

function loadWorker(online = true, existingShell = true): Harness {
  const store = new Map<string, Response>()
  const cache = {
    addAll: async (paths: string[]) => {
      for (const path of paths) store.set(keyOf(path), new Response("shell"))
    },
    match: async (value: Request | string) => store.get(keyOf(value)),
    put: async (value: Request | string, response: Response) => {
      store.set(keyOf(value), response)
    },
  }
  const cachesOpen = vi.fn(async (_name: string) => cache)
  const cacheDelete = vi.fn(async (_name: string) => true)
  const caches = {
    open: cachesOpen,
    keys: async () => [...(existingShell ? ["openchat-shell-dev"] : []), "openchat-shell-old", "unrelated"],
    delete: cacheDelete,
  }
  const fetchMock = vi.fn(async (request: Request) => {
    if (!online) throw new TypeError("Failed to fetch")
    const response = new Response("network")
    // Real Responses carry their final URL; the harness must too so the
    // redirected/cross-origin precache guard can be exercised.
    Object.defineProperty(response, "url", { value: request.url })
    return response
  })
  const listeners = new Map<string, Listener[]>()
  const skipWaiting = vi.fn(async () => undefined)
  const claim = vi.fn(async () => undefined)
  const showNotification = vi.fn(async () => undefined)
  const openWindow = vi.fn(async () => undefined)
  const client = {
    url: `${ORIGIN}/c/ses_1`,
    focus: vi.fn(async () => undefined),
    navigate: vi.fn(async () => undefined),
  }
  const clientsMatchAll = vi.fn(async () => [client])
  const scope = {
    location: { origin: ORIGIN },
    navigator: { language: "en-US" },
    addEventListener: (type: string, listener: Listener) => {
      const list = listeners.get(type) ?? []
      list.push(listener)
      listeners.set(type, list)
    },
    skipWaiting,
    registration: { showNotification },
    clients: { claim, matchAll: clientsMatchAll, openWindow },
  }

  const source = SOURCE.replace(
    /const PRECACHE = \[[^\]]*\]/,
    `const PRECACHE = ${JSON.stringify(["/", "/index.html", "/manifest.webmanifest", "/assets/index-abc123.js"])}`,
  ).replace("const INTEGRITY = {}", `const INTEGRITY = ${JSON.stringify({ "/assets/index-abc123.js": "sha256-test" })}`)
  runInNewContext(source, {
    self: scope,
    Request,
    Response,
    URL,
    caches,
    fetch: fetchMock,
  })
  const api = (scope as unknown as { __openchatSW: WorkerApi }).__openchatSW
  return {
    api, listeners, store, cachesOpen, cacheDelete, fetchMock, skipWaiting, claim,
    showNotification, openWindow, clientsMatchAll, client,
    scope: scope as unknown as { navigator: { language: string } },
  }
}

interface FetchEventHarness {
  event: FakeEvent
  result(): Promise<Response> | undefined
}

function fetchEvent(request: Request): FetchEventHarness {
  let result: Promise<Response> | undefined
  return {
    event: {
      request,
      respondWith(value) {
        result = Promise.resolve(value) as Promise<Response>
      },
    },
    result: () => result,
  }
}

describe("service worker routing", () => {
  it("registers install, activate, fetch and message handlers", () => {
    const { listeners } = loadWorker()
    expect([...listeners.keys()].sort()).toEqual([
      "activate", "fetch", "install", "message", "notificationclick", "push",
    ])
  })

  it("classifies only API paths as API traffic", () => {
    const { api } = loadWorker()
    expect(api.isApi(new URL("/api/info", ORIGIN))).toBe(true)
    expect(api.isApi(new URL("/api", ORIGIN))).toBe(true)
    expect(api.isApi(new URL("/assets/app.js", ORIGIN))).toBe(false)
    expect(api.isApi(new URL("/api-extra/info", ORIGIN))).toBe(false)
  })

  it("never reads or writes a cache for an API request", async () => {
    const { api, cachesOpen, fetchMock } = loadWorker()
    const { event, result } = fetchEvent(fakeRequest("/api/sessions"))
    api.handleFetch(event)
    await result()!

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(cachesOpen).not.toHaveBeenCalled()
  })

  it("returns a structured offline error for a failed API call, still without caching", async () => {
    const { api, cachesOpen } = loadWorker(false)
    const { event, result } = fetchEvent(fakeRequest("/api/prompts"))
    api.handleFetch(event)
    const response = await result()!

    expect(response.status).toBe(503)
    expect(response.headers.get("x-openchat-offline")).toBe("1")
    expect(await response.json()).toEqual({
      error: { code: "offline", message: "offline" },
    })
    expect(cachesOpen).not.toHaveBeenCalled()
  })

  it("serves a precached asset from cache when offline", async () => {
    const { api, store, fetchMock } = loadWorker(false)
    const asset = "/assets/index-abc123.js"
    const expected = new Response("cached-asset")
    store.set(keyOf(asset), expected)

    const { event, result } = fetchEvent(fakeRequest(asset))
    api.handleFetch(event)
    const response = await result()!

    expect(await response.text()).toBe("cached-asset")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("never refills a missing immutable asset from a mismatched release", async () => {
    const { api, fetchMock, store } = loadWorker()
    const asset = new Request(`${ORIGIN}/assets/index-abc123.js`)
    fetchMock.mockImplementation(async (request: Request) => {
      expect(request.integrity).toBe("sha256-test")
      throw new TypeError("integrity mismatch")
    })
    const { event, result } = fetchEvent(asset)
    api.handleFetch(event)
    await expect(result()).rejects.toThrow("integrity mismatch")
    expect(store.has(keyOf(asset))).toBe(false)
  })

  it("falls back to the cached shell for an offline navigation", async () => {
    const { api, store } = loadWorker(false)
    store.set(keyOf("/index.html"), new Response("offline-shell"))

    const { event, result } = fetchEvent(fakeRequest("/c/session-1", "navigate"))
    api.handleFetch(event)
    expect(await (await result()!).text()).toBe("offline-shell")
  })

  it("install precaches the allowlist and waits for the user", async () => {
    const { api, cachesOpen, store, skipWaiting } = loadWorker()
    await api.install()

    expect(cachesOpen).toHaveBeenCalledWith("openchat-shell-dev")
    expect(store.size).toBe(api.PRECACHE.length)
    expect(skipWaiting).not.toHaveBeenCalled()
  })

  propTest(
    "failed install deletes only a newly created shell after all writes settle",
    property(gen.bool(), gen.int({ min: 0, max: 3 }), async (existing, failedIndex) => {
      const { api, fetchMock, cacheDelete, store } = loadWorker(true, existing)
      for (let i = 0; i < failedIndex; i++) fetchMock.mockImplementationOnce(fetchMock.getMockImplementation()!)
      fetchMock.mockRejectedValueOnce(new Error("missing asset"))
      cacheDelete.mockImplementation(async () => store.clear())
      await expect(api.install()).rejects.toThrow("Incomplete offline shell")
      expect(cacheDelete.mock.calls).toEqual(existing ? [] : [[api.SHELL_CACHE]])
      expect(store.size).toBe(existing ? api.PRECACHE.length - 1 : 0)
    }).example([false, 0]).example([true, 0]),
  )

  it("does not install an incomplete or mismatched build", async () => {
    const { api, fetchMock, claim, cacheDelete } = loadWorker()
    fetchMock.mockImplementation(async (request: Request) => {
      if (request.url.endsWith("index-abc123.js")) {
        expect(request.integrity).toBe("sha256-test")
        throw new TypeError("integrity mismatch")
      }
      const response = new Response("network")
      Object.defineProperty(response, "url", { value: request.url })
      return response
    })
    await expect(api.install()).rejects.toThrow("Incomplete offline shell")
    expect(claim).not.toHaveBeenCalled()
    expect(cacheDelete).not.toHaveBeenCalled()
  })

  it("never caches a gate redirect or an IdP login page as the shell", async () => {
    const { api, fetchMock, store } = loadWorker()
    fetchMock.mockImplementation(async (request: Request) => {
      const response = new Response("<html>Authentik login</html>")
      Object.defineProperty(response, "url", {
        value: "https://auth.all-the.rest/login",
      })
      Object.defineProperty(response, "redirected", { value: true })
      expect(request.url).toBeTruthy()
      return response
    })

    await expect(api.install()).rejects.toThrow("Incomplete offline shell")
    expect(store.size).toBe(0)
    expect(store.get(keyOf("/"))).toBeUndefined()
    expect(store.get(keyOf("/index.html"))).toBeUndefined()
  })

  it("activate deletes only stale versions and claims clients", async () => {
    const { api, cacheDelete, claim } = loadWorker()
    await api.activate()

    expect(cacheDelete).toHaveBeenCalledTimes(1)
    expect(cacheDelete).toHaveBeenCalledWith("openchat-shell-old")
    expect(claim).toHaveBeenCalledTimes(1)
  })

  it("ignores cross-origin and non-GET requests", () => {
    const { api } = loadWorker()
    const { event: cross, result: crossResult } = fetchEvent(fakeRequest("https://cdn.test/lib.js"))
    api.handleFetch(cross)
    expect(crossResult()).toBeUndefined()

    const post = new Request(`${ORIGIN}/api/prompts`, { method: "POST" })
    const { event, result } = fetchEvent(post)
    api.handleFetch(event)
    expect(result()).toBeUndefined()
  })

  it("activates a waiting worker only on an explicit SKIP_WAITING message", () => {
    const { listeners, skipWaiting } = loadWorker()
    const message = listeners.get("message")?.[0]
    expect(message).toBeDefined()

    message?.({ data: { type: "UNRELATED" } })
    expect(skipWaiting).not.toHaveBeenCalled()
    message?.({ data: { type: "SKIP_WAITING" } })
    expect(skipWaiting).toHaveBeenCalledTimes(1)
  })
})

describe("push notifications", () => {
  function pushEvent(data: unknown): FakeEvent {
    return { data: { json: () => data }, waitUntil: () => undefined }
  }

  it("renders a localized generic title from the kind, never from payload text", () => {
    const { api, scope } = loadWorker()
    expect(api.titleFor("turn.finished")).toBe("Chat turn finished")
    scope.navigator.language = "de-DE"
    expect(api.titleFor("turn.failed")).toBe("Chat-Turn fehlgeschlagen")
    expect(api.PUSH_TITLES.en?.["permission.requested"]).toBe("Approval requested")
  })

  it("accepts only {kind,url,tag} and collapses unsafe paths", () => {
    const { api } = loadWorker()
    expect(api.readPushData(pushEvent({
      kind: "turn.finished", url: "/c/ses_1", tag: "tag", title: "secret", body: "secret",
    }))).toEqual({ kind: "turn.finished", url: "/c/ses_1", tag: "tag" })
    expect(api.readPushData(pushEvent({
      kind: "unknown", url: "/c/ses_1", tag: "tag",
    }))).toBeNull()
    expect(api.readPushData(pushEvent({
      kind: "turn.finished", url: "https://evil.test/x", tag: "tag",
    }))).toEqual({ kind: "turn.finished", url: "/", tag: "tag" })
    // Browsers normalize "\" to "/" in http(s) URLs: "/\evil.test/x" would
    // become "//evil.test/x" and navigate cross-origin.
    expect(api.readPushData(pushEvent({
      kind: "turn.finished", url: "/\\evil.test/x", tag: "tag",
    }))).toEqual({ kind: "turn.finished", url: "/", tag: "tag" })
    expect(api.readPushData({ data: { text: () => "not json" } })).toBeNull()
  })

  it("shows a notification with the tag and path, without caching push data", async () => {
    const { api, listeners, showNotification, cachesOpen } = loadWorker()
    let background: Promise<unknown> | undefined
    const event = pushEvent({ kind: "automation.failed", url: "/tasks", tag: "collapse-1" })
    event.waitUntil = (promise) => { background = promise }
    listeners.get("push")?.[0]?.(event)
    await background

    expect(showNotification).toHaveBeenCalledTimes(1)
    expect(showNotification).toHaveBeenCalledWith("Automation failed", {
      tag: "collapse-1",
      data: { url: "/tasks" },
      icon: "/icons/icon-192.png",
    })
    expect(cachesOpen).not.toHaveBeenCalled()
  })

  it("ignores a malformed push instead of showing an empty notification", () => {
    const { listeners, showNotification } = loadWorker()
    listeners.get("push")?.[0]?.(pushEvent({ kind: "turn.finished", title: "secret" }))
    expect(showNotification).not.toHaveBeenCalled()
  })

  it("focuses and navigates an existing client, or opens the path in a new one", async () => {
    const { api, listeners, client, openWindow, clientsMatchAll } = loadWorker()
    let background: Promise<unknown> | undefined
    const close = vi.fn()

    const click = (url: string): FakeEvent => {
      background = undefined
      return {
        notification: { close, data: { url } },
        waitUntil: (promise) => { background = promise },
      }
    }
    listeners.get("notificationclick")?.[0]?.(click("/c/ses_1"))
    await background
    expect(close).toHaveBeenCalledTimes(1)
    expect(client.navigate).toHaveBeenCalledWith(`${ORIGIN}/c/ses_1`)
    expect(client.focus).toHaveBeenCalledTimes(1)
    expect(openWindow).not.toHaveBeenCalled()

    clientsMatchAll.mockResolvedValueOnce([])
    listeners.get("notificationclick")?.[0]?.(click("/tasks"))
    await background
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/tasks`)
  })

  it("collapses to the app root for an unsafe notification url", async () => {
    const { api, clientsMatchAll, openWindow } = loadWorker()
    clientsMatchAll.mockResolvedValue([])
    await api.focusOrOpen("https://evil.test/x")
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/`)
    await api.focusOrOpen("/\\evil.test/x")
    expect(openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/`)
  })
})
