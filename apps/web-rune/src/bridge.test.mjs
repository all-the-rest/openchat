import assert from "node:assert/strict"
import test from "node:test"
import {
  MAX_FETCH_REQUEST_BYTES,
  MAX_FETCH_RESPONSE_BYTES,
  MAX_FETCH_RESPONSE_READS,
  call_openchat_export_data,
  call_openchat_invite_copy,
  call_openchat_invite_create,
  call_openchat_invite_dismiss,
  openchatDictationStart,
  openchatDictationStop,
  openchatFetch,
  openchatMountIframe,
  openchatPushSubscribe,
  openchatSetDocument,
  openchatSetStreamActive,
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

test("export sends only typed intents and reduces host failures to error", async () => {
  const { root } = loadBridge()
  const host = root[Symbol.for("openchat.rune.bridge.host")]
  const run = (id, locale = "en") => call_openchat_export_data(id, locale, root)
  assert.equal(await run(undefined), "error")
  const calls = []
  host.exportData = (...args) => {
    calls.push(args)
    return "done"
  }
  assert.equal(await run(undefined, "de"), "done")
  assert.equal(await run("s-1"), "done")
  for (const id of [null, "", "https://example.test", { scope: "all" }]) {
    assert.equal(await run(id), "error")
  }
  assert.equal(await run(undefined, "fr"), "error")
  assert.deepEqual(calls, [[{ scope: "all" }, "de"], [{ scope: "session", sessionID: "s-1" }, "en"]])
  host.exportData = () => Promise.reject(new Error("private"))
  assert.equal(await run(undefined), "error")
  host.exportData = () => ({ transcript: "private" })
  assert.equal(await run(undefined), "error")
})

test("invite create sends only generation and locale and reduces garbage to create-failed", async () => {
  const { root } = loadBridge()
  const host = root[Symbol.for("openchat.rune.bridge.host")]
  const create = (generation, locale = "en") => call_openchat_invite_create(generation, locale, root)
  // No host method installed yet.
  assert.equal(await create(0), "create-failed")
  const calls = []
  host.inviteCreate = (...args) => {
    calls.push(args)
    return "created"
  }
  // Generation 0 is valid.
  assert.equal(await create(0, "de"), "created")
  assert.equal(await create(Number.MAX_SAFE_INTEGER), "created")
  host.inviteCreate = (...args) => {
    calls.push(args)
    return "no-invite"
  }
  assert.equal(await create(7), "no-invite")
  assert.deepEqual(calls, [[0, "de"], [Number.MAX_SAFE_INTEGER, "en"], [7, "en"]])
  // Malformed generations and locales never reach the host.
  for (const generation of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, "1", null, undefined, {}]) {
    assert.equal(await create(generation), "create-failed", String(generation))
  }
  for (const locale of ["fr", "EN", "", null, 1]) {
    assert.equal(await create(1, locale), "create-failed", String(locale))
  }
  // The helper defaults an omitted locale to "en"; pass undefined explicitly.
  assert.equal(await call_openchat_invite_create(1, undefined, root), "create-failed")
  assert.equal(calls.length, 3)
  host.inviteCreate = () => Promise.reject(new Error("private"))
  assert.equal(await create(1), "create-failed")
  host.inviteCreate = () => ({ token: "must-not-cross" })
  const garbage = await create(1)
  assert.equal(garbage, "create-failed")
  assert.equal(garbage.includes("must-not-cross"), false)
})

test("invite copy and dismiss map closed outcomes and reject malformed generations", async () => {
  const { root } = loadBridge()
  const host = root[Symbol.for("openchat.rune.bridge.host")]
  const copy = (generation) => call_openchat_invite_copy(generation, root)
  const dismiss = (generation) => call_openchat_invite_dismiss(generation, root)
  assert.equal(await copy(0), "copy-failed")
  assert.equal(await dismiss(0), "no-invite")
  const calls = []
  host.inviteCopy = (...args) => {
    calls.push(["copy", ...args])
    return "copied"
  }
  host.inviteDismiss = (...args) => {
    calls.push(["dismiss", ...args])
    return "no-invite"
  }
  assert.equal(await copy(0), "copied")
  host.inviteCopy = () => "no-invite"
  assert.equal(await copy(3), "no-invite")
  host.inviteCopy = () => "copy-failed"
  assert.equal(await copy(3), "copy-failed")
  assert.equal(await dismiss(3), "no-invite")
  assert.deepEqual(calls, [["copy", 0], ["dismiss", 3]])
  for (const generation of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, "0", null]) {
    assert.equal(await copy(generation), "copy-failed", String(generation))
    assert.equal(await dismiss(generation), "no-invite", String(generation))
  }
  assert.equal(calls.length, 2)
  host.inviteCopy = () => Promise.reject(new Error("private"))
  host.inviteDismiss = () => Promise.reject(new Error("private"))
  assert.equal(await copy(1), "copy-failed")
  assert.equal(await dismiss(1), "no-invite")
  host.inviteCopy = () => ({ url: "https://example.test/accept-invite#token=secret" })
  const garbage = await copy(1)
  assert.equal(garbage, "copy-failed")
  assert.equal(garbage.includes("secret"), false)
})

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

test("fetch exposes only safe Retry-After delta seconds, never raw headers", async () => {
  for (const [header, seconds] of [
    ["  17  ", 17], ["0", 0], ["003", 3], [null], [""], ["-1"], ["1.5"], ["3s"],
    ["Wed, 21 Oct 2015 07:28:00 GMT"], ["9007199254740992"],
  ]) {
    const headers = new Headers({ "X-Private": "must-not-forward" })
    if (header !== null) headers.set("Retry-After", header)
    const { context } = loadBridge(async () => ({ ...response(429, "limited"), headers }))
    const result = await context.__openchatFetch({ method: "PUT", url: "/api/agents/a/instructions" })
    const expected = { status: 429, body: "limited" }
    if (seconds !== undefined) expected.retryAfter = seconds
    assert.deepEqual(result, expected)
  }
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

test("setStreamActive forwards only booleans to the installed host guard", () => {
  const { root } = loadBridge()
  const host = root[Symbol.for("openchat.rune.bridge.host")]
  const seen = []
  host.setStreamActive = (value) => seen.push(value)
  openchatSetStreamActive(true, root)
  openchatSetStreamActive(false, root)
  openchatSetStreamActive("true", root)
  assert.deepEqual(seen, [true, false, false])

  host.setStreamActive = () => {
    throw new Error("host guard failed")
  }
  assert.doesNotThrow(() => openchatSetStreamActive(true, root))
  delete host.setStreamActive
  assert.doesNotThrow(() => openchatSetStreamActive(true, root))
})
