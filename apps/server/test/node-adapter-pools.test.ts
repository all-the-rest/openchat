import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { CHAT_FILE_BODY_CEILING_BYTES } from "@openchat/contracts"
import {
  FakeRequest,
  FakeResponse,
  asRequest,
  asResponse,
  cleanupDirs,
  dirs,
  loginCookie,
  makeHarness,
  run,
  tick,
  uploadRequest,
} from "./node-adapter-harness"

afterEach(cleanupDirs)

async function workspaceHarness(
  options: Parameters<typeof makeHarness>[0] = {},
): Promise<{ harness: ReturnType<typeof makeHarness>; cookie: string }> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-adapter-"))
  dirs.push(dir)
  const harness = makeHarness({ ...options, env: { WORKSPACE_DIR: dir, ...(options.env ?? {}) } })
  return { harness, cookie: await loginCookie(harness.app) }
}

function heldPath(path: string): FakeRequest {
  const request = new FakeRequest({
    method: "POST",
    url: path,
    headers: { "content-type": "application/octet-stream" },
  })
  request.pushChunk("partial")
  return request
}

describe("node adapter split buffered-body pools", () => {
  it("never lets exempt-path trickles starve an authenticated upload", async () => {
    const { harness, cookie } = await workspaceHarness()
    // 8 exempt permits (the default exempt limit), mixed exempt spellings.
    const heldPaths = [
      "/api/auth/login",
      "/%61pi/auth/login",
      "/internal/memory",
      "/internal/artifacts",
      "/unknown",
      "/unknown-2",
      "/healthz",
      "/api/auth/login",
    ]
    const held = heldPaths.map(heldPath)
    const settled = held.map((request) =>
      harness.handler(asRequest(request), asResponse(new FakeResponse())).then(
        () => "resolved",
        () => "rejected",
      ),
    )
    await tick()
    for (const request of held) expect(request.iterations).toBe(1)

    // The ninth exempt body is refused from the exempt pool alone.
    const ninth = heldPath("/unknown-3")
    const ninthResponse = await run(harness, ninth)
    expect(ninthResponse.statusCode).toBe(503)
    expect(ninth.iterations).toBe(0)
    ninth.destroy()

    // An authenticated upload still proceeds on its own pool.
    const upload = uploadRequest({ cookie })
    upload.pushChunk("still works")
    upload.finish()
    expect((await run(harness, upload)).statusCode).toBe(201)

    for (const request of held) request.finish()
    await Promise.all(settled)
  })

  it("releases the authenticated slot on a declared-length 413", async () => {
    const { harness, cookie } = await workspaceHarness()
    const oversized = uploadRequest({
      cookie,
      "content-length": String(CHAT_FILE_BODY_CEILING_BYTES + 1),
    })
    expect((await run(harness, oversized)).statusCode).toBe(413)
    oversized.destroy()

    const upload = uploadRequest({ cookie })
    upload.pushChunk("after 413")
    upload.finish()
    expect((await run(harness, upload)).statusCode).toBe(201)
  })
})

