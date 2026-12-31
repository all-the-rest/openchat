import assert from "node:assert/strict"
import test from "node:test"
import {
  openchatStreamStart as start,
  openchatStreamNext as next,
  openchatStreamStop as stop,
} from "./bridge.js"

const a = { subscription: "a" }
const b = { subscription: "b" }
const closed = { kind: "closed" }
const raw = JSON.stringify({ type: "session.updated", id: "evt", created: 1, data: {} })

function observedTarget(fields) {
  const target = Object.assign(new EventTarget(), fields)
  const listeners = new Map()
  const add = target.addEventListener.bind(target)
  const remove = target.removeEventListener.bind(target)
  target.addEventListener = (name, listener) => {
    if (!listeners.has(name)) listeners.set(name, new Set())
    listeners.get(name).add(listener)
    add(name, listener)
  }
  target.removeEventListener = (name, listener) => {
    listeners.get(name)?.delete(listener)
    remove(name, listener)
  }
  target.listenerCount = () => [...listeners.values()].reduce((sum, group) => sum + group.size, 0)
  return target
}

function events(t, api = { start, stop }) {
  const sources = []
  let extraRequests = 0
  class EventSource {
    listeners = new Map()
    closed = false
    readyState = 0
    constructor() { sources.push(this) }
    addEventListener(name, fn) { this.listeners.set(name, fn) }
    emit(name, data) {
      if (name === "open") this.readyState = 1
      if (name === "error") this.readyState = 0
      this.listeners.get(name)?.({ data })
    }
    close() { this.closed = true; this.readyState = 2 }
  }
  const root = observedTarget({
    EventSource,
    navigator: { onLine: true },
    document: observedTarget({ visibilityState: "visible" }),
    fetch: () => { extraRequests++; throw Error("synthetic unexpected request") },
  })
  t.after(() => {
    api.stop(a); api.stop(b)
    assert.equal(extraRequests, 0)
  })
  assert.deepEqual(api.start(a, root), { accepted: true })
  return { root, sources, source: sources[0] }
}

test("foreground and online resume trigger one reconciliation on an already-open stream", async (t) => {
  const { root, source, sources } = events(t)
  source.emit("open")
  assert.deepEqual(await next(a), { kind: "open" })

  root.document.visibilityState = "hidden"
  root.document.dispatchEvent(new Event("visibilitychange"))
  root.navigator.onLine = false
  root.dispatchEvent(new Event("offline"))
  root.navigator.onLine = true
  root.dispatchEvent(new Event("online")) // still hidden
  root.document.visibilityState = "visible"
  root.document.dispatchEvent(new Event("visibilitychange"))
  root.dispatchEvent(new Event("pageshow"))
  root.dispatchEvent(new Event("online"))
  source.emit("message", raw)
  assert.deepEqual(await next(a), { kind: "reconnected" })
  assert.deepEqual(await next(a), { kind: "event", raw })
  assert.equal(sources.length, 1)

  // A restored page can be suspended without a visibility event.
  root.dispatchEvent(new Event("pagehide"))
  root.dispatchEvent(new Event("pageshow"))
  source.emit("message", raw)
  assert.deepEqual(await next(a), { kind: "reconnected" })
  assert.deepEqual(await next(a), { kind: "event", raw })
})

test("resume while reconnecting waits for native open; a terminal source recovers once", async (t) => {
  const { root, source } = events(t)
  source.emit("open")
  assert.deepEqual(await next(a), { kind: "open" })
  source.emit("error")
  assert.deepEqual(await next(a), { kind: "error" })
  root.navigator.onLine = false
  root.dispatchEvent(new Event("offline"))
  root.navigator.onLine = true
  root.dispatchEvent(new Event("online"))
  source.emit("open")
  source.emit("message", raw)
  assert.deepEqual(await next(a), { kind: "reconnected" })
  assert.deepEqual(await next(a), { kind: "event", raw })

  root.document.visibilityState = "hidden"
  root.document.dispatchEvent(new Event("visibilitychange"))
  source.readyState = 2
  root.document.visibilityState = "visible"
  root.document.dispatchEvent(new Event("visibilitychange"))
  assert.equal(source.closed, true)
  assert.deepEqual(await next(a), closed)
})

