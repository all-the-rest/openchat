import assert from "node:assert/strict"
import test from "node:test"
import {
  openchatDictationStart,
  openchatDictationStop,
  openchatFetch,
  openchatPushSubscribe,
  openchatSetDocument,
  openchatStorageGet,
  openchatStorageRemove,
  openchatStorageSet,
} from "./bridge.js"

function loadBridge(fetchImpl = async () => ({ status: 200, text: async () => "" })) {
  const storage = new Map()
  const document = { title: "", documentElement: { lang: "" } }
  const root = {
    location: { href: "https://chat.example.test/settings" },
    document,
    localStorage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null
      },
      setItem(key, value) {
        storage.set(key, String(value))
      },
      removeItem(key) {
        storage.delete(key)
      },
    },
    fetch: fetchImpl,
    window: {},
  }
  const context = {
    __openchatFetch: (request) => openchatFetch(request, root),
    __openchatStorageGet: (key) => openchatStorageGet(key, root),
    __openchatStorageSet: (key, value) => openchatStorageSet(key, value, root),
    __openchatStorageRemove: (key) => openchatStorageRemove(key, root),
    __openchatSetDocument: (request) => openchatSetDocument(request, root),
    __openchatPushSubscribe: () => openchatPushSubscribe(root),
    __openchatDictationStart: () => openchatDictationStart(root),
    __openchatDictationStop: () => openchatDictationStop(root),
  }
  return { context, document, root, storage }
}

test("fetch forwards a resolved same-origin URL, method, body, and credentials", async () => {
  let observed
  const { context } = loadBridge(async (url, options) => {
    observed = { url, options: JSON.parse(JSON.stringify(options)) }
    return { status: 201, text: async () => '{"ok":true}' }
  })

  const result = await context.__openchatFetch({
    method: "PATCH",
    url: "/api/example",
    body: '{"value":1}',
  })
  assert.deepEqual(observed, {
    url: "https://chat.example.test/api/example",
    options: {
      method: "PATCH",
      credentials: "same-origin",
      redirect: "error",
      body: '{"value":1}',
    },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: 201, body: '{"ok":true}' })
})

test("fetch rejects redirects before a request body can leave the page origin", async () => {
  let observedOptions
  const { context } = loadBridge(async (_url, options) => {
    observedOptions = options
    return { status: 204, text: async () => "" }
  })

  await context.__openchatFetch({
    method: "POST",
    url: "/api/example",
    body: '{"private":"request-body"}',
  })
  assert.equal(observedOptions.redirect, "error")
})

test("fetch rejects absolute and protocol-relative cross-origin requests before fetch", async () => {
  let calls = 0
  const { context } = loadBridge(async () => {
    calls += 1
    return { status: 200, text: async () => "" }
  })
  const body = "private-request-body"

  for (const url of [
    "https://outside.example.test/collect",
    "//outside.example.test/collect",
  ]) {
    await assert.rejects(
      context.__openchatFetch({ method: "POST", url, body }),
      (error) => {
        assert.equal(error.message, "bridge fetch failed")
        assert.equal(error.message.includes(url), false)
        assert.equal(error.message.includes(body), false)
        return true
      },
    )
  }
  assert.equal(calls, 0)
})

test("fetch accepts absolute and protocol-relative URLs on the page origin", async () => {
  const urls = []
  const { context } = loadBridge(async (url) => {
    urls.push(url)
    return { status: 204, text: async () => "" }
  })

  await context.__openchatFetch({
    method: "GET",
    url: "https://chat.example.test/api/status",
    body: null,
  })
  await context.__openchatFetch({
    method: "GET",
    url: "//chat.example.test/api/relative-origin",
    body: null,
  })
  assert.deepEqual(urls, [
    "https://chat.example.test/api/status",
    "https://chat.example.test/api/relative-origin",
  ])
})

test("fetch rejection is replaced with a generic non-sensitive error", async () => {
  const { context } = loadBridge(async () => {
    throw new Error("failed for /private/path with private-body")
  })
  const url = "/private/path"
  const body = "private-body"
  await assert.rejects(
    context.__openchatFetch({ method: "POST", url, body }),
    (error) => {
      assert.equal(error.message, "bridge fetch failed")
      assert.equal(error.message.includes(url), false)
      assert.equal(error.message.includes(body), false)
      return true
    },
  )
})

test("storage round-trips JSON and returns null for a missing or malformed value", () => {
  const { context, storage } = loadBridge()
  assert.equal(context.__openchatStorageSet("prefs", { theme: "dark", count: 2 }), true)
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.__openchatStorageGet("prefs"))),
    { theme: "dark", count: 2 },
  )
  assert.equal(context.__openchatStorageGet("missing"), null)
  storage.set("invalid", "{")
  assert.equal(context.__openchatStorageGet("invalid"), null)
  assert.equal(context.__openchatStorageRemove("prefs"), true)
  assert.equal(context.__openchatStorageGet("prefs"), null)
})

test("dictation reports unsupported when no host is installed", () => {
  const { context } = loadBridge()
  assert.deepEqual(context.__openchatDictationStart(), { supported: false })
  assert.deepEqual(context.__openchatDictationStop(), { supported: false })
})

test("push subscribe reports unsupported or delegates to the host", () => {
  const { context, root } = loadBridge()
  assert.deepEqual(context.__openchatPushSubscribe(), { supported: false })

  let called = false
  root.__openchatPushSubscribeHost = () => {
    called = true
    return { supported: true, subscribed: true }
  }
  assert.deepEqual(context.__openchatPushSubscribe(), { supported: true, subscribed: true })
  assert.equal(called, true)
})

test("setDocument updates title and document language", () => {
  const { context, document } = loadBridge()
  context.__openchatSetDocument({ title: "OpenChat", lang: "de" })
  assert.equal(document.title, "OpenChat")
  assert.equal(document.documentElement.lang, "de")
  context.__openchatSetDocument({ title: "OpenChat", lang: "de-DE" })
  assert.equal(document.documentElement.lang, "de")
  assert.equal(context.__openchatSetDocument({ title: "Ignored", lang: "fr" }), false)
  assert.equal(document.title, "OpenChat")
})
