import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

// Read one already-built, synthetic/public Rune bundle. This is a size
// inventory, not an HTTP/browser startup benchmark or a build operation.
const [rootArg, label] = process.argv.slice(2)
if (!rootArg || !label) {
  console.error('Usage: node measure-rune-assets.mjs <built-rune-directory> <label>')
  process.exit(2)
}
const root = resolve(rootArg)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const manifestBytes = readFileSync(join(root, 'assets.json'))
const manifest = JSON.parse(manifestBytes)
const declared = new Map((manifest.files ?? []).map(file => [file.path, file]))
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return files(path)
    return entry.isFile() ? [path] : []
  })
}
// Inventory the raw sections of the actual linked module, never execute it.
// A data section is not a synonym for removable assets: Rust constants,
// strings and runtime tables can also live there.
function wasmSections(bytes) {
  if (!bytes.subarray(0, 8).equals(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]))) {
    throw new Error('Invalid wasm header')
  }
  function u32(offset, end) {
    let value = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      if (offset >= end) throw new Error('Truncated wasm section')
      const byte = bytes[offset++]
      value += (byte & 127) * 2 ** shift
      if (value > 0xffffffff) throw new Error('Invalid wasm section length')
      if (!(byte & 128)) return [value, offset]
    }
    throw new Error('Invalid wasm section length')
  }
  const sections = []
  const names = { 1: 'type', 2: 'import', 3: 'function', 4: 'table', 5: 'memory',
    6: 'global', 7: 'export', 8: 'start', 9: 'element', 10: 'code', 11: 'data',
    12: 'data_count', 13: 'tag' }
  let offset = 8
  while (offset < bytes.length) {
    const start = offset
    const id = bytes[offset++]
    const [length, payload] = u32(offset, bytes.length)
    const end = payload + length
    if (end > bytes.length) throw new Error('Truncated wasm section')
    let kind = names[id] ?? `section-${id}`
    if (id === 0) {
      const [nameLength, nameStart] = u32(payload, end)
      if (nameStart + nameLength > end) throw new Error('Truncated wasm custom section name')
      kind = `custom:${bytes.toString('utf8', nameStart, nameStart + nameLength)}`
    }
    sections.push({ kind, raw: end - start })
    offset = end
  }
  return { headerBytes: 8, sections, raw: bytes.length,
    note: 'Raw section sizes including record framing; data is not an asset attribution.' }
}
const report = []
let mainWasmSections
for (const file of files(root).sort()) {
  const name = relative(root, file).replaceAll('\\', '/')
  const bytes = readFileSync(file)
  if (name === 'app_bg.wasm') mainWasmSections = wasmSections(bytes)
  const recorded = declared.get(name)
  const digest = sha256(bytes)
  if (recorded && (recorded.bytes !== bytes.length || recorded.sha256 !== digest)) {
    throw new Error(`Manifest mismatch: ${name}`)
  }
  declared.delete(name)
  report.push({ name, kind: recorded?.kind ?? (name.startsWith('assets/') ? 'worker-output' : 'other'), raw: bytes.length,
    gzip6: gzipSync(bytes, { level: 6 }).length,
    brotli4: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length,
    sha256: digest })
}
if (declared.size) throw new Error(`Missing manifest members: ${[...declared.keys()].join(', ')}`)
for (const entry of ['app.js', 'app_bg.wasm']) if (!report.some(file => file.name === entry)) throw new Error(`Missing entry: ${entry}`)
const totals = Object.fromEntries([...new Set(report.map(file => file.kind))].sort().map(kind => [kind,
  report.filter(file => file.kind === kind).reduce((s, f) => ({ raw: s.raw + f.raw, gzip6: s.gzip6 + f.gzip6, brotli4: s.brotli4 + f.brotli4 }), { raw: 0, gzip6: 0, brotli4: 0 })]))
console.log(JSON.stringify({ label, node: process.version, zlib: process.versions.zlib, manifestSha256: sha256(manifestBytes), totals, mainWasmSections, files: report,
  limitation: 'Compression estimates per independent local resource; not wire bytes, load order, browser compilation, or startup latency.' }, null, 2))
