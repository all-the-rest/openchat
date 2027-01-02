/**
 * OpenChat service worker — hand-written, no runtime dependency.
 *
 * The Vite build injects `VERSION` (a hash of the built asset manifest) and
 * `PRECACHE` (the shell plus its hashed assets). A changed version installs a
 * new cache and waits for the app's explicit "reload to update" action; nothing
 * is ever reloaded silently.
 *
 * Cache writes are limited to the PRECACHE allowlist. `/api/*` is always
 * network-first and is never read from or written to a cache — that covers
 * prompts, responses, auth cookies, artifacts and every other API payload.
 */
(function (scope) {
  "use strict"

  // Replaced verbatim by the build plugin; the defaults keep the checked-in
  // source valid (and directly testable) on its own.
  const VERSION = "dev"
  const PRECACHE = ["/", "/index.html", "/manifest.webmanifest"]
  const INTEGRITY = {}

  const CACHE_PREFIX = "openchat-shell-"
  const SHELL_CACHE = CACHE_PREFIX + VERSION
  const API_PREFIX = "/api/"
  const OFFLINE_HEADER = "x-openchat-offline"
  const PRECACHE_SET = new Set(PRECACHE)

  // Build replaces this with the localized `push.title.*` catalog values
  // (see `vite.config.ts`). The committed map only keeps the checked-in source
  // testable; no notification body or event detail is ever sent by the server.
  const PUSH_TITLES = JSON.parse('{"en":{"turn.finished":"Chat turn finished","turn.failed":"Chat turn failed","automation.finished":"Automation finished","automation.failed":"Automation failed","permission.requested":"Approval requested"},"de":{"turn.finished":"Chat-Turn beendet","turn.failed":"Chat-Turn fehlgeschlagen","automation.finished":"Automatisierung beendet","automation.failed":"Automatisierung fehlgeschlagen","permission.requested":"Freigabe angefordert"}}')
  const PUSH_KINDS = new Set(Object.keys(PUSH_TITLES.en))

  function isApi(url) {
    return url.pathname === "/api" || url.pathname.startsWith(API_PREFIX)
  }

  /** Only the explicit shell/static allowlist may ever enter a cache. */
  function isCacheable(request, url) {
    return (
      request.method === "GET" &&
      url.origin === scope.location.origin &&
      !isApi(url) &&
      PRECACHE_SET.has(url.pathname)
    )
  }

  function offlineApiResponse() {
    return new Response(JSON.stringify({ error: { code: "offline", message: "offline" } }), {
      status: 503,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        [OFFLINE_HEADER]: "1",
      },
    })
  }

  /** A gate redirect or an IdP login page must never become the offline shell. */
  function safePrecacheResponse(request, response) {
    return (
      response.ok &&
      !response.redirected &&
      response.url === new URL(request.url, scope.location.origin).href &&
      new URL(response.url).origin === scope.location.origin
    )
  }

  async function install() {
    const existing = (await caches.keys()).includes(SHELL_CACHE)
    const cache = await caches.open(SHELL_CACHE)
    // Activation is only safe with a complete, matching shell. A gated,
    // missing or mismatched asset makes installation fail, leaving the
    // previous active worker and its cache untouched. SRI also rejects a
    // deployment changing files during this installation.
    const results = await Promise.allSettled(PRECACHE.map(async (path) => {
      const url = new URL(path, scope.location.origin)
      const request = new Request(url, { cache: "reload", integrity: INTEGRITY[path] ?? "" })
      const response = await fetch(request)
      if (!safePrecacheResponse(request, response)) throw new Error("Shell asset unavailable")
      await cache.put(url.href, response)
    }))
    if (results.some((result) => result.status === "rejected")) {
      // A same-version worker may already be serving this cache.
      if (!existing) await caches.delete(SHELL_CACHE)
      throw new Error("Incomplete offline shell; update not installed")
    }
    // Deliberately no skipWaiting: the app shows an update notice and only the
    // user's explicit reload activates this worker.
  }

  async function activate() {
    // A forced activation can leave an older page needing its lazy chunks.
    // Keep immutable assets until an activation with no clients. Storage can
    // accumulate if there is never such an activation; browser eviction still applies.
    const clients = await scope.clients.matchAll({ type: "all", includeUncontrolled: true })
      .catch(() => null)
    if (clients?.length === 0) {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE)
          .map((key) => caches.delete(key)),
      )
    }
    await scope.clients.claim()
  }

  /** API traffic: network only. A failure becomes a structured offline error. */
  async function networkFirstApi(request) {
    try {
      return await fetch(request)
    } catch {
      return offlineApiResponse()
    }
  }

  /** HTML routes are fetched live; the cached shell is the offline fallback. */
  async function navigate(request) {
    try {
      return await fetch(request)
    } catch {
      const cache = await caches.open(SHELL_CACHE)
      return (
        (await cache.match("/index.html")) ??
        (await cache.match("/")) ??
        new Response("Offline", { status: 503, headers: { "content-type": "text/plain" } })
      )
    }
  }

  /** Precached assets are immutable: serve them from cache, fill only on miss. */
  async function cacheFirst(request) {
    const cache = await caches.open(SHELL_CACHE)
    const cached = await cache.match(request)
    if (cached) return cached
    const integrity = INTEGRITY[new URL(request.url).pathname]
    const response = await fetch(integrity ? new Request(request, { integrity }) : request)
    if (safePrecacheResponse(request, response) && isCacheable(request, new URL(request.url))) {
      await cache.put(request, response.clone())
    }
    return response
  }

  /** Vite content-addresses generated assets, never API or mutable shell paths. */
  function isLegacyAsset(url) {
    return url.search === "" && /^\/assets\/[A-Za-z0-9._-]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(url.pathname)
  }

  async function legacyAsset(request) {
    // Match the exact asset URL in a previous versioned shell cache only.
    // Never create another cache, refill an old build or cache a network miss.
    try {
      const keys = (await caches.keys()).filter((key) =>
        /^openchat-shell-[0-9a-f]{12}$/.test(key) && key !== SHELL_CACHE)
      for (const key of keys) {
        const response = await caches.match(request, { cacheName: key })
        if (response && safePrecacheResponse(request, response)) return response
      }
    } catch {
      // Storage can be unavailable or evicted. Fall back to the network.
    }
    return fetch(request)
  }

  function handleFetch(event) {
    const request = event.request
    const url = new URL(request.url)
    if (url.origin !== scope.location.origin || request.method !== "GET") return

    if (isApi(url)) {
      event.respondWith(networkFirstApi(request))
      return
    }
    if (request.mode === "navigate") {
      event.respondWith(navigate(request))
      return
    }
    if (isCacheable(request, url)) {
      event.respondWith(cacheFirst(request))
      return
    }
    if (isLegacyAsset(url)) event.respondWith(legacyAsset(request))
  }

  async function activateForRequester(source) {
    // Conservatively defer forced takeover while another same-origin client
    // is open. The browser does not atomically enumerate clients and activate;
    // a page can still open in the gap, so this is not a version-retention lock.
    if (!source || typeof source.id !== "string") return
    const clients = await scope.clients.matchAll({ type: "all", includeUncontrolled: true })
    if (clients.length === 1 && clients[0].id === source.id) await scope.skipWaiting()
  }

  function handleMessage(event) {
    const data = event.data
    if (data && data.type === "SKIP_WAITING") event.waitUntil(activateForRequester(event.source))
  }

  /** Locale comes from the worker itself: the payload carries no user data. */
  function titleFor(kind) {
    const locale =
      typeof scope.navigator !== "undefined" &&
      typeof scope.navigator.language === "string" &&
      scope.navigator.language.toLowerCase().startsWith("de")
        ? "de"
        : "en"
    return PUSH_TITLES[locale]?.[kind] ?? PUSH_TITLES.en[kind] ?? "OpenChat"
  }

  /**
   * Strict same-origin path. A single leading slash, no second slash (a
   * protocol-relative URL), no backslash (browsers normalize it in http(s)
   * URLs), query, fragment, percent or control characters.
   */
  function safeSameOriginPath(value) {
    return typeof value === "string" && value.length <= 256 &&
      /^\/(?!\/)[A-Za-z0-9/_-]*$/.test(value)
      ? value
      : "/"
  }

  /** Only {kind,url,tag} is accepted; anything else is ignored, never cached. */
  function readPushData(event) {
    try {
      const data = typeof event.data?.json === "function"
        ? event.data.json()
        : JSON.parse(event.data?.text?.() ?? "{}")
      if (!data || typeof data !== "object") return null
      if (!PUSH_KINDS.has(data.kind)) return null
      if (typeof data.url !== "string" || typeof data.tag !== "string") return null
      return { kind: data.kind, url: safeSameOriginPath(data.url), tag: data.tag.slice(0, 32) }
    } catch {
      return null
    }
  }

  function handlePush(event) {
    const data = readPushData(event)
    if (!data) return
    event.waitUntil(
      scope.registration.showNotification(titleFor(data.kind), {
        tag: data.tag,
        data: { url: data.url },
        icon: "/icons/icon-192.png",
      }),
    )
  }

  async function focusOrOpen(path) {
    const target = new URL(safeSameOriginPath(path), scope.location.origin).href
    const clients = await scope.clients.matchAll({ type: "window", includeUncontrolled: true })
    for (const client of clients) {
      if (client.url.startsWith(scope.location.origin) && typeof client.focus === "function") {
        if (typeof client.navigate === "function") await client.navigate(target)
        return client.focus()
      }
    }
    return scope.clients.openWindow(target)
  }

  function handleNotificationClick(event) {
    event.notification.close()
    event.waitUntil(focusOrOpen(event.notification.data?.url))
  }

  const api = {
    VERSION,
    SHELL_CACHE,
    PRECACHE,
    isApi,
    isCacheable,
    offlineApiResponse,
    install,
    activate,
    networkFirstApi,
    navigate,
    cacheFirst,
    handleFetch,
    handleMessage,
    titleFor,
    safeSameOriginPath,
    readPushData,
    handlePush,
    focusOrOpen,
    handleNotificationClick,
    PUSH_TITLES,
  }
  // Exposed for the routing tests; harmless in a real worker.
  scope.__openchatSW = api

  if (typeof scope.addEventListener === "function") {
    scope.addEventListener("install", (event) => event.waitUntil(install()))
    scope.addEventListener("activate", (event) => event.waitUntil(activate()))
    scope.addEventListener("fetch", handleFetch)
    scope.addEventListener("message", handleMessage)
    scope.addEventListener("push", handlePush)
    scope.addEventListener("notificationclick", handleNotificationClick)
  }
})(typeof self !== "undefined" ? self : globalThis)
