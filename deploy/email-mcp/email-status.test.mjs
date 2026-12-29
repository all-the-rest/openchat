import test from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { createStatusTracker } from "./email-status.mjs"

test("only readiness for the current worker is acknowledged; same config advances revision without restart", async () => {
  const probes = [], statuses = [], timers = new Set()
  let clock = 100
  const tracker = createStatusTracker({
    probe: () => new Promise(resolve => probes.push(resolve)),
    publish: status => statuses.push(status),
    log() {},
    now: () => clock,
    delay(fn) { timers.add(fn); return fn },
    cancel(fn) { timers.delete(fn) },
  })
  const a = new EventEmitter(), b = new EventEmitter()
  tracker.launched({ key: "a", revision: "a1" }, a)
  assert.equal(statuses.at(-1).ready, false)
  a.emit("close")
  tracker.launched({ key: "b", revision: "b1" }, b)
  probes.shift()(true) // stale result from a
  await Promise.resolve()
  assert.equal(statuses.at(-1).revision, "b1")
  assert.equal(statuses.at(-1).ready, false)
  probes.shift()(true)
  await Promise.resolve()
  assert.deepEqual(statuses.at(-1), { version: 1, revision: "b1", ready: true, updatedAt: 100 })
  clock = 200
  tracker.unchanged({ key: "b", revision: "b2" })
  assert.deepEqual(statuses.at(-1), { version: 1, revision: "b2", ready: true, updatedAt: 100 })
  assert.equal(timers.size, 1)
  b.emit("close")
  assert.equal(statuses.at(-1).ready, false)
  assert.equal(timers.size, 0)
})
