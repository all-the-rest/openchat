import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import test from "node:test"
import { supervise, readMailSnapshot, readMailRevision } from "./email-supervisor.mjs"

function fixture({ ready = true, failures = 0 } = {}) {
  const timers = new Set()
  const children = []
  const f = { ready, revision: 1, failures, finishes: 0, children, timers }
  f.supervisor = supervise({
    readSnapshot: () => f.ready ? { key: f.revision } : null,
    launch(snapshot) {
      if (f.failures > 0) {
        f.failures--
        throw Error("synthetic start failure")
      }
      assert.equal(children.filter(c => !c.closed).length, 0, "another child is live")
      const c = new EventEmitter()
      c.revision = snapshot.key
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
  f.revision = 2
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
  f.revision = 2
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

test("identical effective snapshots are accepted and invalid partial snapshots do not restart", () => {
  const f = { ready: true, revision: 1, finishes: 0, children: [], timers: new Set() }
  const accepted = []
  const supervisor = supervise({
    readSnapshot: () => f.ready ? { key: "effective", revision: f.revision } : null,
    launch(snapshot) {
      assert.equal(f.children.filter(c => !c.closed).length, 0, "another child is live")
      const c = new EventEmitter()
      c.revision = snapshot.revision
      c.signals = []
      c.closed = false
      c.kill = signal => { c.signals.push(signal); return true }
      c.close = () => { c.closed = true; c.emit("close") }
      f.children.push(c)
      return c
    },
    delay(fn) { f.timers.add(fn); return fn },
    cancel(fn) { f.timers.delete(fn) },
    acceptUnchanged: snapshot => accepted.push(snapshot.revision),
    finish() { f.finishes++ },
    log() {},
  })
  supervisor.start()
  f.revision = 2
  supervisor.changed()
  assert.deepEqual(f.children[0].signals, [])
  assert.deepEqual(accepted, [2])
  f.ready = false
  f.revision = 3
  supervisor.changed()
  assert.deepEqual(f.children[0].signals, [])
  f.ready = true
  supervisor.changed()
  assert.deepEqual(accepted, [2, 3])
  assert.deepEqual(f.children[0].signals, [])
})

test("launch returning null waits and retries without claiming a child", () => {
  const timers = new Set()
  const children = []
  let available = false
  const supervisor = supervise({
    readSnapshot: () => ({ key: "current" }),
    launch() {
      if (!available) return null
      const c = new EventEmitter()
      c.kill = () => {}
      c.close = () => c.emit("close")
      children.push(c)
      return c
    },
    delay(fn) { timers.add(fn); return fn },
    cancel(fn) { timers.delete(fn) },
    finish() {},
    log() {},
  })
  supervisor.start()
  assert.equal(children.length, 0)
  assert.equal(timers.size, 1)
  available = true
  const retry = timers.values().next().value
  timers.delete(retry)
  retry()
  assert.equal(children.length, 1)
  assert.equal(timers.size, 0)
})

test("an invalid source after an accepted restart stops rather than resurrects the old snapshot", () => {
  const f = fixture()
  f.revision = 2
  f.supervisor.changed()
  f.ready = false
  f.children[0].close()
  assert.equal(f.children.length, 1)
  assert.equal(f.timers.size, 1)
  f.ready = true
  f.revision = 3
  f.supervisor.changed()
  assert.equal(f.children[1].revision, 3)
})

const credentialName = "EMAIL_MCP_FIXTURE_PASSWORD"
function inputs() {
  const endpoint = {
    host: "fixture.invalid", port: 993, secure: true,
    auth: { user: "fixture", method: "password", passwordEnv: credentialName },
  }
  return {
    config: { accounts: { fixture: { imap: endpoint, smtp: endpoint } }, security: { send: { allow: [] } } },
    secrets: { [credentialName]: "synthetic-only" },
  }
}

test("snapshot rejects malformed JSON, missing referenced credential, and changing reads", () => {
  const { config, secrets } = inputs()
  const cfg = () => JSON.stringify(config)
  const sec = () => JSON.stringify(secrets)
  assert.equal(readMailSnapshot(cfg, () => "{"), null)
  assert.equal(readMailSnapshot(cfg, () => "{}"), null)
  let calls = 0
  assert.equal(readMailSnapshot(cfg, () => ++calls === 1 ? sec() : "{}"), null)
  const accepted = readMailSnapshot(cfg, sec)
  assert.ok(accepted)
  assert.deepEqual(accepted.secrets, secrets)
  assert.equal(readMailSnapshot(() => JSON.stringify(config, null, 2), sec).key, accepted.key)
})

test("explicit valid account removal changes the snapshot and does not inject orphan credentials", () => {
  const { config, secrets } = inputs()
  const sec = () => JSON.stringify(secrets)
  const active = readMailSnapshot(() => JSON.stringify(config), sec)
  config.accounts = {}
  const removed = readMailSnapshot(() => JSON.stringify(config), sec)
  assert.ok(removed)
  assert.notEqual(active.key, removed.key)
  assert.deepEqual(removed.secrets, {})
})

test("single revision envelope is read once and rejects wrong version or incomplete secrets", () => {
  const { config, secrets } = inputs()
  const envelope = { version: 1, revision: "a".repeat(32), config, secrets }
  let reads = 0
  const accepted = readMailRevision(() => { reads++; return JSON.stringify(envelope) })
  assert.ok(accepted)
  assert.equal(reads, 1)
  assert.equal(accepted.revision, envelope.revision)
  assert.deepEqual(accepted.secrets, secrets)
  assert.equal(readMailRevision(() => JSON.stringify({ ...envelope, version: 2 })), null)
  assert.equal(readMailRevision(() => JSON.stringify({ ...envelope, secrets: {} })), null)
  assert.equal(readMailRevision(() => JSON.stringify({ ...envelope, revision: "not-a-revision" })), null)
  const identical = readMailRevision(() => JSON.stringify({ ...envelope, revision: "b".repeat(32) }))
  assert.equal(identical.key, accepted.key)
})
