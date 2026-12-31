import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import test from "node:test"
import { supervise } from "./email-supervisor.mjs"

function fixture({ ready = true, failures = 0 } = {}) {
  const timers = new Set()
  const children = []
  const f = { ready, failures, finishes: 0, children, timers }
  f.supervisor = supervise({
    launch() {
      if (!f.ready) return null
      if (f.failures > 0) {
        f.failures--
        throw Error("synthetic start failure")
      }
      assert.equal(children.filter(c => !c.closed).length, 0, "another child is live")
      const c = new EventEmitter()
      c.signals = []
      c.closed = false
      c.kill = signal => { c.signals.push(signal); return true }
      c.close = () => { c.closed = true; c.emit("close") }
      children.push(c)
      return c
    },
    delay(fn) { timers.add(fn); return fn },
    cancel(fn) { timers.delete(fn) },
    finish() { f.finishes++ },
    log() {},
  })
  f.supervisor.start()
  return f
}

test("a config write wins over the outstanding startup timer", () => {
  const f = fixture({ ready: false })
  const [late] = f.timers
  assert.ok(late)
  f.ready = true
  f.supervisor.changed()
  late()
  assert.equal(f.children.length, 1)
  assert.equal(f.timers.size, 0)
})

test("config arrives during crash backoff; a queued retry cannot start a second child", () => {
  const f = fixture()
  f.children[0].close()
  const [late] = f.timers
  assert.ok(late)
  f.supervisor.changed()
  late()
  assert.equal(f.children.length, 2)
  assert.deepEqual(f.children[1].signals, [])
})

test("a burst coalesces until close, stale close cannot replace the new child", () => {
  const f = fixture()
  const old = f.children[0]
  const staleClose = old.listeners("close")[0]
  f.supervisor.changed()
  f.supervisor.changed()
  f.supervisor.start()
  assert.deepEqual(old.signals, ["SIGTERM"])
  assert.equal(f.children.length, 1)
  old.close()
  staleClose()
  f.supervisor.start()
  assert.equal(f.children.length, 2)
  assert.equal(f.timers.size, 0)
})

test("shutdown while retrying cancels future launches", () => {
  const f = fixture({ failures: 1 })
  const [late] = f.timers
  assert.ok(late)
  f.supervisor.shutdown("SIGTERM")
  f.supervisor.shutdown("SIGTERM")
  late()
  f.supervisor.changed()
  assert.equal(f.children.length, 0)
  assert.equal(f.timers.size, 0)
  assert.equal(f.finishes, 1)
})

test("shutdown waits for the current child, including during a restart", () => {
  const f = fixture()
  f.supervisor.changed()
  f.supervisor.shutdown("SIGINT")
  assert.equal(f.finishes, 0)
  assert.deepEqual(f.children[0].signals, ["SIGTERM", "SIGINT"])
  f.children[0].close()
  assert.equal(f.finishes, 1)
  assert.equal(f.timers.size, 0)
  assert.equal(f.children.length, 1)
})

test("an asynchronous process error waits for close before retrying", () => {
  const f = fixture()
  f.children[0].emit("error", Error("synthetic spawn error"))
  assert.equal(f.timers.size, 0)
  f.children[0].close()
  assert.equal(f.timers.size, 1)
})
