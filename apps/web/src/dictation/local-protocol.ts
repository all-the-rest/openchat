/**
 * Message protocol between the composer and the speech worker (issue #47).
 *
 * The protocol is deliberately tiny: the main thread sends `load` (consented
 * download) or `transcribe`, and the worker answers `ready`, `progress`,
 * `result` or `error`. Errors are stable codes only — no stack traces cross
 * the worker boundary. This module is free of browser globals so unit tests
 * can drive it with a stubbed pipeline, a stubbed fetch and an in-memory cache.
 */
import {
  STT_MODEL_DIR,
  STT_MODEL_FILES,
  STT_MODEL_TOTAL_BYTES,
  sttCacheKey,
} from "@openchat/contracts"

export type LocalErrorCode =
  | "model_unavailable"
  | "model_download_failed"
  | "out_of_memory"
  | "empty_transcript"
  | "unsupported"

export type LocalDevice = "webgpu" | "wasm"

export type WorkerRequest =
  | { type: "load"; cacheName: string }
  | {
      type: "transcribe"
      cacheName: string
      samples: Float32Array
      samplingRate: number
      language: string
    }

export type WorkerResponse =
  | { type: "ready"; device: LocalDevice }
  | { type: "progress"; loaded: number; total: number; resumed?: boolean }
  | { type: "result"; text: string; durationMs: number }
  | { type: "error"; code: LocalErrorCode }

/**
 * Whole-download progress, summed over every model file. A per-file counter
 * made the bar jump back to zero for each of the eleven files.
 */
export interface LocalProgress {
  loaded: number
  total: number
  /** At least one file continued from bytes stored by an earlier attempt. */
  resumed?: boolean
}

export interface LocalResult {
  text: string
  durationMs: number
}

export interface PipelineOptions {
  device: LocalDevice
  modelPath: string
  /** The only fetch Transformers.js may use; cache-backed and same-origin. */
  fetcher: FetchLike
}

