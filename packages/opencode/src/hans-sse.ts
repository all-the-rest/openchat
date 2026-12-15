import { BackendError } from "./errors"

export const MAX_SSE_FRAME_BYTES = 16 * 1024 * 1024
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000

export type HansFrame = Record<string, unknown>
export type HansFrameHandler = (
  frame: HansFrame,
) => boolean | void | Promise<boolean | void>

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

/** Yields one event-loop turn so subscribers can drain mid-chunk; falls back
 * to a microtask where `setImmediate` is unavailable (non-Node runtimes). */
export function yieldTurn(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof setImmediate === "function") setImmediate(() => resolve(true))
    else queueMicrotask(() => resolve(true))
  })
}

/**
 * Reads Hans' SSE framing (`data: {json}` frames separated by blank lines).
 * Malformed JSON or frames without a string `type` are skipped; returning
 * `false` from the handler stops the stream and cancels the body. The idle
 * deadline resets on every chunk and frame, and frames over 16 MiB abort.
 *
 * Scanning is linear: a cursor resumes after the last scanned position (the
 * buffer is sliced once per chunk, never rescanned per frame), and the
 * pending frame's byte length is tracked from chunk sizes minus the exact
 * byte length of each consumed frame (one encode per frame).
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
  // Raw bytes not yet consumed, counted from chunk sizes; the decoder may
  // hold back a split multi-byte character (<4 bytes), so this is exact for
  // consumed frames and within a few bytes while a character is split.
  let pendingBytes = 0
  let scan = 0
  let stopped = false
  let finished = false
  let timedOut = false

  const dispatch = (
    frame: string,
    frameBytes: number,
  ): boolean | Promise<boolean> => {
    if (frameBytes > MAX_SSE_FRAME_BYTES) {
      options.abort?.()
      throw oversizedError()
    }
    const parsed = parseFrame(frame)
    if (!parsed) return true
    const result = onFrame(parsed)
    return result instanceof Promise ? result.then((value) => value !== false) : result !== false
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
      pendingBytes += next.value.byteLength
      // Consume every complete frame in this chunk from `start`, resuming
      // the scan where the previous chunk left off, then slice once.
      let start = 0
      for (;;) {
        const newline = buffer.indexOf("\n", scan)
        if (newline === -1) {
          scan = buffer.length
          break
        }
        // A blank line ends the frame: optional CR, then LF (LF/LF, LF/CRLF,
        // CRLF/LF and CRLF/CRLF all count, as the old regex did).
        let after = newline + 1
        if (buffer[after] === "\r") after += 1
        if (buffer[after] !== "\n") {
          if (after >= buffer.length) break
          scan = newline + 1
          continue
        }
        const frameEnd =
          newline > start && buffer[newline - 1] === "\r" ? newline - 1 : newline
        const frame = buffer.slice(start, frameEnd)
        // The blank-line terminator is ASCII, so its byte length is its
        // character count; one encode per frame covers the frame itself.
        const frameBytes = encoder.encode(frame).length
        pendingBytes = Math.max(0, pendingBytes - frameBytes - (after + 1 - frameEnd))
        scan = after + 1
        if (frame.trim().length > 0) {
          const cont = dispatch(frame, frameBytes)
          const keepGoing = cont instanceof Promise ? await cont : cont
          if (!keepGoing) {
            stopped = true
            break
          }
        }
        start = scan
      }
      if (start > 0) {
        buffer = buffer.slice(start)
        scan -= start
      }
      if (stopped) break
      if (pendingBytes > MAX_SSE_FRAME_BYTES) {
        options.abort?.()
        throw oversizedError()
      }
    }
    if (!stopped) {
      buffer += decoder.decode()
      if (buffer.trim().length > 0) {
        const cont = dispatch(buffer, encoder.encode(buffer).length)
        if (cont instanceof Promise) await cont
      }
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
