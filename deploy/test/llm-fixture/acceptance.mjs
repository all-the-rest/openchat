// Real HTTP to the Rune BFF, Hans and fixture on the CI-only internal bridge.
// Intentionally no SDK/mock/fake backend, no login to any real account.
import assert from "node:assert/strict"

const bff = "http://openchat-bff:8787"
const auth = "Basic " + Buffer.from("fixture-user:fixture-password").toString("base64")

async function json(base, path, init = {}, expected = 200) {
  const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(20000) })
  const raw = await response.text()
  assert.equal(response.status, expected, path + " " + raw.slice(0, 500))
  return JSON.parse(raw)
}

async function ready(base, path) {
  const end = Date.now() + 40000
  while (Date.now() < end) {
    try {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(1000) })
      if (response.ok) return
    } catch { /* container not ready */ }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error("not ready: " + base + path)
}

const headers = { authorization: auth, "content-type": "application/json" }

await ready("http://fixture-openai:8080", "/readyz")
await ready("http://fixture-anthropic:8080", "/readyz")
await ready("http://fixture-hans:8787", "/api/health")
await ready(bff, "/healthz")
const denied = await fetch(bff + "/api/sessions", { signal: AbortSignal.timeout(5000) })
assert.equal(denied.status, 401)
const info = await json(bff, "/api/info", { headers })
assert.equal(info.server.mode, "hans")
const models = await json(bff, "/api/models", { headers })
assert(models.some(model => model.id === "fixture-openai"))
assert(models.some(model => model.id === "fixture-anthropic"))

for (const kind of ["openai", "anthropic"]) {
  const session = await json(bff, "/api/sessions", {
    method: "POST", headers,
    body: JSON.stringify({ title: "synthetic " + kind, model: "fixture-" + kind, agent: "general" }),
  })
  assert(typeof session.id === "string" && session.id.length > 0)
  const path = "/api/sessions/" + encodeURIComponent(session.id)
  const prompt = await json(bff, path + "/prompt", {
    method: "POST", headers,
    body: JSON.stringify({ text: "synthetic BFF " + kind, model: "fixture-" + kind }),
  })
  assert.equal(prompt.ok, true)
  const deadline = Date.now() + 20000
  let messages
  do {
    messages = await json(bff, path + "/messages", { headers })
    if (messages.some(m => m.parts.some(p => p.type === "text" && p.text === "bff " + kind + " complete"))) break
    await new Promise(resolve => setTimeout(resolve, 200))
  } while (Date.now() < deadline)
  assert(messages.some(m => m.role === "user" && m.parts.some(p => p.type === "text" && p.text === "synthetic BFF " + kind)))
  const parts = messages.flatMap(m => m.parts)
  const tool = parts.find(p => p.type === "tool" && p.name === "code")
  assert.equal(tool?.status, "success")
  assert(tool?.output.includes("bff-" + kind + "-code-result"))
  assert(parts.some(p => p.type === "text" && p.text === "bff " + kind + " complete"))
  const fixture = await json("http://fixture-" + kind + ":8080", "/_fixture/state")
  assert.deepEqual(fixture, { consumed: 2, remaining: 0, mismatches: 0 })
  console.log(kind + ": BFF → real Hans → fixture transcript/tool result verified")
}
