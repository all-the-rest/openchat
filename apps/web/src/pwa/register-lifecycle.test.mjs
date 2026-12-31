import assert from "node:assert/strict"
import test from "node:test"
import { requestReload, subscribeWaiting } from "./register.ts"
import { setStreamActive } from "./stream-signal.ts"

function harness(t) {
  function worker() {
    return Object.assign(new EventTarget(), {
      state: "installed",
      messages: [],
      postMessage(value) { this.messages.push(value) },
    })
  }
  const waiting = worker()
  const old = worker()
  const registration = Object.assign(new EventTarget(), { waiting, installing: null })
  const container = Object.assign(new EventTarget(), {
    ready: Promise.resolve(registration),
    controller: old,
  })
  let reloads = 0
  const globals = {
    navigator: { serviceWorker: container },
    window: { location: { reload() { reloads++ } } },
  }
  const originals = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  t.after(() => {
    waiting.state = "redundant"
    waiting.dispatchEvent(new Event("statechange"))
    setStreamActive(false)
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    }
  })
  return {
    waiting, old, registration, container, worker,
    reloads: () => reloads,
    controlled(by) {
      registration.waiting = null
      container.controller = by
      container.dispatchEvent(new Event("controllerchange"))
    },
  }
}

test("explicit update waits for the selected controller and reloads just once", (t) => {
  const h = harness(t)
  requestReload(h.waiting)
  requestReload(h.waiting)
  assert.deepEqual(h.waiting.messages, [{ type: "SKIP_WAITING" }])
  assert.equal(h.reloads(), 0)
  h.container.dispatchEvent(new Event("controllerchange"))
  assert.equal(h.reloads(), 0)
  h.controlled(h.waiting)
  assert.equal(h.reloads(), 1)
  h.container.dispatchEvent(new Event("controllerchange"))
  assert.equal(h.reloads(), 1)
})

test("update requested while idle never reloads over a turn that starts before activation", (t) => {
  const h = harness(t)
  setStreamActive(true)
  requestReload(h.waiting)
  assert.deepEqual(h.waiting.messages, [])
  setStreamActive(false)
  requestReload(h.waiting)
  setStreamActive(true)
  h.controlled(h.waiting)
  assert.equal(h.reloads(), 0)
  setStreamActive(false)
  assert.equal(h.reloads(), 1)
})

test("obsolete waiting worker can be replaced without silently reloading", (t) => {
  const h = harness(t)
  requestReload(h.waiting)
  h.waiting.state = "redundant"
  h.waiting.dispatchEvent(new Event("statechange"))
  const next = h.worker()
  h.registration.waiting = next
  requestReload(next)
  assert.deepEqual(next.messages, [{ type: "SKIP_WAITING" }])
  assert.equal(h.reloads(), 0)
  h.controlled(next)
  assert.equal(h.reloads(), 1)
})

test("worker activation in another tab clears the waiting notice without a reload", async (t) => {
  const h = harness(t)
  const published = []
  const unsubscribe = subscribeWaiting(worker => published.push(worker))
  await h.container.ready
  assert.deepEqual(published, [h.waiting])
  h.controlled(h.waiting)
  assert.deepEqual(published, [h.waiting, null])
  assert.equal(h.reloads(), 0)
  unsubscribe()
  h.container.dispatchEvent(new Event("controllerchange"))
  assert.deepEqual(published, [h.waiting, null])
})

test("nonresponsive activation expires without reloading and a later click can retry", (t) => {
  const h = harness(t)
  t.mock.timers.enable({ apis: ["setTimeout"] })
  requestReload(h.waiting)
  t.mock.timers.tick(15_000)
  assert.equal(h.reloads(), 0)
  requestReload(h.waiting)
  assert.deepEqual(h.waiting.messages, [{ type: "SKIP_WAITING" }, { type: "SKIP_WAITING" }])
  h.controlled(h.waiting)
  assert.equal(h.reloads(), 1)
})

test("an installing worker still publishes when waiting; teardown ignores late state changes", async (t) => {
  const h = harness(t)
  h.registration.waiting = null
  h.registration.installing = h.waiting
  const published = []
  const unsubscribe = subscribeWaiting(worker => published.push(worker))
  await h.container.ready
  assert.deepEqual(published, [null])
  h.registration.installing = null
  h.registration.waiting = h.waiting
  h.waiting.dispatchEvent(new Event("statechange"))
  assert.deepEqual(published, [null, h.waiting])
  unsubscribe()
  h.waiting.dispatchEvent(new Event("statechange"))
  assert.deepEqual(published, [null, h.waiting])
})

test("later cancels only the requested page reload; stale cancellation cannot disturb a new request", (t) => {
  const h = harness(t)
  const cancel = requestReload(h.waiting)
  assert.equal(typeof cancel, "function")
  cancel()
  h.controlled(h.waiting)
  assert.equal(h.reloads(), 0)
  const next = h.worker()
  h.registration.waiting = next
  requestReload(next)
  cancel()
  requestReload(next)
  assert.deepEqual(next.messages, [{ type: "SKIP_WAITING" }])
  h.controlled(next)
  assert.equal(h.reloads(), 1)
})
