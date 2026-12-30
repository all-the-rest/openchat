import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { stripTypeScriptTypes } from "node:module"
import { guardSession } from "../dictation.vite.mjs"
import test from "node:test"
import { client } from "./dictation.js"

const settle = () => new Promise((resolve) => setImmediate(resolve))
function setup(config = { enabled: true }) {
  const events = [], calls = [], stops = [], records = [], commands = [], listeners = {}
  const consent = new Map(), deleted = []
  let scope, timer
  const stream = { stop: () => stops.push(true) }
  class Recorder {
    state = "inactive"
    constructor(stream, options) {
      assert.equal(options.mimeType, "audio/webm;codecs=opus")
      records.push(this)
    }
    start(ms) {
      assert.equal(ms, 500)
      this.state = "recording"
    }
    stop() {
      this.state = "inactive"
      queueMicrotask(() => this.onstop())
    }
    chunk(size) { this.ondataavailable({ data: new Blob([new Uint8Array(size)]) }) }
  }
  const root = {
    fetch: async (url, init) => {
      calls.push([url, init])
      return Response.json(url === "/api/info" ? { dictation: config } : { text: " final " })
    },
    caches: {
      keys: async () => ["openchat-stt-old", "openchat-stt-new", "other"],
      delete: async (name) => deleted.push(name),
    },
    addEventListener(name, fn) { listeners[name] = fn },
    removeEventListener(name) { delete listeners[name] },
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    setInterval(fn, ms) { assert.equal(ms, 100); timer = fn; return 1 },
    MediaRecorder: Recorder,
  }
  const engine = {
    STT_MODEL_VERSION: "new", STT_MODEL_TOTAL_BYTES: 10,
    setStorageScope: (owner) => { scope = owner },
    readConsent: () => consent.get(scope),
    writeConsent: (decision) => consent.set(scope, { decision, totalBytes: 10, version: "new" }),
    clearConsent: () => consent.delete(scope),
    currentCacheName: () => "openchat-stt-new",
    isLocalModelCached: async () => false,
    pickMimeType: () => "audio/webm;codecs=opus",
    stopTracks: (stream) => stream.stop(),
    teardownSession(s) { s.stream.stop(); timer = null },
    attachMeter() {},
    clearTimer() { timer = null },
    recordedBlob: (s) => new Blob(s.chunks, { type: "audio/webm" }),
    createLocalSession(cacheName, callbacks) {
      assert.equal(cacheName, "openchat-stt-new")
      return {
        async load() {
          commands.push("load")
          callbacks.onProgress({ loaded: 2, total: 10, resumed: true })
          callbacks.onReady()
        },
        async transcribe(blob, language) {
          commands.push(["transcribe", blob.size, language])
          throw Object.assign(new Error("private"), { code: "model_unavailable" })
        },
        cancel() { commands.push("cancel") },
      }
    },
  }
  const api = client(root, async () => engine)
  const mount = (visit, owner = "a") => api.mount(visit, owner, (raw) => events.push(JSON.parse(raw)))
  return { api, root, engine, mount, events, calls, consent, deleted, commands, records, stops, listeners, tick: () => timer() }
}

test("info coalesces, caches valid disabled answers and retries missing/failed ones", async () => {
  const f = setup({ enabled: false })
  f.mount(1)
  f.mount(2)
  await settle()
  f.mount(3)
  await settle()
  assert.deepEqual(f.calls.map(([url]) => url), ["/api/info"])
  assert.deepEqual(f.events, [])
  assert.equal(f.records.length, 0)
  let count = 0
  f.root.fetch = async () => {
    if (++count === 1) throw new TypeError("private")
    return Response.json(count === 2 ? {} : { dictation: { enabled: true } })
  }
  for (const id of [4, 5, 6, 7]) { f.mount(id, "b"); await settle() }
  assert.equal(count, 3)
  assert.deepEqual(f.events.map((e) => e.type), ["config", "config"])
})

test("scope and versioned cache maintenance never load weights; stale writes ignored", async () => {
  const f = setup({ enabled: true, local: { available: true } })
  f.mount(1)
  await settle()
  assert.deepEqual(f.deleted, ["openchat-stt-old"])
  assert.deepEqual(f.commands, [])
  f.api.command(1, 0, "declined")
  f.mount(2, "b")
  await settle()
  f.api.command(1, 0, "accepted")
  assert.equal(f.events.at(-1).consent, undefined)
  assert.deepEqual(f.consent.get("a"), { decision: "declined", version: "new", totalBytes: 10 })
  assert.equal(f.consent.has("b"), false)
  f.api.command(2, 0, "accepted")
  f.api.command(2, 0, "load")
  await settle()
  assert.deepEqual(f.events.at(-2), { type: "progress", loaded: 2, total: 10, resumed: true, seq: 0 })
  assert.equal(f.events.at(-1).type, "ready")
  f.api.command(2, 1, "forget")
  await settle()
  assert.deepEqual(f.deleted.slice(-2), ["openchat-stt-old", "openchat-stt-new"])
  assert.equal(f.consent.has("b"), false)
  assert.equal(f.events.at(-1).type, "forgot")
  const cache = await readFile(new URL("../../web/src/dictation/local-cache.ts", import.meta.url), "utf8")
  assert.match(cache, /CONSENT_KEY = "openchat.stt.consent"/)
  assert.match(cache, /scopedStorage/)
})

