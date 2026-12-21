import { expect } from "vitest"
import type { EventEnvelope } from "@openchat/contracts"
import { BackendError } from "../src/errors"
import { HansBackend } from "../src/hans"
import type { HansBackendOptions } from "../src/hans"

export async function rejectsWith(
  promise: Promise<unknown>,
  code: string,
): Promise<BackendError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(BackendError)
    const backendError = error as BackendError
    expect(backendError.code).toBe(code)
    return backendError
  }
  throw new Error(`expected rejection with ${code}`)
}

export interface RecordedCall {
  url: string
  method: string
  headers: Headers
  body: unknown
  signal?: AbortSignal | null
}

export type StubHandler = (call: RecordedCall, index: number) => Response | Promise<Response>

export function hansBackend(
  handler: StubHandler,
  overrides: Partial<Omit<HansBackendOptions, "fetchImpl">> = {},
): { backend: HansBackend; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    let body: unknown
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body)
      } catch {
        body = init.body
      }
    }
    const call: RecordedCall = {
      url: input,
      method: init?.method ?? "GET",
      headers,
      body,
      signal: init?.signal ?? null,
    }
    calls.push(call)
    return handler(call, calls.length - 1)
  }
  const backend = new HansBackend({
    baseUrl: "http://hans.internal:8787/",
    username: "svc",
    password: "s3cret-pw",
    workspace: "/workspace",
    model: "fake-model",
    fetchImpl,
    now: () => 1_000,
    ...overrides,
  })
  return { backend, calls }
}

export function jsonResponse(body: unknown, status = 200): Response {
  if (status === 204 || body === undefined) {
    return new Response(null, { status })
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

export function sseResponse(frames: unknown[]): Response {
  const body = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("")
  return new Response(`: hans stream\n\n${body}`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  })
}

export function controlledSse(): {
  response: Response
  push: (frame: unknown) => void
  close: () => void
  fail: (error: unknown) => void
} {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
    },
  })
  return {
    response: new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }),
    push: (frame) =>
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`)),
    close: () => controller.close(),
    fail: (error) => controller.error(error),
  }
}

export function watchEvents(backend: HansBackend): {
  events: EventEnvelope[]
  stop: () => void
} {
  const controller = new AbortController()
  const events: EventEnvelope[] = []
  const stream = backend.subscribe(controller.signal)
  void (async () => {
    try {
      for await (const event of stream) events.push(event)
    } catch {
      // The subscriber abort closes the queue; nothing to report.
    }
  })()
  return {
    events,
    stop: () => controller.abort(),
  }
}

export async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  description: string,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out waiting for ${description}`)
}

export const SESSION_ROW = {
  id: "s1",
  username: "svc",
  title: "Chat",
  agent: "build",
  sharedPublic: false,
  created_at: 1_000,
  updated_at: 2_000,
  parentId: "parent-1",
}

export const AUTH_HEADER = `Basic ${btoa("svc:s3cret-pw")}`

export function envelope(seq: number, type: string, data: Record<string, unknown>) {
  return { id: `evt_${seq}`, seq, created: seq * 1_000, type, data }
}

export function controlledGlobal(): {
  response: Response
  push: (frame: unknown) => void
  pushRaw: (text: string) => void
  close: () => void
} {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
    },
  })
  return {
    response: new Response(stream, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }),
    push: (frame) =>
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`)),
    pushRaw: (text) => controller.enqueue(encoder.encode(text)),
    close: () => controller.close(),
  }
}

export function globalEventCalls(calls: { url: string; signal?: AbortSignal | null }[]) {
  return calls.filter((call) => call.url.includes("/api/events"))
}

/** Polls until `predicate` holds; shared by the streaming adapter tests. */
export function waitFor(
  predicate: () => boolean,
  description: string,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (predicate()) {
        resolve()
        return
      }
      if (Date.now() > deadline) {
        reject(new Error(`Timed out waiting for ${description}`))
        return
      }
      setTimeout(poll, 5)
    }
    poll()
  })
}
