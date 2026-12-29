import { test } from "node:test"
import assert from "node:assert/strict"
import { media, protocol } from "./viewer.js"

function harness() {
  const target = {}
  const events = []
  let time = 0
  const bridge = protocol("id", "dark", "de", "nonce", (...args) => events.push(args), () => time)
  const send = (type, extra = {}, source = target) =>
    bridge.message({ source, data: { type: `artifact:${type}`, nonce: "nonce", ...extra } }, target)
  return { bridge, send, events, tick: (ms) => { time += ms } }
}
test("init belongs to one load, one WindowProxy and one nonce", () => {
  const { bridge, send, events } = harness()
  assert.equal(bridge.init(), undefined)
  send("ready")
  assert.ok(bridge.load())
  assert.deepEqual(bridge.init(), { type: "artifact:init", id: "id", nonce: "nonce", theme: "dark", locale: "de" })
  send("ready", {}, {})
  send("ready", { nonce: "wrong" })
  send("result", {}, null)
  send("unknown")
  assert.deepEqual(events, [])
  send("ready")
  assert.equal(bridge.init(), undefined)
  assert.equal(bridge.load(), false)
  send("result", { text: "revoked" })
  assert.deepEqual(events, [["ready"]])
})
test("resize accepts only finite numbers and clamps pixels", () => {
  const { bridge, send, events } = harness()
  bridge.load()
  for (const height of [NaN, Infinity, "123", 0, 100.6, 5000]) send("resize", { height })
  assert.deepEqual(events, [["resize", 80], ["resize", 101], ["resize", 4000]])
})
test("results are bounded in UTF-8, rate limited and never interpreted as markup", () => {
  const { bridge, send, events, tick } = harness()
  bridge.load()
  const cycle = {}
  cycle.self = cycle
  for (const payload of [{ data: cycle }, { text: 1 }, { title: false }, { text: "😀".repeat(16384) }]) send("result", payload)
  send("result", { title: "😀".repeat(220), text: "<img>", data: [1], ignored: 42 })
  tick(499)
  send("result")
  assert.equal(events.length, 1)
  assert.deepEqual(JSON.parse(events[0][1]), { title: "😀".repeat(200), text: "<img>", data: [1] })
  assert.equal(events[0][2], "[\n  1\n]")
  tick(1)
  send("result")
  assert.equal(events.length, 2)
})

test("frame lifetime: posts twice more, revokes after navigation and cleans up", () => {
  const hostKey = Symbol.for("openchat.rune.bridge.host")
  const saved = new Map()
  function stub(key, value) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  const posts = []
  const notices = []
  const timers = new Map()
  const slot = new EventTarget()
  const frame = {
    style: {}, dataset: {},
    contentWindow: { postMessage: (packet, target) => posts.push({ packet, target }) },
  }
  slot.style = {}
  let removed = false
  let unregistered = false
  slot.remove = () => { removed = true }
  function load() {
    const event = new Event("load")
    Object.defineProperty(event, "target", { value: frame })
    slot.dispatchEvent(event)
  }
  try {
    stub("window", new EventTarget())
    stub("document", {
      body: { append() {} }, createElement: () => slot, querySelector: () => null,
    })
    stub("requestAnimationFrame", () => 1)
    stub("cancelAnimationFrame", () => {})
    stub("setTimeout", (fn, ms) => { timers.set(ms, fn); return ms })
    stub("clearTimeout", (ms) => timers.delete(ms))
    stub(hostKey, {
      trustedViewerUrl: () => true,
      registerViewerSlot: () => () => { unregistered = true },
    })
    const dispose = media("app", "url", "id", "pin", "title", "de", "2099-01-01", true, (...args) => notices.push(args))
    slot.firstElementChild = frame
    load()
    assert.ok(!timers.has(10000))
    timers.get(1000)()
    timers.get(2000)()
    assert.equal(posts.length, 3)
    assert.match(posts[0].packet.nonce, /^[0-9a-f]{32}$/)
    assert.equal(posts[0].target, "*")
    assert.deepEqual(posts[2], posts[0])
    load()
    assert.equal(notices[0][0], "error")
    dispose()
    assert.ok(removed && unregistered)
    load()
    assert.equal(notices.length, 1)
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})
