import assert from "node:assert/strict"
import test from "node:test"
import {
  MAX_FETCH_REQUEST_BYTES,
  MAX_FETCH_RESPONSE_BYTES,
  MAX_FETCH_RESPONSE_READS,
  openchatDictationStart,
  openchatDictationStop,
  openchatFetch,
  openchatMountIframe,
  openchatPushSubscribe,
  openchatSetDocument,
  openchatStorageGet,
  openchatStorageRemove,
  openchatStorageSet,
} from "./bridge.js"

function response(status = 200, body = "") {
  const bytes = new TextEncoder().encode(body)
  return {
    status,
    body: new ReadableStream({
      start(controller) {
        if (bytes.byteLength > 0) controller.enqueue(bytes)
        controller.close()
      },
    }),
  }
}

function loadBridge(fetchImpl = async () => response()) {
  const storage = new Map()
  const document = { title: "", documentElement: { lang: "" } }
  const root = {
    location: { href: "https://chat.example.test/settings" },
    document,
    fetch: fetchImpl,
    window: {},
  }
  root[Symbol.for("openchat.rune.bridge.host")] = {
    storage: {
      getItem(key) {
        return storage.has(key) ? storage.get(key) : null
      },
      setItem(key, value) {
        storage.set(key, value)
      },
      removeItem(key) {
        storage.delete(key)
      },
    },
  }
  const context = {
    __openchatFetch: (request) => openchatFetch(request, root),
    __openchatMountIframe: (request) => openchatMountIframe(request, root),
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
  let signal
  const { context } = loadBridge(async (url, options) => {
    const { signal: requestSignal, ...fetchOptions } = options
    observed = { url, options: JSON.parse(JSON.stringify(fetchOptions)) }
    signal = requestSignal
    return response(201, '{"ok":true}')
  })

  const result = await context.__openchatFetch({
    method: "PATCH",
    url: "/api/example",
    body: '{"value":1}',
    headers: { "X-Caller-Controlled": "must-not-forward" },
  })
  assert.deepEqual(observed, {
    url: "https://chat.example.test/api/example",
    options: {
      method: "PATCH",
      credentials: "same-origin",
      redirect: "error",
      body: '{"value":1}',
      headers: { "Content-Type": "application/json" },
    },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: 201, body: '{"ok":true}' })
  assert.ok(signal instanceof AbortSignal)
})

test("fetch sends no Content-Type header for bodyless requests", async () => {
  const observed = []
  const { context } = loadBridge(async (_url, options) => {
    observed.push(options)
    return response(204)
  })

  await context.__openchatFetch({ method: "GET", url: "/api/status", body: null })
  await context.__openchatFetch({ method: "POST", url: "/api/empty" })

  assert.deepEqual(observed.map(({ signal: _signal, ...options }) => options), [
    { method: "GET", credentials: "same-origin", redirect: "error" },
    { method: "POST", credentials: "same-origin", redirect: "error" },
  ])
  assert.ok(observed.every(({ signal }) => signal instanceof AbortSignal))
})

