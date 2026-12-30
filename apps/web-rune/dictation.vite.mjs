// Build the existing non-React recorder + worker graph alongside the wasm
// snippets. Relative worker URLs work under both /rune/ and standalone builds.
import { fileURLToPath } from "node:url"

// The shared client permits reuse after cancel(), even across an awaited
// decode. Rune discards cancelled sessions permanently. Guard the private
// dispatch seam in this bundle only, until the shared TS client can expose
// cancellation at cutover. Fail the build rather than silently lose the guard.
export function guardSession(source) {
  const edits = [
    ["let worker: Worker | null = null", "let cancelled = false"],
    ["function ensureWorker(): Worker {", 'if (cancelled) throw new LocalFailure("model_unavailable")'],
    ["cancel(): void {", "cancelled = true"],
  ]
  for (const [anchor, guard] of edits) {
    if (source.split(anchor).length !== 2) throw new Error("Review dictation cancellation seam")
    source = source.replace(anchor, `${anchor}\n    ${guard}`)
  }
  return source
}

export default {
  plugins: [{
    name: "dictation-terminal-cancel",
    enforce: "pre",
    transform(source, id) {
      if (id.split("?")[0].endsWith("/dictation/local-transcriber.ts")) return guardSession(source)
    },
  }],
  base: "./",
  publicDir: false,
  worker: { format: "es" },
  build: {
    emptyOutDir: false,
    rolldownOptions: {
      input: fileURLToPath(new URL("./src/dictation-engine.js", import.meta.url)),
      preserveEntrySignatures: "strict",
      output: { entryFileNames: "dictation-engine.js" },
    },
  },
}
