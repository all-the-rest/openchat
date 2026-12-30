// Single-use renderer. No user-controlled host callbacks, paths or options.
import { createEngine } from "bloodpdf"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"

const MAX_HTML_BYTES = 200_000
const MAX_PDF_BYTES = 700 * 1024
const MAX_PAGES = 100
const MEMORY_BYTES = 32 * 1024 * 1024
const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
function checkedBytes(path, hash) {
  const bytes = readFileSync(path)
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("integrity")
  return bytes
}

async function main() {
  const wasm = checkedBytes(fileURLToPath(import.meta.resolve("bloodpdf/bloodpdf.wasm")),
    "25c3b363c37181b5a7d674b35eac9641fbccbb03fd75c8b1b83960a60ff27d1d")
  const module = new WebAssembly.Module(wasm)
  if (WebAssembly.Module.imports(module).length !== 0) throw Error("imports")
  const font = checkedBytes(FONT, "57f73e11f51999432bf7ab22ce55b6f945d5eca1bf824404cfa9ec2e3718c84e")
  globalThis.fetch = () => { throw Error("network disabled") }
  // The parent validates UTF-8 bytes before starting this private process.
  const input = []
  let length = 0
  for await (const chunk of process.stdin) {
    length += chunk.length
    if (length > MAX_HTML_BYTES) { process.exitCode = 3; return }
    input.push(chunk)
  }
  if (!length) throw Error("empty")
  const html = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(input))
  const engine = await createEngine(module, { maxMemoryBytes: MEMORY_BYTES })
  try {
    engine.registerFont({ family: "DejaVu Sans", weight: 400, data: font })
    const { pdf, pageCount } = engine.renderDetailed(html, {
      pageSize: "A4", margin: "15mm", css: 'body {font-family:"DejaVu Sans"}',
    })
    if (!pageCount || pageCount > MAX_PAGES || pdf.length > MAX_PDF_BYTES) {
      process.exitCode = 3
      return
    }
    process.stdout.write(pdf)
  } finally { engine.dispose() }
}

main().catch(() => { process.exitCode = 2 })