test("fetch rejects redirects before a request body can leave the page origin", async () => {
  let observedOptions
  const { context } = loadBridge(async (_url, options) => {
    observedOptions = options
    return response(204)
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
    return response()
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
    return response(204)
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

test("fetch matches the BFF artifact envelope cap and rejects one byte over", async () => {
  assert.equal(MAX_FETCH_REQUEST_BYTES, 2 * 1024 * 1024 + 4 * 1024)
  let calls = 0
  const { context } = loadBridge(async () => {
    calls += 1
    return { status: 200, text: async () => "" }
  })

  await context.__openchatFetch({
    method: "POST",
    url: "/api/boundary",
    body: "x".repeat(MAX_FETCH_REQUEST_BYTES),
  })
  await assert.rejects(
    context.__openchatFetch({
      method: "POST",
      url: "/api/over",
      body: "x".repeat(MAX_FETCH_REQUEST_BYTES + 1),
    }),
    (error) => error.message === "bridge fetch failed",
  )
  assert.equal(calls, 1)
})

test("fetch request cap counts UTF-8 bytes for multibyte and surrogate pairs", async () => {
  const loneSurrogateCount = Math.floor(MAX_FETCH_REQUEST_BYTES / 3)
  const loneSurrogatePadding = "x".repeat(MAX_FETCH_REQUEST_BYTES - loneSurrogateCount * 3)
  const exactLoneSurrogateBody = "\ud800".repeat(loneSurrogateCount) + loneSurrogatePadding
  let calls = 0
  const { context } = loadBridge(async () => {
    calls += 1
    return { status: 200, text: async () => "" }
  })
  await context.__openchatFetch({
    method: "POST",
    url: "/api/unicode-boundary",
    body: "é".repeat(MAX_FETCH_REQUEST_BYTES / 2),
  })
  await context.__openchatFetch({
    method: "POST",
    url: "/api/emoji-boundary",
    body: "😀".repeat(MAX_FETCH_REQUEST_BYTES / 4),
  })
  await context.__openchatFetch({
    method: "POST",
    url: "/api/lone-surrogate-boundary",
    body: exactLoneSurrogateBody,
  })
  await assert.rejects(
    context.__openchatFetch({
      method: "POST",
      url: "/api/lone-surrogate-over",
      body: `${exactLoneSurrogateBody}x`,
    }),
    (error) => error.message === "bridge fetch failed",
  )
  await assert.rejects(
    context.__openchatFetch({
      method: "POST",
      url: "/api/unicode-over",
      body: "é".repeat(MAX_FETCH_REQUEST_BYTES / 2 + 1),
    }),
    (error) => error.message === "bridge fetch failed",
  )
  assert.equal(calls, 3)
})

test("fetch streams a response up to the byte cap and decodes UTF-8", async () => {
  const bytes = new TextEncoder().encode("é".repeat(MAX_FETCH_RESPONSE_BYTES / 2))
  const { context } = loadBridge(async () => ({
    status: 200,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    }),
  }))
  const result = await context.__openchatFetch({ method: "GET", url: "/api/result", body: null })
  assert.equal(new TextEncoder().encode(result.body).byteLength, MAX_FETCH_RESPONSE_BYTES)
  assert.equal(result.body, "é".repeat(MAX_FETCH_RESPONSE_BYTES / 2))
})

test("fetch cancels and rejects an over-limit streaming response", async () => {
  let cancelled = false
  const { context } = loadBridge(async () => ({
    status: 200,
    body: new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(MAX_FETCH_RESPONSE_BYTES + 1))
      },
      cancel() {
        cancelled = true
      },
    }),
  }))
  await assert.rejects(
    context.__openchatFetch({ method: "GET", url: "/api/too-large", body: null }),
    (error) => error.message === "bridge fetch failed",
  )
  assert.equal(cancelled, true)
})

test("fetch cancels and releases a response after too many tiny reads", async () => {
  let reads = 0
  let cancelled = false
  let released = false
  const { context } = loadBridge(async () => ({
    status: 200,
    body: {
      getReader() {
        return {
          read() {
            reads += 1
            return Promise.resolve({ done: false, value: new Uint8Array([0x61]) })
          },
          cancel() {
            cancelled = true
            return Promise.resolve()
          },
          releaseLock() {
            released = true
          },
        }
      },
    },
  }))

  await assert.rejects(
    context.__openchatFetch({ method: "GET", url: "/api/fragmented", body: null }),
    (error) => error.message === "bridge fetch failed",
  )
  assert.equal(MAX_FETCH_RESPONSE_READS, 16 * 1024)
  assert.equal(reads, MAX_FETCH_RESPONSE_READS + 1)
  assert.equal(cancelled, true)
  assert.equal(released, true)
})

test("fetch rejects malformed UTF-8 expansion before collecting an oversized string", async () => {
  let cancelled = false
  let reads = 0
  const invalidBytes = new Uint8Array(MAX_FETCH_RESPONSE_BYTES)
  invalidBytes.fill(0x80)
  const { context } = loadBridge(async () => ({
    status: 200,
    body: {
      getReader() {
        return {
          read() {
            reads += 1
            return Promise.resolve(
              reads === 1
                ? { done: false, value: invalidBytes }
                : { done: true, value: undefined },
            )
          },
          cancel() {
            cancelled = true
            return Promise.resolve()
          },
          releaseLock() {},
        }
      },
    },
  }))

  await assert.rejects(
    context.__openchatFetch({ method: "GET", url: "/api/invalid-utf8", body: null }),
    (error) => error.message === "bridge fetch failed",
  )
  assert.equal(reads, 1)
  assert.equal(cancelled, true)
})

