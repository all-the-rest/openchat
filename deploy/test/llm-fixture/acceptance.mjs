import assert from "node:assert/strict"
import { setTimeout as sleep } from "node:timers/promises"

const base = "http://bff:8787"
const authorization = `Basic ${Buffer.from("fixture:fixture-bff-password").toString("base64")}`

async function ready(url) {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try { if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return } catch {}
    await sleep(500)
  }
  throw new Error(`Not ready: ${url}`)
}
async function json(path, method = "GET", body) {
  const response = await fetch(base + path, {
    method,
    headers: { authorization, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  })
  assert.ok(response.ok, `${method} ${path}: HTTP ${response.status}`)
  return response.json()
}
await ready("http://fixture:8080/readyz")
await ready("http://hans:8787/api/health")
await ready(`${base}/healthz`)
const userText = "OpenChat cross-process fixture request"
const reply = "OpenChat fixture answer"
const session = await json("/api/sessions", "POST", { title: "Fixture chat" })
assert.equal(typeof session.id, "string")
assert.ok(session.id.length)
const path = `/api/sessions/${encodeURIComponent(session.id)}`
const accepted = await json(`${path}/prompt`, "POST", { text: userText })
assert.equal(accepted.ok, true)
assert.equal(typeof accepted.messageID, "string")
let completed = false
for (let attempt = 0; attempt < 25; attempt++) {
  const page = await json(`${path}/messages/page?limit=10`)
  assert.ok(Array.isArray(page.messages))
  const content = m => m.parts.filter(p => p.type === "text").map(p => p.text).join("\n\n")
  if (page.messages.some(m => m.role === "assistant" && content(m) === reply)) {
    assert.ok(page.messages.some(m => m.role === "user" && m.id === accepted.messageID && content(m) === userText))
    completed = true
    break
  }
  await sleep(1000)
}
assert.ok(completed, "Expected exact persisted assistant reply")
const fixture = await fetch("http://fixture:8080/_fixture/state", { signal: AbortSignal.timeout(5000) })
assert.ok(fixture.ok)
assert.deepEqual(await fixture.json(), { consumed: 1, remaining: 0, mismatches: 0 })
console.log("PASS real OpenChat BFF → pinned backend-only Hans → pinned local model fixture: exact request/reply and one consumed step")