test("cap drops overflowing chunk; local failure does not upload until Rune chooses fallback", async () => {
  const f = setup()
  f.mount(1)
  await settle()
  f.api.command(1, 1, "start", 120, 6)
  await settle()
  f.tick()
  f.records[0].chunk(5)
  f.records[0].chunk(2)
  await settle()
  assert.deepEqual(f.events.at(-2), { type: "stopping", limit: "size", seq: 1 })
  assert.deepEqual(f.events.at(-1), { type: "captured", bytes: 5, seq: 1 })
  assert.equal(f.stops.length, 1)
  f.api.command(1, 1, "local")
  await settle()
  assert.deepEqual(f.commands, [["transcribe", 5, "en"], "cancel"])
  assert.deepEqual(f.events.at(-1), { type: "localError", code: "model_unavailable", seq: 1 })
  assert.equal(f.calls.length, 1)
  f.api.command(1, 1, "upload")
  await settle()
  const [url, init] = f.calls[1]
  assert.equal(url, "/api/transcribe")
  assert.equal(init.method, "POST")
  assert.equal(init.body.size, 5)
  assert.equal(init.headers["content-type"], "audio/webm")
  assert.deepEqual(f.events.at(-1), { type: "result", text: "final", seq: 1 })
})

test("dispose stops live and late-granted tracks, removes listeners, drops pending results", async () => {
  const f = setup()
  f.mount(1)
  await settle()
  f.api.command(1, 1, "start", 10, 5)
  f.api.dispose(1)
  await settle()
  assert.equal(f.stops.length, 1)
  assert.deepEqual(f.listeners, {})
  assert.equal(f.records.length, 0)
  f.mount(2)
  await settle()
  f.listeners.pointerdown({ button: 0, isPrimary: true, pointerId: 3 })
  f.api.command(2, 1, "start", 10, 5)
  await settle()
  f.listeners.pointercancel({ pointerId: 3, type: "pointercancel" })
  await settle()
  assert.equal(f.events.at(-1).type, "cancel")
  f.api.dispose(2)
  assert.equal(f.stops.length, 2)
  f.mount(3)
  await settle()
  f.api.command(3, 1, "start", 10, 5)
  await settle()
  f.records.at(-1).chunk(3)
  f.api.command(3, 1, "stop")
  await settle()
  f.api.command(3, 1, "upload")
  f.api.dispose(3)
  await settle()
  assert.equal(f.calls.at(-1)[1].signal.aborted, true)
  assert.equal(f.events.at(-1).type, "captured")
})

test("missing engine, permission denial and server failures expose only stable codes", async () => {
  const f = setup()
  const missing = client(f.root, async () => { throw new Error("private") })
  missing.mount(1, "a", (raw) => f.events.push(JSON.parse(raw)))
  await settle()
  assert.equal(f.events.at(-1).unsupported, true)
  missing.command(1, 1, "start", 120, 10)
  await settle()
  assert.equal(f.events.length, 1)
  assert.equal(f.records.length, 0)
  missing.dispose(1)
  f.mount(2)
  await settle()
  const devices = f.root.navigator.mediaDevices
  const grant = devices.getUserMedia
  devices.getUserMedia = async () => { throw new DOMException("private", "NotAllowedError") }
  f.api.command(2, 1, "start", 120, 10)
  await settle()
  assert.deepEqual(f.events.at(-1), { type: "captureError", code: "NotAllowedError", seq: 1 })
  devices.getUserMedia = grant
  f.api.command(2, 2, "start", 120, 10)
  await settle()
  f.records.at(-1).chunk(2)
  f.api.command(2, 2, "stop")
  await settle()
  f.root.fetch = async () => Response.json({ error: { code: "private", message: "private" } }, { status: 413 })
  f.api.command(2, 2, "upload")
  await settle()
  assert.deepEqual(f.events.at(-1), { type: "serverError", status: 413, code: "", seq: 2 })
  assert.ok(!JSON.stringify(f.events).includes("private"))
})

test("probe rejects missing recorder or media devices before a permission request", async () => {
  for (const part of ["recorder", "devices", "mime"]) {
    const f = setup()
    let requested = false
    f.root.navigator.mediaDevices.getUserMedia = () => { requested = true }
    if (part === "recorder") delete f.root.MediaRecorder
    if (part === "devices") delete f.root.navigator.mediaDevices
    if (part === "mime") f.engine.pickMimeType = () => null
    f.mount(1)
    await settle()
    f.api.command(1, 1, "start", 120, 10)
    await settle()
    assert.equal(f.events.at(-1).unsupported, true)
    assert.equal(requested, false)
  }
})

async function capture(f) {
  f.mount(1)
  await settle()
  f.api.command(1, 1, "start", 120, 10)
  await settle()
  f.records[0].chunk(3)
  f.api.command(1, 1, "stop")
  await settle()
}

