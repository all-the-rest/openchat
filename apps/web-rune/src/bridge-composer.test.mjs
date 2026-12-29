import assert from "node:assert/strict"
import test from "node:test"
import { openchatPickFiles, openchatUploadFile } from "./bridge.js"

test("picker selects multiple files; cancel returns no files", async () => {
  const files = [new Blob(["a"]), new Blob(["b"])]
  for (const cancelled of [false, true]) {
    const input = {
      dataset: {}, files,
      click() {
        assert.equal(this.type, "file")
        assert.equal(this.multiple, true)
        assert.equal(this.dataset.testid, "attachment-input")
        if (cancelled) this.oncancel()
        else this.onchange()
      },
    }
    const result = await openchatPickFiles({ document: { createElement: () => input } })
    assert.deepEqual(result, cancelled ? [] : files)
  }
})

test("session upload sends the raw blob and only returns the stored name or error code", async () => {
  const file = Object.assign(new Blob(["abc"]), { name: "a & b.txt" })
  let status = 201
  const root = {
    location: { href: "https://example.test/" },
    async fetch(url, opts) {
      assert.equal(url, "https://example.test/api/sessions/a%2Fb/files?name=a+%26+b.txt")
      assert.equal(opts.method, "POST")
      assert.equal(opts.body, file)
      assert.equal(opts.headers["Content-Type"], "application/octet-stream")
      assert.equal(opts.redirect, "error")
      assert.equal(opts.credentials, "same-origin")
      return Response.json({ name: "stored.txt", error: { code: "quota_exceeded" } }, { status })
    },
  }
  assert.deepEqual(JSON.parse(await openchatUploadFile("a/b", file, root)), { name: "stored.txt" })
  status = 413
  assert.deepEqual(JSON.parse(await openchatUploadFile("a/b", file, root)), { code: "quota_exceeded" })
  await assert.rejects(openchatUploadFile("..", file, root))
})

test("draft reads distinguish confirmed absence from unavailable storage", async () => {
  const { openchatStorageGet } = await import("./bridge.js")
  const host = Symbol.for("openchat.rune.bridge.host")
  const key = "openchat.rune.draft.alice:a"
  const backing = new Map([[key, "original"]])
  const root = { [host]: { storage: { getItem() { throw new Error("private detail") } } } }
  assert.throws(() => openchatStorageGet(key, root), { message: "storage unavailable" })
  assert.throws(() => openchatStorageGet(key, {}), { message: "storage unavailable" })
  root[host].storage.getItem = (name) => backing.get(name) ?? null
  assert.equal(openchatStorageGet(key, root), "original")
  assert.equal(openchatStorageGet("absent", root), null)
})
