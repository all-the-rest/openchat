import assert from "node:assert/strict"
import test from "node:test"
import { webcrypto } from "node:crypto"
import {
  openchatStreamStart as start,
  openchatStreamNext as next,
  openchatStreamStop as stop,
  openchatChatPrompt as prompt,
  openchatChatInterrupt as interrupt,
  openchatChatCancelQueued as cancel,
  openchatChatCompact as compact,
  openchatFetch,
  MAX_FETCH_RESPONSE_BYTES,
} from "./bridge.js"

const a = { subscription: "a" }
const b = { subscription: "b" }
const closed = { kind: "closed" }
const envelope = { type: "session.updated", id: "evt", created: 1, data: {} }
const raw = JSON.stringify(envelope)

function events(t) {
  const sources = []
  class EventSource {
    listeners = new Map()
    closed = false
    constructor(url) {
      this.url = url
      sources.push(this)
    }
    addEventListener(name, fn) { this.listeners.set(name, fn) }
    emit(name, data) { this.listeners.get(name)?.({ data }) }
    close() { this.closed = true }
  }
  t.after(() => {
    stop(a)
    stop(b)
  })
  const root = { EventSource }
  assert.deepEqual(start({ ...a, url: "https://evil.test" }, root), { accepted: true })
  return { root, sources, source: sources[0] }
}

test("one fixed stream, FIFO frames, native reconnect and pending stop", async (t) => {
  const { root, source, sources } = events(t)
  assert.equal(source.url, "/api/events")
  assert.deepEqual(start(a, root), { accepted: true })
  assert.equal(sources.length, 1)
  const pending = next(a)
  source.emit("open")
  source.emit("message", raw)
  source.emit("error", "secret")
  assert.equal(source.closed, false)
  source.emit("open")
  assert.deepEqual(await pending, { kind: "open" })
  assert.deepEqual(await next(a), { kind: "event", raw })
  assert.deepEqual(await next(a), { kind: "error" })
  assert.deepEqual(await next(a), { kind: "reconnected" })
  const end = next(a)
  assert.deepEqual(stop(a), { accepted: true })
  assert.equal(source.closed, true)
  assert.deepEqual(await end, closed)
  assert.deepEqual(await next(a), closed)
})

test("replacement terminates old waits; stale callbacks and mismatches cannot affect new stream", async (t) => {
  const { root, source, sources } = events(t)
  const pending = next(a)
  assert.deepEqual(start(b, root), { accepted: true })
  assert.deepEqual(await pending, closed)
  assert.equal(source.closed, true)
  source.emit("open")
  assert.deepEqual(await next(a), closed)
  assert.deepEqual(stop(a), { accepted: false })
  sources[1].emit("message", raw)
  assert.deepEqual(await next(b), { kind: "event", raw })
})

test("invalid subscriptions and unavailable sources fail closed", async () => {
  for (const request of [null, {}, { subscription: true }, { subscription: "" }]) {
    assert.deepEqual(start(request, {}), { accepted: false })
    assert.deepEqual(await next(request), closed)
    assert.deepEqual(stop(request), { accepted: false })
  }
  assert.deepEqual(start(a, {}), { accepted: false })
})

test("malformed and oversized messages never reach a waiter", async (t) => {
  const { source } = events(t)
  const pending = next(a)
  for (const data of [null, "{", "null", "{}", raw.replace(":1,", ":1e400,"),
    ...[{ id: 2 }, { type: null }, { created: "1" }, { data: null }, { data: "x" },
      { data: { x: "é".repeat(524288) } }].map((fields) => JSON.stringify({ ...envelope, ...fields }))]) {
    source.emit("message", data)
  }
  stop(a)
  assert.deepEqual(await pending, closed)
})

test("array data cannot enter the event queue", async (t) => {
  const { source } = events(t)
  for (const data of [[], [[{ id: "nested" }]]]) {
    source.emit("message", JSON.stringify({ ...envelope, data }))
  }
  source.emit("message", raw)
  assert.deepEqual(await next(a), { kind: "event", raw })
})

test("257th queued frame closes and discards the backlog", async (t) => {
  const { source } = events(t)
  for (let i = 0; i < 256; i++) source.emit("message", raw)
  assert.equal(source.closed, false)
  source.emit("error")
  assert.equal(source.closed, true)
  assert.deepEqual(await next(a), closed)
})

const session = { sessionID: "s /?#" }
const input = { ...session, text: " hello " }
const base = "https://chat.test/api/sessions/s%20%2F%3F%23/"
const failed = { ok: false, status: 0, code: null, pausedLike: false }

function host(result = { ok: true }, status = 200) {
  const calls = []
  return {
    calls,
    crypto: webcrypto,
    location: { href: "https://chat.test/settings" },
    fetch(url, { method, body, credentials, redirect }) {
      calls.push({ url, method, body, credentials, redirect })
      return Response.json(result, { status })
    },
  }
}

