import { describe, expect, it, vi } from "vitest"
import { STT_MODEL_TOTAL_BYTES } from "@openchat/contracts"
import {
  createMessageHandler,
  type CacheLike,
  type FetchLike,
  type PipelineOptions,
  type Transcriber,
  type WorkerDeps,
  type WorkerResponse,
} from "../src/dictation/local-protocol"

const BASE = new URL("/", globalThis.location?.href ?? "http://localhost:3000/").origin
const url = (path: string) => `${BASE}${path}`

function harness(overrides: Partial<WorkerDeps> = {}) {
  const messages: WorkerResponse[] = []
  const cache = new Map<string, Response>()
  const cacheLike: CacheLike = {
    match: async (key) => cache.get(key),
    put: async (key, response) => void cache.set(key, response),
    delete: async (key) => void cache.delete(key),
  }
  const fetchFile = vi.fn<FetchLike>(async (input) => {
    const path = new URL(String(input), BASE).pathname
    const bytes = new TextEncoder().encode(`bytes:${path}`)
    return new Response(bytes, {
      status: 200,
      headers: { "content-length": String(bytes.byteLength) },
    })
  })
  let installed: FetchLike | null = null
  const transcribe = vi.fn(
    async (_samples: Float32Array, _options: { sampling_rate: number; language?: string }) => ({
      text: "Das Diktat läuft lokal.",
    }),
  )
  const createPipeline = vi.fn(async (options: PipelineOptions): Promise<Transcriber> => {
    installed = options.fetcher
    await options.fetcher(url("/models/whisper-base/config.json"))
    return transcribe
  })
  const deps: WorkerDeps = {
    createPipeline,
    fetchFile,
    openCache: async () => cacheLike,
    post: (message) => messages.push(message),
    now: () => 1000,
    hasWebGpu: () => false,
    hasWebAssembly: () => true,
    ...overrides,
  }
  return { deps, messages, cache, fetchFile, createPipeline, transcribe, getFetch: () => installed }
}

