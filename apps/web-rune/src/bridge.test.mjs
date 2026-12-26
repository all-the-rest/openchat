import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import vm from "node:vm"

const source = readFileSync(new URL("./bridge.js", import.meta.url), "utf8")

function loadBridge(fetchImpl = async () => ({ status: 200, text: async () => "" })) {
  const storage = new Map()
  const document = { title: "", documentElement: { lang: "" } }
  const context = {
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
  vm.runInNewContext(source, context, { filename: "bridge.js" })
  return { context, document, storage }
}

test("fetch forwards method, URL, body, and same-origin credentials", async () => {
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
    url: "/api/example",
    options: {
      method: "PATCH",
      credentials: "same-origin",
      body: '{"value":1}',
    },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { status: 201, body: '{"ok":true}' })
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
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.__openchatDictationStart())),
    { supported: false },
  )
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.__openchatDictationStop())),
    { supported: false },
  )
})

test("push subscribe reports unsupported or delegates to the host", () => {
  const { context } = loadBridge()
  assert.equal("PushManager" in context, false)
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.__openchatPushSubscribe())),
    { supported: false },
  )

  let called = false
  context.__openchatPushSubscribeHost = () => {
    called = true
    return { supported: true, subscribed: true }
  }
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.__openchatPushSubscribe())),
    { supported: true, subscribed: true },
  )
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