test("chat operations pin URL, method, credentials and allowlisted JSON", async () => {
  const root = host()
  const options = { delivery: "queue", model: "m", variant: "v", agent: "a" }
  assert.deepEqual(await prompt({ ...input, url: "https://evil.test", body: "secret" }, root),
    { ok: true, queued: false, notices: [] })
  await prompt({ ...input, ...options }, root)
  assert.deepEqual(await interrupt(session, root), { ok: true })
  assert.deepEqual(await cancel({ ...session, messageID: "m/1" }, root), { ok: true })
  root.fetch = (url, { method, body, credentials, redirect }) => {
    root.calls.push({ url, method, body, credentials, redirect })
    return Response.json({ ok: true, status: "accepted" })
  }
  assert.deepEqual(await compact(session, root), { ok: true })
  const { id } = JSON.parse(root.calls[4].body)
  assert.match(id, /^msg_compact_[a-f0-9]{32}$/)
  const call = (path, body, method = "POST") => ({
    url: base + path, method, body: JSON.stringify(body), credentials: "same-origin", redirect: "error",
  })
  assert.deepEqual(root.calls, [
    call("prompt", { text: input.text }),
    call("prompt", { text: input.text, ...options }),
    call("interrupt", {}),
    call("inbox/m%2F1", {}, "DELETE"),
    call("compact", { id }),
  ])
  await assert.rejects(openchatFetch({ url: "https://evil.test" }, root), /bridge fetch failed/)
  assert.equal(root.calls.length, 5)
})

test("invalid fields never dispatch", async () => {
  const root = host()
  for (const fields of [{ sessionID: "" }, { sessionID: ".." }, { sessionID: "a".repeat(257) },
    { text: 1 }, { text: "a".repeat(32001) }, { model: null }, { agent: false },
    { variant: "a".repeat(201) }, { delivery: "now" }]) {
    assert.deepEqual(await prompt({ ...input, ...fields }, root), failed)
  }
  assert.deepEqual(await cancel({ ...session, messageID: "" }, root), { ok: false })
  assert.deepEqual(await interrupt(null, root), { ok: false })
  assert.equal(root.calls.length, 0)
})

test("only notice keys, flags and bounded error codes cross the bridge", async () => {
  const notices = ["fallbackUsed", "contextCompacted", "contextCompactionFailed"]
  const root = host({ ok: true, queued: true, notices: [...notices, "secret", {}], token: "secret" })
  assert.deepEqual(await prompt(input, root), { ok: true, queued: true, notices })
  assert.deepEqual(await prompt(input, host({ ok: "secret" })), failed)
  for (const pausedLike of [true, false]) {
    const error = { code: "conflict", message: pausedLike ? "secret PAUSED" : "secret" }
    assert.deepEqual(await prompt(input, host({ error }, 409)),
      { ok: false, status: 409, code: "conflict", pausedLike })
  }
  for (const code of ["secret-garbage", "x".repeat(65), ["conflict"], 42, null]) {
    const error = { code, message: ["paused"] }
    assert.deepEqual(await prompt(input, host({ error }, 409)), { ...failed, status: 409 })
  }
})

test("network, timeout and oversized responses fail without exposing host errors", async () => {
  const root = host()
  root.fetch = () => { throw new Error("secret") }
  assert.deepEqual(await prompt(input, root), failed)
  assert.deepEqual(await interrupt(session, root), { ok: false })
  root.fetch = () => new Response("x".repeat(MAX_FETCH_RESPONSE_BYTES + 1))
  assert.deepEqual(await prompt(input, root), failed)
  root.fetch = () => new Promise(() => {})
  root.setTimeout = (fn) => queueMicrotask(fn)
  root.clearTimeout = () => {}
  assert.deepEqual(await prompt(input, root), failed)
})

test("non-prompt actions require an exact success envelope", async () => {
  for (const action of [interrupt, cancel, compact]) {
    for (const body of ["{", "null", "{}", '{"ok":false}', '{"ok":1}', '{"ok":true,"extra":1}']) {
      const root = { ...host(), fetch: () => new Response(body) }
      assert.deepEqual(await action({ ...session, messageID: "m" }, root), { ok: false })
    }
  }
})

test("compact accepts only the BFF status envelope", async () => {
  for (const status of ["accepted", "ended", "failed", "timeout"]) {
    const root = { ...host(), fetch: () => new Response(JSON.stringify({ ok: true, status })) }
    assert.deepEqual(await compact(session, root), { ok: true })
  }
  for (const body of [
    '{"ok":true}',
    '{"ok":true,"status":"done"}',
    '{"ok":true,"status":1}',
    '{"ok":true,"status":"accepted","extra":1}',
    '{"ok":false,"status":"accepted"}',
  ]) {
    const root = { ...host(), fetch: () => new Response(body) }
    assert.deepEqual(await compact(session, root), { ok: false })
  }
  for (const action of [interrupt, cancel]) {
    const root = { ...host(), fetch: () => new Response('{"ok":true,"status":"accepted"}') }
    assert.deepEqual(await action({ ...session, messageID: "m" }, root), { ok: false })
  }
})