describe("speech worker protocol", () => {
  it("streams progress, caches bytes, emits ready and never refetches", async () => {
    const h = harness()
    const handle = createMessageHandler(h.deps)
    await handle({ type: "load", cacheName: "openchat-stt-v1" })
    await handle({ type: "load", cacheName: "openchat-stt-v1" })

    expect(h.messages.filter((m) => m.type === "ready")).toHaveLength(2)
    expect(h.messages.some((m) => m.type === "progress")).toBe(true)
    expect(h.fetchFile).toHaveBeenCalledTimes(1)
    expect(h.cache.has("/models/whisper-base/config.json")).toBe(true)
  })

  it("resumes an interrupted file from the bytes stored before the failure", async () => {
    const messages: WorkerResponse[] = []
    const cache = new Map<string, Response>()
    const cacheLike: CacheLike = {
      match: async (key) => cache.get(key),
      put: async (key, response) => void cache.set(key, response),
      delete: async (key) => void cache.delete(key),
    }
    const completedPath = "/models/whisper-base/config.json"
    const interruptedPath = "/models/whisper-base/tokenizer.json"
    const completed = new TextEncoder().encode("already-cached")
    const interrupted = new TextEncoder().encode("0123456789")
    const calls: { path: string; range: string | null }[] = []

    const fetchFile = vi.fn<FetchLike>(async (input, init) => {
      const path = new URL(String(input), BASE).pathname
      const range = new Headers(init?.headers).get("range")
      calls.push({ path, range })
      if (path === completedPath) {
        return new Response(completed, {
          status: 200,
          headers: { "content-length": String(completed.byteLength) },
        })
      }
      if (range === null) {
        let sent = false
        return new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              if (sent) {
                controller.error(new Error("network drop"))
                return
              }
              sent = true
              controller.enqueue(interrupted.subarray(0, 4))
            },
          }),
          { status: 200, headers: { "content-length": String(interrupted.byteLength) } },
        )
      }
      const offset = Number(/^bytes=(\d+)-$/.exec(range)?.[1] ?? 0)
      return new Response(interrupted.subarray(offset), {
        status: 206,
        headers: {
          "content-length": String(interrupted.byteLength - offset),
          "content-range": `bytes ${offset}-${interrupted.byteLength - 1}/${interrupted.byteLength}`,
        },
      })
    })
    const createPipeline = vi.fn(async (options: PipelineOptions): Promise<Transcriber> => {
      await options.fetcher(url(completedPath))
      await options.fetcher(url(interruptedPath))
      return async () => ({ text: "ok" })
    })
    const handle = createMessageHandler({
      createPipeline,
      fetchFile,
      openCache: async () => cacheLike,
      post: (message) => messages.push(message),
      now: () => 1000,
      hasWebGpu: () => false,
      hasWebAssembly: () => true,
    })

    await handle({ type: "load", cacheName: "openchat-stt-v1" })
    expect(messages.at(-1)).toEqual({ type: "error", code: "model_download_failed" })
    const partial = cache.get(`/partial${interruptedPath}`)
    expect(partial?.headers.get("x-partial-bytes")).toBe("4")
    // Clone first: the in-memory cache hands out the same Response, while the
    // real Cache API would return a fresh one and the next load must read it.
    expect([...new Uint8Array(await partial!.clone().arrayBuffer())]).toEqual([
      ...interrupted.subarray(0, 4),
    ])

    await handle({ type: "load", cacheName: "openchat-stt-v1" })
    expect(messages.at(-1)).toEqual({ type: "ready", device: "wasm" })

    const resumed = calls.filter((call) => call.path === interruptedPath)
    expect(resumed.map((call) => call.range)).toEqual([null, "bytes=4-"])
    // A completed file is served from the cache, never fetched again.
    expect(calls.filter((call) => call.path === completedPath)).toHaveLength(1)
    const cached = cache.get(interruptedPath)
    expect([...new Uint8Array(await cached!.arrayBuffer())]).toEqual([...interrupted])
    expect(cache.has(`/partial${interruptedPath}`)).toBe(false)

    const loaded = messages
      .filter((message) => message.type === "progress")
      .map((message) => (message.type === "progress" ? message.loaded : 0))
    expect([...loaded].sort((a, b) => a - b)).toEqual(loaded)
    // The progress line can say the download continued (#201).
    expect(messages.some((message) => message.type === "progress" && message.resumed)).toBe(true)
  })

  it("restarts cleanly when the server ignores a range request", async () => {
    const messages: WorkerResponse[] = []
    const cache = new Map<string, Response>()
    const path = "/models/whisper-base/tokenizer.json"
    const full = new TextEncoder().encode("0123456789")
    cache.set(
      `/partial${path}`,
      new Response(full.subarray(0, 4), { headers: { "x-partial-bytes": "4" } }),
    )
    const ranges: (string | null)[] = []
    const fetchFile = vi.fn<FetchLike>(async (_input, init) => {
      ranges.push(new Headers(init?.headers).get("range"))
      return new Response(full, {
        status: 200,
        headers: { "content-length": String(full.byteLength) },
      })
    })
    const createPipeline = vi.fn(async (options: PipelineOptions): Promise<Transcriber> => {
      await options.fetcher(url(path))
      return async () => ({ text: "ok" })
    })
    await createMessageHandler({
      createPipeline,
      fetchFile,
      openCache: async () => ({
        match: async (key) => cache.get(key),
        put: async (key, response) => void cache.set(key, response),
        delete: async (key) => void cache.delete(key),
      }),
      post: (message) => messages.push(message),
      now: () => 1000,
      hasWebGpu: () => false,
      hasWebAssembly: () => true,
    })({ type: "load", cacheName: "openchat-stt-v1" })

    expect(ranges).toEqual(["bytes=4-"])
    expect(messages.at(-1)).toEqual({ type: "ready", device: "wasm" })
    // The 200 body replaces the partial instead of being appended to it.
    const cached = cache.get(path)
    expect([...new Uint8Array(await cached!.arrayBuffer())]).toEqual([...full])
    expect(cache.has(`/partial${path}`)).toBe(false)
  })

  /** Runs a load whose resumed fetch answers with `response`. */
  async function resumedLoad(response: () => Response): Promise<{
    messages: WorkerResponse[]
    cache: Map<string, Response>
    path: string
  }> {
    const messages: WorkerResponse[] = []
    const cache = new Map<string, Response>()
    const path = "/models/whisper-base/tokenizer.json"
    cache.set(
      `/partial${path}`,
      new Response(new TextEncoder().encode("0123"), { headers: { "x-partial-bytes": "4" } }),
    )
    const createPipeline = vi.fn(async (options: PipelineOptions): Promise<Transcriber> => {
      await options.fetcher(url(path))
      return async () => ({ text: "ok" })
    })
    await createMessageHandler({
      createPipeline,
      fetchFile: async () => response(),
      openCache: async () => ({
        match: async (key) => cache.get(key),
        put: async (key, value) => void cache.set(key, value),
        delete: async (key) => void cache.delete(key),
      }),
      post: (message) => messages.push(message),
      now: () => 1000,
      hasWebGpu: () => false,
      hasWebAssembly: () => true,
    })({ type: "load", cacheName: "openchat-stt-v1" })
    return { messages, cache, path }
  }

  it("refuses a resumed response without a body instead of caching it as complete", async () => {
    const { messages, cache, path } = await resumedLoad(
      () =>
        new Response(null, {
          status: 206,
          headers: { "content-range": "bytes 4-9/10", "content-length": "6" },
        }),
    )
    expect(messages.at(-1)).toEqual({ type: "error", code: "model_download_failed" })
    expect(cache.has(path)).toBe(false)
    // The partial survives for the next attempt.
    expect(cache.has(`/partial${path}`)).toBe(true)
  })

  it("refuses a resumed 206 whose content-range does not continue the partial", async () => {
    // Wrong start, and a total that ends before the advertised last byte.
    for (const range of ["bytes 5-9/10", "bytes 4-9/9"]) {
      const { messages, cache, path } = await resumedLoad(
        () =>
          new Response(new TextEncoder().encode("456789"), {
            status: 206,
            headers: { "content-range": range, "content-length": "6" },
          }),
      )
      expect(messages.at(-1)).toEqual({ type: "error", code: "model_download_failed" })
      // Never assembled into a complete (corrupt) model file.
      expect(cache.has(path)).toBe(false)
    }
  })

  it("reports one aggregate progress across files, never resetting per file", async () => {
    const messages: WorkerResponse[] = []
    const cache = new Map<string, Response>()
    const paths = ["/models/whisper-base/config.json", "/models/whisper-base/tokenizer.json"]
    const body = (path: string) => new TextEncoder().encode(`bytes:${path}`)
    let installed: FetchLike | null = null
    const createPipeline = vi.fn(async (options: PipelineOptions): Promise<Transcriber> => {
      installed = options.fetcher
      for (const path of paths) await options.fetcher(url(path))
      return async () => ({ text: "ok" })
    })
    const handle = createMessageHandler({
      createPipeline,
      fetchFile: async (input) => {
        const path = new URL(String(input), BASE).pathname
        const bytes = body(path)
        return new Response(bytes, {
          status: 200,
          headers: { "content-length": String(bytes.byteLength) },
        })
      },
      openCache: async () => ({
        match: async (key) => cache.get(key),
        put: async (key, response) => void cache.set(key, response),
      }),
      post: (message) => messages.push(message),
      now: () => 1000,
      hasWebGpu: () => false,
      hasWebAssembly: () => true,
    })
    expect(installed).toBeNull()
    await handle({ type: "load", cacheName: "openchat-stt-v1" })

    const progress = messages.filter((m) => m.type === "progress")
    expect(progress.length).toBeGreaterThan(0)
    const loaded = progress.map((m) => (m.type === "progress" ? m.loaded : 0))
    // Aggregate: monotonically increasing across file boundaries, no reset.
    expect([...loaded].sort((a, b) => a - b)).toEqual(loaded)
    for (const message of progress) {
      if (message.type !== "progress") continue
      expect(message.total).toBe(STT_MODEL_TOTAL_BYTES)
      expect(message.loaded).toBeLessThanOrEqual(message.total)
    }
  })

  it("transcribes through the pipeline and returns a stable result", async () => {
    const h = harness()
    const handle = createMessageHandler(h.deps)
    await handle({
      type: "transcribe",
      cacheName: "openchat-stt-v1",
      samples: new Float32Array([0, 0.5, 0]),
      samplingRate: 16000,
      language: "de",
    })
    // An explicit tag reaches the pipeline, not just the worker message.
    expect(h.transcribe).toHaveBeenLastCalledWith(expect.any(Float32Array), {
      sampling_rate: 16000,
      language: "de",
    })
    expect(h.messages.at(-1)).toEqual({
      type: "result",
      text: "Das Diktat läuft lokal.",
      durationMs: 0,
    })

    // Empty means auto-detect: the option is omitted, never sent as "".
    await handle({
      type: "transcribe",
      cacheName: "openchat-stt-v1",
      samples: new Float32Array([0]),
      samplingRate: 16000,
      language: "",
    })
    expect(h.transcribe.mock.lastCall?.[1]).toEqual({ sampling_rate: 16000 })
  })

  it("maps a missing model file to model_unavailable without a stack trace", async () => {
    const h = harness({
      fetchFile: vi.fn(async () => new Response("missing", { status: 404 })),
    })
    await createMessageHandler(h.deps)({ type: "load", cacheName: "v1" })
    expect(h.messages.at(-1)).toEqual({ type: "error", code: "model_unavailable" })
    expect(JSON.stringify(h.messages)).not.toContain("at ")
  })

  it("maps an allocation failure to out_of_memory", async () => {
    const h = harness({
      createPipeline: vi.fn(async () => {
        throw new Error("WebAssembly.Memory: out of memory allocation")
      }),
    })
    await createMessageHandler(h.deps)({ type: "load", cacheName: "v1" })
    expect(h.messages.at(-1)).toEqual({ type: "error", code: "out_of_memory" })
  })

  it("blocks a third-party fetch from the pipeline", async () => {
    const h = harness({
      createPipeline: vi.fn(async (options: PipelineOptions) => {
        await options.fetcher("https://huggingface.co/onnx-community/whisper-base/config.json")
        return async () => ({ text: "unreachable" })
      }),
    })
    await createMessageHandler(h.deps)({ type: "load", cacheName: "v1" })
    expect(h.messages.at(-1)).toEqual({ type: "error", code: "unsupported" })
    expect(h.fetchFile).not.toHaveBeenCalled()
  })

  it("reports unsupported when neither WebAssembly nor WebGPU exists", async () => {
    const h = harness({ hasWebAssembly: () => false, hasWebGpu: () => false })
    await createMessageHandler(h.deps)({ type: "load", cacheName: "v1" })
    expect(h.messages.at(-1)).toEqual({ type: "error", code: "unsupported" })
  })

  it("falls back to WASM when the WebGPU session cannot be created", async () => {
    const createPipeline = vi.fn(async (options: PipelineOptions) => {
      if (options.device === "webgpu") throw new Error("Failed to get GPU adapter")
      return async () => ({ text: "Lokales Diktat." })
    })
    const h = harness({ hasWebGpu: () => true, createPipeline })
    await createMessageHandler(h.deps)({ type: "load", cacheName: "v1" })
    expect(h.messages.at(-1)).toEqual({ type: "ready", device: "wasm" })
    expect(createPipeline).toHaveBeenCalledTimes(2)
  })
})
