import { test } from "node:test"
import assert from "node:assert/strict"
import { openchatClaimShare } from "./bridge.js"

const token = "a".repeat(43)
test("authenticated one-time multipart claim preserves File bytes and first text fields", async () => {
  const form = new FormData()
  form.set("title", "title")
  form.append("text", "body")
  form.append("text", "ignored")
  form.append("files", "ignored")
  form.append("files", new File([new Uint8Array([0, 255])], "a.bin"))
  let consumed = false
  const root = { fetch(url, init) {
    assert.equal(url, `/api/share/stash/${token}`)
    assert.deepEqual(init, {
      method: "POST", credentials: "same-origin", body: "{}",
      headers: { "content-type": "application/json", accept: "multipart/form-data" },
    })
    if (consumed) return new Response(null, { status: 404 })
    consumed = true
    return new Response(form)
  } }
  const [title, body, url, files] = await openchatClaimShare(token, root)
  assert.deepEqual([title, body, url], ["title", "body", ""])
  assert.equal(files.length, 1)
  assert.equal(files[0].name, "a.bin")
  assert.deepEqual([...new Uint8Array(await files[0].arrayBuffer())], [0, 255])
  assert.equal(await openchatClaimShare(token, root), "expired")
})
test("network, invalid multipart and non-404 errors", async () => {
  await assert.rejects(openchatClaimShare(token, { fetch: () => Promise.reject(new Error()) }))
  await assert.rejects(openchatClaimShare(token, { fetch: () => new Response("bad") }))
  assert.equal(await openchatClaimShare(token, { fetch: () => new Response(null, { status: 401 }) }), "failed")
})
test("file count, per-file and aggregate caps", async () => {
  const max = 20 * 1024 * 1024
  const claim = (...sizes) => openchatClaimShare(token, {
    fetch: () => ({ ok: true, formData: () => ({ get: () => null, getAll: () => sizes.map(size => ({ size })) }) }),
  })
  assert.equal(await claim(...Array(11).fill(0)), "too_many")
  assert.equal(await claim(max + 1), "too_large")
  assert.equal(await claim(max, 1), "too_large")
  assert.equal((await claim(max, ...Array(9).fill(0)))[3].length, 10)
})
