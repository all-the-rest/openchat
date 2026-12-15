import { BackendError } from "./errors"

export const MAX_SSE_FRAME_BYTES = 16 * 1024 * 1024
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000

export type HansFrame = Record<string, unknown>
export type HansFrameHandler = (frame: HansFrame) => boolean | void

export interface HansSseOptions {
  /** Max wait for the next chunk/frame; resets on every chunk. Default 300 s. */
  idleTimeoutMs?: number
  /** Stops the reader when the run is interrupted or cancelled. */
  signal?: AbortSignal
  /** Aborts the underlying request on timeout or frame overflow. */
  abort?: () => void
}

function parseFrame(frame: string): HansFrame | undefined {
  const data: string[] = []
  for (const line of frame.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue
    let value = line.slice(5)
    if (value.startsWith(" ")) value = value.slice(1)
    data.push(value)
  }
  if (data.length === 0) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(data.join("\n"))
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (typeof record.type !== "string") return undefined
  return record
}

function timedOutError(): BackendError {
  return new BackendError("unavailable", "Hans backend timed out")
}

function oversizedError(): BackendError {
  return new BackendError("unavailable", "Hans backend stream frame oversized")
}

/**
 * Reads Hans' SSE framing (`data: {json}` frames separated by blank lines).
 * Malformed JSON or frames without a string `type` are skipped; returning
 * `false` from the handler stops the stream and cancels the body. The idle
 * deadline resets on every chunk and frame, and frames over 16 MiB abort.
 */
export async function readHansSse(
  response: Response,
  onFrame: HansFrameHandler,
  options: HansSseOptions = {},
): Promise<void> {
  const body = response.body
  if (!body) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const signal = options.signal
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS
  let buffer = ""
  let bufferBytes = 0
  let stopped = false
  let finished = false
  let timedOut = false

  const dispatch = (frame: string): boolean => {
    if (encoder.encode(frame).length > MAX_SSE_FRAME_BYTES) {
      options.abort?.()
      throw oversizedError()
    }
    const parsed = parseFrame(frame)
    if (!parsed) return true
    return onFrame(parsed) !== false
  }

  const readNext = (): Promise<ReadableStreamReadResult<Uint8Array> | "aborted"> => {
    if (signal?.aborted) return Promise.resolve("aborted")
    return new Promise((resolve, reject) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const cleanup = () => {
        if (timer !== undefined) clearTimeout(timer)
        signal?.removeEventListener("abort", onAbort)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve("aborted")
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      if (idleTimeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return
          settled = true
          cleanup()
          timedOut = true
          options.abort?.()
          reject(timedOutError())
        }, idleTimeoutMs)
      }
      reader.read().then(
        (result) => {
          if (settled) return
          settled = true
          cleanup()
          resolve(result)
        },
        (error) => {
          if (settled) return
          settled = true
          cleanup()
          reject(error)
        },
      )
    })
  }

  try {
    while (!stopped) {
      const next = await readNext()
      if (next === "aborted") {
        stopped = true
        break
      }
      if (next.done) {
        finished = true
        break
      }
      buffer += decoder.decode(next.value, { stream: true })
      bufferBytes += next.value.byteLength
      let match = /\r?\n\r?\n/.exec(buffer)
      while (match) {
        const frame = buffer.slice(0, match.index)
        const consumed = buffer.slice(0, match.index + match[0].length)
        buffer = buffer.slice(match.index + match[0].length)
        bufferBytes = Math.max(0, bufferBytes - encoder.encode(consumed).length)
        if (frame.trim().length > 0 && !dispatch(frame)) {
          stopped = true
          break
        }
        match = /\r?\n\r?\n/.exec(buffer)
      }
      if (stopped) break
      if (bufferBytes > MAX_SSE_FRAME_BYTES) {
        options.abort?.()
        throw oversizedError()
      }
    }
    if (!stopped) {
      buffer += decoder.decode()
      if (buffer.trim().length > 0) dispatch(buffer)
    }
  } catch (error) {
    if (timedOut) throw timedOutError()
    if (error instanceof BackendError) throw error
    if (signal?.aborted) return
    throw error
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
