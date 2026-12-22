/**
 * Capped response-body readers for Hans calls (openchat#221).
 *
 * A hostile or broken host must never make the BFF buffer an unbounded body:
 * every read counts raw bytes, aborts past the caller's cap and cancels the
 * stream on failure. JSON and binary responses share the same reader.
 */
import { BackendError } from "./errors"

function oversizedError(label: string): BackendError {
  return new BackendError("unavailable", `Hans backend ${label} oversized`)
}

function readWithSignal(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array> | "aborted"> {
  if (!signal) return reader.read()
  if (signal.aborted) return Promise.resolve("aborted")
  return new Promise((resolve, reject) => {
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      signal.removeEventListener("abort", onAbort)
      resolve("aborted")
    }
    signal.addEventListener("abort", onAbort, { once: true })
    reader.read().then(
      (result) => {
        if (settled) return
        settled = true
        signal.removeEventListener("abort", onAbort)
        resolve(result)
      },
      (error) => {
        if (settled) return
        settled = true
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

/** Reads a response body while counting raw bytes and aborting past the cap. */
export async function readCappedText(
  response: Response,
  maxBytes: number,
  label: string,
  signal?: AbortSignal,
): Promise<string> {
  const bytes = await readCappedBytes(response, maxBytes, label, signal)
  return new TextDecoder().decode(bytes)
}

/** Binary sibling of `readCappedText`: one capped read, never unbounded. */
export async function readCappedBytes(
  response: Response,
  maxBytes: number,
  label: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const body = response.body
  // No streaming body: never fall back to an unbounded `response.arrayBuffer()`
  // read. A body-less response (204-style) is empty by definition.
  if (!body) return new Uint8Array()
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  let finished = false
  try {
    for (;;) {
      const result = await readWithSignal(reader, signal)
      if (result === "aborted") {
        throw signal?.reason ?? new DOMException("Aborted", "AbortError")
      }
      if (result.done) {
        finished = true
        break
      }
      bytes += result.value.byteLength
      if (bytes > maxBytes) throw oversizedError(label)
      chunks.push(result.value)
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const out = new Uint8Array(bytes)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}
