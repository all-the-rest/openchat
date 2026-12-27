import assert from "node:assert/strict"
import test from "node:test"
import { openchatFetch } from "./bridge.js"

function manualTimer() {
  let callback
  let delay
  let cleared = false
  return {
    setTimeout(handler, timeout) {
      callback = handler
      delay = timeout
      return 1
    },
    clearTimeout(id) {
      if (id === 1) cleared = true
    },
    fire() {
      callback()
    },
    get delay() {
      return delay
    },
    get cleared() {
      return cleared
    },
  }
}

function bridge(fetchImpl, timer) {
  const root = {
    location: { href: "https://chat.example.test/settings" },
    fetch: fetchImpl,
    setTimeout: timer.setTimeout.bind(timer),
    clearTimeout: timer.clearTimeout.bind(timer),
  }
  return (request) => openchatFetch(request, root)
}

const request = { method: "GET", url: "/api/test", body: null }

test("fetch timeout aborts a request that never resolves", async () => {
  const timer = manualTimer()
  let signal
  const fetch = bridge((_url, options) => {
    signal = options.signal
    return new Promise(() => {})
  }, timer)
  const pending = fetch(request)

  await Promise.resolve()
  assert.ok(timer.delay > 0 && timer.delay <= 60_000)
  timer.fire()

  await assert.rejects(pending, (error) => error.message === "bridge fetch failed")
  assert.equal(signal.aborted, true)
  assert.equal(timer.cleared, true)
})

test("fetch timeout aborts and cancels a stalled response reader", async () => {
  const timer = manualTimer()
  let signal
  let reads = 0
  let cancellations = 0
  const fetch = bridge((_url, options) => {
    signal = options.signal
    return Promise.resolve({
      status: 200,
      body: {
        getReader() {
          return {
            read() {
              reads += 1
              return new Promise(() => {})
            },
            cancel() {
              cancellations += 1
              return Promise.resolve()
            },
            releaseLock() {},
          }
        },
      },
    })
  }, timer)
  const pending = fetch(request)

  for (let turn = 0; turn < 5 && reads === 0; turn += 1) {
    await Promise.resolve()
  }
  assert.equal(reads, 1)
  timer.fire()

  await assert.rejects(pending, (error) => error.message === "bridge fetch failed")
  assert.equal(signal.aborted, true)
  assert.equal(cancellations, 1)
  assert.equal(timer.cleared, true)
})

test("fetch clears its timeout after a response or fetch rejection", async () => {
  const successTimer = manualTimer()
  const successfulFetch = bridge(async () => ({ status: 200, body: null }), successTimer)
  assert.deepEqual(await successfulFetch(request), { status: 200, body: "" })
  assert.equal(successTimer.cleared, true)

  const rejectionTimer = manualTimer()
  const rejectingFetch = bridge(async () => {
    throw new Error("private fetch detail")
  }, rejectionTimer)
  await assert.rejects(
    rejectingFetch(request),
    (error) => error.message === "bridge fetch failed",
  )
  assert.equal(rejectionTimer.cleared, true)
})
