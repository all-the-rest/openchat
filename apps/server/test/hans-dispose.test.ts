import { describe, expect, it, vi } from "vitest"
import { HansBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import { login, makeConfig } from "./helpers"
import { testAccountStore } from "./helpers"

describe("HansBackend disposal on app shutdown", () => {
  it("app.stop() aborts the Hans global-events fetch", async () => {
    let globalSignal: AbortSignal | undefined
    let globalCalls = 0
    const fetchImpl = async (input: string, init?: RequestInit) => {
      if (input.includes("/api/events")) {
        globalCalls += 1
        globalSignal = init?.signal ?? undefined
        // Hanging stream: only disposal (or a timeout) can end this fetch.
        return new Response(
          new ReadableStream({
            start() {},
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        )
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    const backend = new HansBackend({
      baseUrl: "http://hans.internal:8787",
      username: "svc",
      password: "secret",
      workspace: "/workspace",
      fetchImpl,
    })
    const config = makeConfig()
    const app = createApp({
      config,
      backend,
      warn: vi.fn(),
      accountStore: testAccountStore(),
    })
    try {
      // Hubs are lazy now: the first authenticated request creates this
      // principal's observer, which opens the Hans global-events stream.
      const cookie = await login({ app, backend, config })
      await app.request("/api/sessions", { headers: { cookie } })
      await vi.waitFor(() => expect(globalCalls).toBeGreaterThan(0))
      expect(globalSignal?.aborted).toBe(false)
      app.stop()
      expect(globalSignal?.aborted).toBe(true)
    } finally {
      app.stop()
      backend.dispose()
    }
  })
})