describe("node adapter buffered-body idle timeout", () => {
  it("answers 408 to a stalled body and frees its slot", async () => {
    const { harness, cookie } = await workspaceHarness({ bufferedBodyIdleTimeoutMs: 40 })
    const stalled = uploadRequest({ cookie })
    stalled.pushChunk("partial")
    // Never finished: the idle window, not the stream end, settles this.
    const response = await run(harness, stalled)
    expect(response.statusCode).toBe(408)
    expect(response.json()).toEqual({ error: { code: "request_timeout", message: "Request body timed out" } })
    expect(harness.fetchSpy).not.toHaveBeenCalled()

    const upload = uploadRequest({ cookie })
    upload.pushChunk("after timeout")
    upload.finish()
    expect((await run(harness, upload)).statusCode).toBe(201)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe("node adapter gate on encoded and bare API paths", () => {
  it("gates an encoded /%61pi upload before buffering", async () => {
    const harness = makeHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/%61pi/sessions/ses_adapter/files?name=enc.txt",
      headers: { "content-type": "application/octet-stream" },
    })
    request.pushChunk("never-finished")
    const response = await run(harness, request)
    expect(response.statusCode).toBe(401)
    expect(request.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    request.destroy()
  })

  it("gates bare /api before buffering", async () => {
    const harness = makeHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/api",
      headers: { "content-type": "application/octet-stream" },
    })
    request.pushChunk("never-finished")
    const response = await run(harness, request)
    expect(response.statusCode).toBe(401)
    expect(request.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    request.destroy()
  })

  it("does not crash on a malformed percent escape", async () => {
    const harness = makeHarness({
      fetchImpl: () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    })
    const request = new FakeRequest({
      method: "POST",
      url: "/%E0%A4%A",
      headers: { "content-type": "application/octet-stream" },
    })
    request.pushChunk("x")
    request.finish()
    const response = await run(harness, request)
    expect(response.statusCode).toBe(200)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("lets an authenticated encoded upload reach the app end-to-end", async () => {
    const { harness, cookie } = await workspaceHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/%61pi/sessions/ses_adapter/files?name=enc.txt",
      headers: { cookie, "content-type": "application/octet-stream" },
    })
    request.pushChunk("encoded")
    request.finish()
    const response = await run(harness, request)
    // Hono decodes %61 and routes to the chat-files handler; assert actual.
    expect(response.statusCode).toBe(201)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe("node adapter gate on malformed encodings", () => {
  it.each([
    "/%61pi/%E0%A4%A",
    "/%61pi/sessions/%E0%A4%A/files",
    "/api/sessions/%E0%A4%A/files",
  ])("gates %s before buffering despite the malformed run", async (path) => {
    const harness = makeHarness()
    const request = new FakeRequest({
      method: "POST",
      url: path,
      headers: { "content-type": "application/octet-stream" },
    })
    request.pushChunk("never-finished")
    const response = await run(harness, request)
    expect(response.statusCode).toBe(401)
    expect(request.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    request.destroy()
  })

  it("leaves a double-encoded /%2561pi path non-gated for the app to decide", async () => {
    const harness = makeHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/%2561pi/sessions/ses_adapter/files?name=x.txt",
      headers: { "content-type": "application/octet-stream" },
    })
    request.pushChunk("hello")
    request.finish()
    const response = await run(harness, request)
    // Preserved-% decoding keeps %2561 literal: not an adapter 401, the
    // app simply has no such route.
    expect(response.statusCode).toBe(404)
    expect(request.iterations).toBe(1)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe("node adapter body cap from the decoded path", () => {
  const bigBody = Buffer.alloc(200 * 1024, "a")

  function capturingHarness() {
    return makeHarness({
      fetchImpl: async (request) =>
        new Response(JSON.stringify({ len: (await request.text()).length }), { status: 200 }),
    })
  }

  it("selects the chat-file ceiling for an encoded upload path", async () => {
    const harness = capturingHarness()
    const cookie = await loginCookie(harness.app)
    const request = new FakeRequest({
      method: "POST",
      url: "/%61pi/sessions/ses_adapter/files?name=big.txt",
      headers: { cookie, "content-type": "application/octet-stream" },
    })
    request.pushChunk(bigBody)
    request.finish()
    const response = await run(harness, request)
    // 200 KiB exceeds the generic 128 KiB cap but fits the chat-file ceiling.
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ len: bigBody.byteLength })
  })

  it("selects the internal artifacts ceiling for an encoded internal path", async () => {
    const harness = capturingHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/internal/%61rtifacts",
      headers: { "content-type": "application/json" },
    })
    request.pushChunk(bigBody)
    request.finish()
    const response = await run(harness, request)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ len: bigBody.byteLength })
  })
})

describe("node adapter buffered-body total deadline", () => {
  it("answers 408 to a steady trickle past the total deadline and frees its slot", async () => {
    const { harness, cookie } = await workspaceHarness({ bufferedBodyTotalTimeoutMs: 60 })
    const trickle = uploadRequest({ cookie })
    const timer = setInterval(() => trickle.pushChunk("x"), 10)
    try {
      const response = await run(harness, trickle)
      expect(response.statusCode).toBe(408)
      expect(response.json()).toEqual({ error: { code: "request_timeout", message: "Request body timed out" } })
      expect(harness.fetchSpy).not.toHaveBeenCalled()
    } finally {
      clearInterval(timer)
    }

    const upload = uploadRequest({ cookie })
    upload.pushChunk("after deadline")
    upload.finish()
    expect((await run(harness, upload)).statusCode).toBe(201)
  })
})
