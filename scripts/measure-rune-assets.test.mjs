import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./measure-rune-assets.mjs', import.meta.url))
function fixture(callback) {
  const dir = mkdtempSync(join(tmpdir(), 'openchat-size-inventory-'))
  try {
    const files = ['app.js', 'app_bg.wasm'].map(path => {
      const bytes = path.endsWith('.wasm')
        ? Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 0, 5, 4, 110, 97, 109, 101])
        : Buffer.from(`synthetic ${path}`)
      writeFileSync(join(dir, path), bytes)
      return { path, kind: 'entry', bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') }
    })
    writeFileSync(join(dir, 'assets.json'), JSON.stringify({ files }))
    const run = () => spawnSync(process.execPath, [script, dir, 'synthetic'], { encoding: 'utf8' })
    callback(dir, run, files)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('measures inventory and verifies declared hashes', () => fixture((_dir, run, files) => {
  const r = run()
  assert.equal(r.status, 0, r.stderr)
  const json = JSON.parse(r.stdout)
  assert.equal(json.label, 'synthetic')
  assert.equal(json.files.length, 3)
  assert.equal(json.totals.entry.raw, files.reduce((total, file) => total + file.bytes, 0))
  assert.ok(json.totals.entry.gzip6 > 0)
  assert.ok(json.totals.entry.brotli4 > 0)
  assert.deepEqual(json.mainWasmSections.sections, [{ kind: 'custom:name', raw: 7 }])
  assert.equal(json.mainWasmSections.raw, 15)
  assert.equal(json.mainWasmSections.headerBytes, 8)
}))

test('fails on changed and missing manifest assets', () => fixture((dir, run) => {
  writeFileSync(join(dir, 'app.js'), 'changed')
  const changed = run()
  assert.notEqual(changed.status, 0)
  assert.match(changed.stderr, /Manifest mismatch/)
  rmSync(join(dir, 'app.js'))
  const missing = run()
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /Missing manifest members/)
}))


test('rejects a truncated wasm section rather than reporting invented sizes', () => fixture((dir, run) => {
  writeFileSync(join(dir, 'app_bg.wasm'), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 10, 20]))
  const truncated = run()
  assert.notEqual(truncated.status, 0)
  assert.match(truncated.stderr, /Truncated wasm section/)
}))