test("direct upload and retry autodetect regardless of UI language", async () => {
  for (const language of ["de", "en"]) {
    const f = setup({ enabled: true, server: { available: true } })
    await capture(f)
    const urls = []
    f.root.fetch = async (url) => {
      urls.push(url)
      return new Response(null, { status: 503 })
    }
    for (const seq of [1, 2]) {
      f.api.command(1, seq, "upload", 120, 10, language)
      await settle()
      assert.equal(f.events.at(-1).type, "serverError")
    }
    assert.deepEqual(urls, ["/api/transcribe", "/api/transcribe"])
  }
})

test("only local uses UI language; server fallback autodetects", async () => {
  for (const language of ["de", "en"]) {
    const f = setup({ enabled: true, local: { available: true }, server: { available: true } })
    await capture(f)
    f.api.command(1, 1, "local", 120, 10, language)
    await settle()
    assert.deepEqual(f.commands[0], ["transcribe", 3, language])
    f.api.command(1, 1, "upload", 120, 10, language)
    await settle()
    assert.equal(f.calls[1][0], "/api/transcribe")
  }
})

test("no upload without server capability", async () => {
  for (const server of [undefined, { available: false }]) {
    const f = setup({ enabled: true, local: { available: true }, server })
    await capture(f)
    for (const seq of [1, 2]) {
      f.api.command(1, seq, "upload", 120, 10, "de")
      await settle()
      assert.equal(f.events.at(-1).code, "stt_unavailable")
      assert.equal(f.calls.length, 1)
    }
  }
})

test("terminal cancellation during real client decode never creates another worker", async () => {
  const url = new URL("../../web/src/dictation/local-transcriber.ts", import.meta.url)
  const source = await readFile(url, "utf8")
  assert.throws(() => guardSession(source.replace("ensureWorker", "renamed")), /cancellation seam/)
  // Use the same guarded TS as the Vite graph, with a file base for Worker URLs.
  // Node's strip-only loader cannot lower a TS constructor parameter property.
  const js = stripTypeScriptTypes(guardSession(source)
    .replace("constructor(readonly code: string)", "constructor(code: string)")
    .replace("super(code)", "super(code); this.code = code"))
    .replaceAll("import.meta.url", JSON.stringify(url.href))
  const { createLocalSession } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`)
  for (const op of ["cancel", "forget", "dispose", "identity", "complete"]) {
    const f = setup({ enabled: true, local: { available: true } })
    f.engine.createLocalSession = createLocalSession
    const decoding = Promise.withResolvers()
    const started = Promise.withResolvers()
    const requests = []
    let created = 0, terminated = 0, writes = 0
    globalThis.AudioContext = class {
      decodeAudioData() { started.resolve(); return decoding.promise }
      async close() {}
    }
    globalThis.Worker = class {
      constructor() { created++ }
      terminate() { terminated++ }
      postMessage(message) {
        requests.push(message)
        const load = message.type === "load"
        if (!load) writes++
        const data = load ? { type: "ready" } : { type: "result", text: "done" }
        queueMicrotask(() => this.onmessage({ data }))
      }
    }
    try {
      await capture(f)
      f.api.command(1, 1, "local", 120, 10, "de")
      await started.promise
      if (op === "dispose") f.api.dispose(1)
      else if (op === "identity") f.mount(2, "b")
      else if (op !== "complete") f.api.command(1, 2, op)
      decoding.resolve({ length: 1, numberOfChannels: 1, sampleRate: 16000, getChannelData: () => [0] })
      await settle()
      assert.equal(created, 1, op)
      assert.deepEqual(requests[0], { type: "load", cacheName: "openchat-stt-new" })
      if (op === "complete") {
        assert.equal(requests[1].type, "transcribe")
        assert.equal(requests[1].language, "de")
        assert.equal(f.events.at(-1).text, "done")
      } else {
        assert.equal(terminated, 1)
        assert.equal(writes, 0)
        assert.equal(requests.length, 1)
        assert.ok(!f.events.some((event) => event.type === "result" || event.type === "localError"))
      }
    } finally {
      delete globalThis.Worker
      delete globalThis.AudioContext
    }
  }
})

test("UI test ids and status roles remain represented in the native dock", async () => {
  const native = await readFile(new URL("./chat_screen/dictation/view.rs", import.meta.url), "utf8")
  const ids = [
    "dictation",
    "dictation-path",
    "dictation-delete-model",
    "dictation-use-local",
    "dictation-progress",
    "dictation-busy",
    "dictation-notice",
    "dictation-error",
    "dictation-retry",
    "dictation-consent",
    "dictation-consent-download",
    "dictation-consent-server",
    "dictation-consent-cancel",
    "dictation-pill",
    "dictation-elapsed",
    "dictation-level",
    "dictation-stop",
    "dictation-cancel",
  ]
  for (const id of ids) assert.ok(native.includes(`"${id}"`), id)
  for (const role of ["status", "alert", "meter"]) {
    assert.ok(native.includes(`.role("${role}")`), role)
  }
  for (const method of ["label", "help", "checked", "busy", "aria_disabled", "range_value"]) {
    assert.ok(native.includes(`.${method}(`), method)
  }
})