test("fetch preserves UTF-8 characters split across response reads", async () => {
  const bytes = new TextEncoder().encode("a🌍水éz")
  const boundaries = [2, 4, 6, 8]
  const chunks = []
  let start = 0
  for (const end of boundaries) {
    chunks.push(bytes.subarray(start, end))
    start = end
  }
  chunks.push(bytes.subarray(start))
  const { context } = loadBridge(async () => ({
    status: 200,
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    }),
  }))

  const result = await context.__openchatFetch({ method: "GET", url: "/api/split-utf8", body: null })
  assert.equal(result.body, "a🌍水éz")
})

test("fetch replaces a streaming read rejection with a generic error", async () => {
  const { context } = loadBridge(async () => ({
    status: 200,
    body: new ReadableStream({
      pull() {
        throw new Error("private response payload")
      },
    }),
  }))
  await assert.rejects(
    context.__openchatFetch({ method: "GET", url: "/api/broken", body: null }),
    (error) => {
      assert.equal(error.message, "bridge fetch failed")
      assert.equal(error.message.includes("private response payload"), false)
      return true
    },
  )
})

test("storage keeps scoped scalar values raw and does not touch unscoped localStorage", () => {
  const { context, storage } = loadBridge()
  assert.equal(context.__openchatStorageSet("locale", "de"), true)
  assert.equal(context.__openchatStorageSet("theme", "dark"), true)
  assert.equal(context.__openchatStorageGet("locale"), "de")
  assert.equal(context.__openchatStorageGet("theme"), "dark")
  assert.equal(context.__openchatStorageGet("missing"), null)
  assert.equal(storage.get("locale"), "de")
  assert.equal(storage.get("theme"), "dark")
  assert.equal(context.__openchatStorageSet("invalid", { value: 1 }), false)
  assert.equal(context.__openchatStorageRemove("locale"), true)
  assert.equal(context.__openchatStorageGet("locale"), null)
})

test("push and dictation return typed unsupported defaults without adapters", () => {
  const { context } = loadBridge()
  assert.deepEqual(context.__openchatPushSubscribe(), { supported: false, accepted: false })
  assert.deepEqual(context.__openchatDictationStart(), { supported: false, accepted: false })
  assert.deepEqual(context.__openchatDictationStop(), { supported: false, accepted: false })
})

test("push and dictation delegate only through the installed bridge host", async () => {
  const { context, root } = loadBridge()
  let called = false
  root[Symbol.for("openchat.rune.bridge.host")].pushSubscribe = () => {
    called = true
    return { supported: true, accepted: true }
  }
  assert.deepEqual(context.__openchatPushSubscribe(), { supported: true, accepted: true })
  assert.equal(called, true)
  root[Symbol.for("openchat.rune.bridge.host")].dictationStart = async () => ({
    supported: true,
    accepted: true,
  })
  assert.deepEqual(await context.__openchatDictationStart(), { supported: true, accepted: true })
})

test("iframe mounts delegate only through the installed bridge host", () => {
  const { context, root } = loadBridge()
  const artifactId = "a".repeat(64)
  const request = {
    url: `https://artifacts.example.test/a/${artifactId}?exp=1763488800&sig=${"s".repeat(43)}`,
    artifactId,
    allowedOrigin: "https://artifacts.example.test",
    slotId: "artifact-preview",
    title: "Artifact preview",
  }
  assert.throws(() => context.__openchatMountIframe(request), /iframe host unavailable/)

  let observed
  root[Symbol.for("openchat.rune.bridge.host")].mountIframe = (value) => {
    observed = value
  }
  assert.equal(context.__openchatMountIframe(request), true)
  assert.deepEqual(observed, request)
})

test("setDocument updates title and document language", () => {
  const { context, document } = loadBridge()
  context.__openchatSetDocument({ title: "OpenChat", lang: "de" })
  assert.equal(document.title, "OpenChat")
  assert.equal(document.documentElement.lang, "de")
  assert.equal(context.__openchatSetDocument({ title: "OpenChat", lang: "de-DE" }), false)
  assert.equal(document.documentElement.lang, "de")
  assert.equal(context.__openchatSetDocument({ title: "Ignored", lang: "de/../../../" }), false)
  assert.equal(document.title, "OpenChat")
})