export interface Transcriber {
  (samples: Float32Array, options: { sampling_rate: number; language?: string }): Promise<{
    text: string
  }>
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export interface CacheLike {
  match(key: string): Promise<Response | undefined>
  put(key: string, response: Response): Promise<unknown>
  /** Cache Storage can drop an entry; in-memory test caches may omit it. */
  delete?(key: string): Promise<boolean | void>
}

export interface WorkerDeps {
  createPipeline(options: PipelineOptions): Promise<Transcriber>
  fetchFile: FetchLike
  openCache(name: string): Promise<CacheLike>
  post(message: WorkerResponse): void
  now(): number
  hasWebGpu(): boolean
  hasWebAssembly(): boolean
}

/** Files whose absence is mapped to `model_unavailable`, never a stack trace. */
export function modelFilePaths(): string[] {
  return STT_MODEL_FILES.map((file) => sttCacheKey(file.path))
}

function errorCode(failure: unknown): LocalErrorCode {
  if (failure instanceof Error) {
    if (failure.name === "AbortError") return "model_unavailable"
    const message = failure.message.toLowerCase()
    if (message.includes("out of memory") || message.includes("oom") || message.includes("allocation")) {
      return "out_of_memory"
    }
    if (message.includes("unsupported-url") || message.includes("webassembly is not supported")) {
      return "unsupported"
    }
    if (message.includes("http-404") || message.includes("http-403") || message.includes("missing")) {
      return "model_unavailable"
    }
    if (message.includes("quota") || message.includes("network") || message.includes("fetch")) {
      return "model_download_failed"
    }
  }
  return "model_unavailable"
}

/** Partial downloads live beside completed files under a distinct key. */
const PARTIAL_PREFIX = "/partial"
/** Valid byte count stored in a partial entry (its body is the bytes). */
const PARTIAL_BYTES_HEADER = "x-partial-bytes"

function partialKey(key: string): string {
  return `${PARTIAL_PREFIX}${key}`
}

function concatBytes(chunks: readonly Uint8Array[], length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** Bytes received before an interruption, or undefined when none are stored. */
async function readPartial(cache: CacheLike, key: string): Promise<Uint8Array | undefined> {
  const stored = await cache.match(partialKey(key))
  if (!stored) return undefined
  const declared = Number(stored.headers.get(PARTIAL_BYTES_HEADER) ?? 0)
  if (!Number.isFinite(declared) || declared <= 0) return undefined
  const body = new Uint8Array(await stored.arrayBuffer())
  const length = Math.min(declared, body.byteLength)
  return length > 0 ? body.slice(0, length) : undefined
}

async function writePartial(cache: CacheLike, key: string, bytes: Uint8Array): Promise<void> {
  if (bytes.byteLength === 0) return
  await cache.put(
    partialKey(key),
    new Response(bytes.slice(), {
      headers: { [PARTIAL_BYTES_HEADER]: String(bytes.byteLength) },
    }),
  )
}

async function clearPartial(cache: CacheLike, key: string): Promise<void> {
  try {
    await cache.delete?.(partialKey(key))
  } catch {
    // Best effort: once the complete file is cached the partial is ignored.
  }
}

/** Keeps the caller's headers and asks for everything from `offset` on. */
function resumeInit(init: RequestInit | undefined, offset: number): RequestInit | undefined {
  if (offset <= 0) return init
  const headers = new Headers(init?.headers)
  headers.set("range", `bytes=${offset}-`)
  return { ...init, headers }
}

/** Total file size advertised by a (partial) response, if it says. */
function expectedTotal(response: Response, offset: number): number | undefined {
  const range = response.headers.get("content-range")
  const fromRange = range ? /\/(\d+)\s*$/.exec(range)?.[1] : undefined
  if (fromRange !== undefined) return Number(fromRange)
  const raw = response.headers.get("content-length")
  if (raw === null) return undefined
  const length = Number(raw)
  return Number.isFinite(length) ? offset + length : undefined
}

/**
 * A resumed 206 must describe exactly the range that was asked for: the same
 * start, a non-empty span and, when given, a total that still contains it.
 * Splicing bytes from another offset would silently corrupt the model file.
 */
function requireResumeRange(response: Response, offset: number): void {
  const raw = response.headers.get("content-range")?.trim()
  const match = raw ? /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(raw) : null
  if (!match) throw new Error("network: resumed response without a usable content-range")
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === "*" ? undefined : Number(match[3])
  if (start !== offset || end < start || (total !== undefined && total <= end)) {
    throw new Error(`network: resumed response does not match offset ${offset}`)
  }
  const declared = response.headers.get("content-length")
  if (declared !== null && Number(declared) !== end - start + 1) {
    throw new Error("network: resumed response length does not match its range")
  }
}

/**
 * Builds the worker message handler. `installFetch` is the only door through
 * which Transformers.js may read bytes: it admits same-origin `/models/`
 * paths, serves them from the versioned Cache Storage first, and streams a
 * download with progress only on a cache miss. An interrupted file keeps its
 * bytes under a partial key and continues with a `Range` request (#201).
 */
export function createMessageHandler(deps: WorkerDeps) {
  let transcriber: Transcriber | null = null
  let activeCacheName = ""
  let activeDevice: LocalDevice = "wasm"
  // Bytes known to be on disk, per model file, for the whole download. The
  // manifest is the denominator, so the bar spans all eleven files once.
  const fileBytes = new Map<string, number>()
  let lastPercent = -1
  // Once a file continued from stored bytes the progress line says so (#201).
  let resumed = false

  function reportProgress(force = false): void {
    let loaded = 0
    for (const bytes of fileBytes.values()) loaded += bytes
    const total = STT_MODEL_TOTAL_BYTES
    const percent = total > 0 ? Math.floor((loaded * 100) / total) : 0
    if (percent === lastPercent && !force) return
    lastPercent = percent
    deps.post({ type: "progress", loaded: Math.min(loaded, total), total, resumed })
  }

  // Progress only ever moves forward, even when a partial is discarded and the
  // file restarts: the bar must not jump backwards (#196, #201).
  function advance(key: string, bytes: number): void {
    if (bytes <= (fileBytes.get(key) ?? 0)) return
    fileBytes.set(key, bytes)
    reportProgress()
  }

  async function ensurePipeline(cacheName: string, device: LocalDevice): Promise<void> {
    if (transcriber && activeCacheName === cacheName) return

    const fetcher: FetchLike = async (input, init) => {
      const url = new URL(String(input), globalThis.location?.href ?? "http://localhost/")
      if (url.origin !== globalThis.location?.origin || !url.pathname.startsWith("/models/")) {
        throw new Error("unsupported-url: only same-origin /models/ files are allowed")
      }
      const key = `${url.pathname}${url.search}`
      const cache = await deps.openCache(cacheName)
      const hit = await cache.match(key)
      if (hit) {
        // A cached file is already complete: count it so the bar reflects the
        // real state after a partial download.
        advance(key, Number(hit.headers.get("content-length") ?? 0) || 0)
        return hit
      }

      const partial = await readPartial(cache, key)
      const offset = partial?.byteLength ?? 0
      const before = lastPercent
      if (offset > 0) resumed = true
      advance(key, offset)
      // A continuation is announced even when the percentage did not move.
      if (offset > 0 && lastPercent === before) reportProgress(true)

      const response = await deps.fetchFile(url, resumeInit(init, offset))
      if (!response.ok) {
        if (response.status === 416 && offset > 0) {
          // The stored bytes are already the whole file: finish without a body.
          const total = expectedTotal(response, 0)
          if (total !== undefined && total === offset) {
            const complete = new Response(partial!.slice(), {
              status: 200,
              headers: { "content-length": String(total) },
            })
            await cache.put(key, complete.clone())
            await clearPartial(cache, key)
            return complete
          }
          // An unusable partial would make every retry fail the same way.
          await clearPartial(cache, key)
        }
        throw new Error(`http-${response.status}: ${key}`)
      }
      // A range the caller asked for itself is not ours to assemble.
      if (offset === 0 && response.headers.get("content-range")) return response

      const reader = response.body?.getReader()
      if (!reader) {
        // A resumed response without a body cannot complete the file: never
        // return it as if it were the whole model.
        if (offset > 0) throw new Error(`network: empty resumed response ${key}`)
        await cache.put(key, response.clone())
        return response
      }

      // A server that ignores the range answers 200 with the whole file: drop
      // the partial and rebuild from zero rather than concatenating garbage.
      let chunks: Uint8Array[] = partial ? [partial] : []
      let loaded = offset
      if (offset > 0 && response.status !== 206) {
        chunks = []
        loaded = 0
        await clearPartial(cache, key)
      } else if (offset > 0) {
        // The 206 must continue exactly where the stored partial ends.
        requireResumeRange(response, offset)
      }
      const total = expectedTotal(response, loaded)

      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          loaded += value.byteLength
          advance(key, loaded)
        }
      } catch (failure) {
        // Keep what arrived; the next load continues from this offset.
        await writePartial(cache, key, concatBytes(chunks, loaded)).catch(() => undefined)
        throw failure
      }

      if (total !== undefined && loaded < total) {
        await writePartial(cache, key, concatBytes(chunks, loaded)).catch(() => undefined)
        throw new Error(`network: incomplete model download ${key}`)
      }
      const headers = new Headers(response.headers)
      headers.delete("content-range")
      if (total !== undefined) headers.set("content-length", String(total))
      const buffered = new Response(concatBytes(chunks, loaded), { status: 200, headers })
      await cache.put(key, buffered.clone())
      await clearPartial(cache, key)
      return buffered
    }

    let lastFailure: unknown
    const devices: LocalDevice[] = device === "webgpu" ? ["webgpu", "wasm"] : ["wasm"]
    for (const candidate of devices) {
      try {
        transcriber = await deps.createPipeline({
          device: candidate,
          modelPath: `/models/${STT_MODEL_DIR}`,
          fetcher,
        })
        activeCacheName = cacheName
        activeDevice = candidate
        return
      } catch (failure) {
        lastFailure = failure
      }
    }
    throw lastFailure ?? new Error("model_unavailable")
  }

  return async function handle(request: WorkerRequest): Promise<void> {
    try {
      if (request.type === "load") {
        if (!deps.hasWebAssembly() && !deps.hasWebGpu()) {
          throw new Error("unsupported: WebAssembly is not supported here")
        }
        await ensurePipeline(request.cacheName, deps.hasWebGpu() ? "webgpu" : "wasm")
        deps.post({ type: "ready", device: activeDevice })
        return
      }
      const started = deps.now()
      await ensurePipeline(request.cacheName, deps.hasWebGpu() ? "webgpu" : "wasm")
      const output = await (transcriber as Transcriber)(request.samples, {
        sampling_rate: request.samplingRate,
        // Omitted language means auto-detect; an empty tag must not be sent.
        ...(request.language ? { language: request.language } : {}),
      })
      const text = typeof output?.text === "string" ? output.text.trim() : ""
      if (text.length === 0) {
        deps.post({ type: "error", code: "empty_transcript" })
        return
      }
      deps.post({ type: "result", text, durationMs: Math.max(0, Math.round(deps.now() - started)) })
    } catch (failure) {
      deps.post({ type: "error", code: errorCode(failure) })
    }
  }
}