test("initial connection after a suspended page reconciles, including bfcache event order", async (t) => {
  const { root, source } = events(t)
  root.document.visibilityState = "hidden"
  root.document.dispatchEvent(new Event("visibilitychange"))
  root.dispatchEvent(new Event("pagehide"))
  root.dispatchEvent(new Event("pageshow")) // restored before visibility
  root.document.visibilityState = "visible"
  root.document.dispatchEvent(new Event("visibilitychange")) // still connecting
  source.emit("open")
  source.emit("message", raw)
  assert.deepEqual(await next(a), { kind: "reconnected" })
  assert.deepEqual(await next(a), { kind: "event", raw })
})

test("replacement and stop discard the previous subscription's lifecycle watch", async (t) => {
  const { root, source, sources } = events(t)
  source.emit("open")
  assert.deepEqual(await next(a), { kind: "open" })
  assert.equal(root.listenerCount(), 4)
  assert.equal(root.document.listenerCount(), 1)
  const pending = next(a)
  assert.deepEqual(start(b, root), { accepted: true })
  assert.equal(root.listenerCount(), 4)
  assert.equal(root.document.listenerCount(), 1)
  assert.deepEqual(await pending, closed)
  assert.equal(source.closed, true)
  const replacement = sources[1]
  replacement.emit("open")
  assert.deepEqual(await next(b), { kind: "open" })
  root.dispatchEvent(new Event("pagehide"))
  root.dispatchEvent(new Event("pageshow"))
  replacement.emit("message", raw)
  assert.deepEqual(await next(b), { kind: "reconnected" })
  assert.deepEqual(await next(b), { kind: "event", raw })
  assert.deepEqual(stop(b), { accepted: true })
  assert.equal(root.listenerCount(), 0)
  assert.equal(root.document.listenerCount(), 0)
  root.dispatchEvent(new Event("pagehide"))
  root.dispatchEvent(new Event("pageshow"))
  assert.deepEqual(await next(b), closed)
})

test("native reconnect while hidden still reconciles once on foreground", async (t) => {
  const { root, source } = events(t)
  source.emit("open")
  assert.deepEqual(await next(a), { kind: "open" })
  root.document.visibilityState = "hidden"
  root.document.dispatchEvent(new Event("visibilitychange"))
  source.emit("error")
  source.emit("open")
  assert.deepEqual(await next(a), { kind: "error" })
  assert.deepEqual(await next(a), { kind: "reconnected" })
  root.document.visibilityState = "visible"
  root.document.dispatchEvent(new Event("visibilitychange"))
  root.dispatchEvent(new Event("pageshow"))
  source.emit("message", raw)
  assert.deepEqual(await next(a), { kind: "reconnected" })
  assert.deepEqual(await next(a), { kind: "event", raw })
})

test("independent tab modules reconcile their own foreground transitions, without sends", async (t) => {
  const first = await import("./bridge.js?tab-one")
  const second = await import("./bridge.js?tab-two")
  const x = events(t, { start: first.openchatStreamStart, stop: first.openchatStreamStop })
  const y = events(t, { start: second.openchatStreamStart, stop: second.openchatStreamStop })
  x.source.emit("open")
  y.source.emit("open")
  assert.deepEqual(await first.openchatStreamNext(a), { kind: "open" })
  assert.deepEqual(await second.openchatStreamNext(a), { kind: "open" })
  x.root.dispatchEvent(new Event("pagehide"))
  x.root.dispatchEvent(new Event("pageshow"))
  y.source.emit("message", raw)
  assert.deepEqual(await first.openchatStreamNext(a), { kind: "reconnected" })
  assert.deepEqual(await second.openchatStreamNext(a), { kind: "event", raw })
  assert.equal(x.sources.length, 1)
  assert.equal(y.sources.length, 1)
})
