// Single-use renderer. No user-controlled host callbacks, paths or options.
import { createEngine } from "bloodpdf"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"

const MAX_HTML_BYTES = 200_000
const MAX_INPUT_BYTES = 8 * 1024 * 1024
const MAX_PDF_BYTES = 700 * 1024
const MAX_PAGES = 100
const MEMORY_BYTES = 32 * 1024 * 1024
const FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
function checkedBytes(path, hash) {
  const bytes = readFileSync(path)
  if (createHash("sha256").update(bytes).digest("hex") !== hash) throw Error("integrity")
  return bytes
}

// The SDK's unresolved-resource warning does not include the source. Detect
// reserved asset references even when no images were selected; leave the
// legacy ordinary remote/file URL canary behavior unchanged. Decode ASCII
// URI/entity forms conservatively (never use the resulting string as a path).
function mentionsAssetReference(html) {
  let decoded = html
  for (let pass = 0; pass < 2; pass++) {
    decoded = decoded.replace(/&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));?/gi, (match, hex, decimal) => {
      const code = hex ? Number.parseInt(hex, 16) : Number(decimal)
      return code <= 127 ? String.fromCharCode(code) : match
    }).replace(/&colon;/gi, ":").replace(/&(?:Tab|NewLine);/gi, "")
      .replace(/%([0-9a-f]{2})/gi, (match, hex) => {
        const code = Number.parseInt(hex, 16)
        return code <= 127 ? String.fromCharCode(code) : match
      })
  }
  decoded = decoded.replace(/[\x00-\x20\x7f]+/g, " ")
  return /bloodpdf\s*:/i.test(decoded) ||
    /(?:src\s*=|url\s*\()\s*["']?asset-/i.test(decoded)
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
    if (length > MAX_INPUT_BYTES) { process.exitCode = 3; return }
    input.push(chunk)
  }
  if (!length) throw Error("empty")
  const { html, assets } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(input)))
  if (typeof html !== "string" || Buffer.byteLength(html) > MAX_HTML_BYTES ||
      !Array.isArray(assets) || assets.length > 4) throw Error("input")
  const keys = new Set()
  let total = 0
  const engine = await createEngine(module, { maxMemoryBytes: MEMORY_BYTES })
  try {
    engine.registerFont({ family: "DejaVu Sans", weight: 400, data: font })
    for (const asset of assets) {
      if (typeof asset.key !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(asset.key) ||
          keys.has(asset.key) || !["image/png", "image/jpeg"].includes(asset.mime)) throw Error("asset")
      const data = Buffer.from(asset.data, "base64")
      total += data.length
      if (!data.length || data.length > 2 * 1024 * 1024 || total > 4 * 1024 * 1024 ||
          createHash("sha256").update(data).digest("hex") !== asset.sha256) throw Error("asset")
      keys.add(asset.key)
      engine.registerImage("asset-" + asset.key, data)
    }
    const { pdf, pageCount, warnings } = engine.renderDetailed(html, {
      pageSize: "A4", margin: "15mm", css: 'body {font-family:"DejaVu Sans"}',
    })
    if ((assets.length || mentionsAssetReference(html)) && warnings.some(warning => warning.includes("source unresolved"))) throw Error("unresolved asset")
    if (!pageCount || pageCount > MAX_PAGES || pdf.length > MAX_PDF_BYTES) {
      process.exitCode = 3
      return
    }
    process.stdout.write(pdf)
  } finally { engine.dispose() }
}

main().catch(() => { process.exitCode = 2 })
