import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { CHAT_FILE_BODY_CEILING_BYTES } from "@openchat/contracts"
import { FixedWindowThrottle } from "../src/throttle"
import { basicHeader } from "./helpers"
import {
  FakeRequest,
  FakeResponse,
  UPLOAD_PATH,
  asRequest,
  asResponse,
  cleanupDirs,
  dirs,
  loginCookie,
  makeHarness,
  run,
  tick,
  uploadRequest,
  withTimeout,
} from "./node-adapter-harness"

afterEach(cleanupDirs)

describe("node adapter pre-buffering gate", () => {
  it("answers 401 to an unauthenticated chunked upload without reading the body", async () => {
    const harness = makeHarness()
    const request = uploadRequest()
    request.pushChunk("never-finished")
    // The stream never ends: settling at all proves no body was awaited.
    const response = await run(harness, request)
    expect(response.statusCode).toBe(401)
    expect(response.json()).toEqual({ error: { code: "unauthorized", message: "Authentication required" } })
    expect(request.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    request.destroy()
  })

  it("matches the middleware 401 body byte-for-byte, including the Basic challenge", async () => {
    const harness = makeHarness({ env: { AUTH_MODE: "basic" } })
    const middleware = await harness.app.request(UPLOAD_PATH, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: "hello",
    })
    expect(middleware.status).toBe(401)
    const request = uploadRequest()
    request.pushChunk("hello")
    const response = await run(harness, request)
    expect(response.statusCode).toBe(401)
    expect(response.bodyText()).toBe(await middleware.text())
    expect(response.headerMap.get("www-authenticate")).toBe(middleware.headers.get("www-authenticate"))
    request.destroy()
  })

  it("gives 401 precedence over 413 for an unauthenticated oversized declared length", async () => {
    const harness = makeHarness()
    const request = uploadRequest({ "content-length": String(CHAT_FILE_BODY_CEILING_BYTES + 1) })
    const response = await run(harness, request)
    expect(response.statusCode).toBe(401)
    expect(request.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    request.destroy()
  })

  it("keeps the declared-length 413 for an authenticated oversized upload", async () => {
    const harness = makeHarness()
    const cookie = await loginCookie(harness.app)
    const request = uploadRequest({
      cookie,
      "content-length": String(CHAT_FILE_BODY_CEILING_BYTES + 1),
    })
    const response = await run(harness, request)
    expect(response.statusCode).toBe(413)
    expect(response.json()).toMatchObject({ error: { code: "payload_too_large" } })
    expect(request.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    request.destroy()
  })

  it("lets an authenticated upload through to the app, with the socket env forwarded", async () => {
    const dir = await mkdtemp(join(tmpdir(), "openchat-adapter-"))
    dirs.push(dir)
    const harness = makeHarness({ env: { WORKSPACE_DIR: dir } })
    const cookie = await loginCookie(harness.app)
    const request = uploadRequest({ cookie })
    request.pushChunk("hello adapter")
    request.finish()
    const response = await run(harness, request)
    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ name: "hello.txt", size: 13 })
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
    // The env is what the middleware throttle key reads.
    expect((harness.fetchSpy.mock.calls[0]?.[1] as { remoteAddress?: string }).remoteAddress).toBe("127.0.0.1")
  })

  it("leaves the login route reachable unauthenticated", async () => {
    const harness = makeHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/json" },
    })
    request.pushChunk(JSON.stringify({ user: "owner@localhost", password: "secret-password" }))
    request.finish()
    const response = await run(harness, request)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ user: "owner@localhost", role: "super-admin" })
    expect(response.headerMap.get("set-cookie") ?? "").toContain("oc_session=")
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("leaves invite acceptance reachable unauthenticated", async () => {
    const harness = makeHarness()
    const request = new FakeRequest({
      method: "POST",
      url: "/api/auth/invite/accept",
      headers: { "content-type": "application/json" },
    })
    request.pushChunk(JSON.stringify({ token: "x", email: "a@example.com", password: "short" }))
    request.finish()
    const response = await run(harness, request)
    // 400 from the route's schema, not 401 from the pre-buffer auth gate.
    expect(response.statusCode).toBe(400)
    expect(response.json()).toMatchObject({ error: { code: "invalid_request" } })
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("does not pre-authenticate internal token routes", async () => {
    const harness = makeHarness({
      fetchImpl: () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    })
    const request = new FakeRequest({
      method: "POST",
      url: "/internal/memory",
      headers: { "content-type": "application/json" },
    })
    request.pushChunk("{}")
    request.finish()
    const response = await run(harness, request)
    expect(response.statusCode).toBe(200)
    expect(request.iterations).toBe(1)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("leaves the public share read unauthenticated but gates the owner routes", async () => {
    const harness = makeHarness({
      fetchImpl: () =>
        new Response(JSON.stringify({ error: { code: "share_unknown" } }), { status: 404 }),
    })
    const read = new FakeRequest({ method: "GET", url: "/api/share/token-1" })
    read.finish()
    const readResponse = await run(harness, read)
    expect(readResponse.statusCode).toBe(404)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)

    // Same prefix family, but the owner's revoke is a session route.
    const revoke = new FakeRequest({
      method: "DELETE",
      url: "/api/shares/s1",
      headers: { "content-type": "application/json" },
    })
    revoke.pushChunk("{}")
    revoke.finish()
    const denied = await run(harness, revoke)
    expect(denied.statusCode).toBe(401)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("bounces an unauthenticated GET Google callback to /login and exchanges after re-login", async () => {
    const harness = makeHarness()
    const cookie = await loginCookie(harness.app)
    const started = await harness.app.request("/api/auth/google/login-url", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(started.status).toBe(200)
    const { url } = (await started.json()) as { url: string }
    const stateCookie = (started.headers.get("set-cookie") ?? "").split(";")[0] ?? ""

    // Session expired: the adapter exempts the body-less GET callback from
    // its pre-buffer gate so the middleware bounce (single site) answers.
    const bouncedRequest = new FakeRequest({
      method: "GET",
      url,
      headers: { cookie: stateCookie },
    })
    bouncedRequest.finish()
    const bounced = await run(harness, bouncedRequest)
    expect(bounced.statusCode).toBe(302)
    expect(bounced.headerMap.get("location")).toBe(
      `/login?from=${encodeURIComponent(url)}`,
    )
    // The bounce must not clear the binding cookie (re-hit needs it).
    expect(bounced.headerMap.get("set-cookie") ?? "").not.toContain("oc_google_state=;")

    const rehitRequest = new FakeRequest({
      method: "GET",
      url,
      headers: { cookie: `${cookie}; ${stateCookie}` },
    })
    rehitRequest.finish()
    const rehit = await run(harness, rehitRequest)
    expect(rehit.statusCode).toBe(302)
    expect(rehit.headerMap.get("location")).toBe("/apps?google=connected")
    expect(rehit.headerMap.get("set-cookie") ?? "").toContain("oc_google_state=;")
  })

  it("keeps the streaming transcribe branch out of the buffering gate", async () => {
    const harness = makeHarness({
      fetchImpl: async (request) =>
        new Response(JSON.stringify({ echoed: await request.text() }), { status: 200 }),
    })
    const request = new FakeRequest({
      method: "POST",
      url: "/api/transcribe",
      headers: { "content-type": "audio/webm" },
    })
    request.pushChunk("audio-bytes")
    request.finish()
    const response = await run(harness, request)
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ echoed: "audio-bytes" })
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe("node adapter static CSP", () => {
  it("keeps a disabled Code surface out of frame-src even when a host is set", async () => {
    const dist = await mkdtemp(join(tmpdir(), "openchat-adapter-dist-"))
    dirs.push(dist)
    await writeFile(join(dist, "index.html"), "<!doctype html><div id=root></div>")
    const env = { WEB_DIST_DIR: dist, CODE_HOST_ORIGIN: "https://code.example.test" }

    const off = makeHarness({ env: { ...env, CODE_SURFACE_ENABLED: "false" } })
    const offResponse = await run(off, new FakeRequest({ method: "GET", url: "/" }))
    expect(offResponse.headerMap.get("content-security-policy")).not.toContain(
      "https://code.example.test",
    )

    const on = makeHarness({ env })
    const onResponse = await run(on, new FakeRequest({ method: "GET", url: "/" }))
    expect(onResponse.headerMap.get("content-security-policy")).toContain(
      "frame-src 'self' https://code.example.test",
    )
  })
})

describe("node adapter basic-mode throttle parity", () => {
  const wrong = { authorization: basicHeader("owner", "wrong") }

  async function failedAttempts(harness: ReturnType<typeof makeHarness>, count: number): Promise<FakeResponse> {
    let last = new FakeResponse()
    for (let attempt = 0; attempt < count; attempt += 1) {
      const request = uploadRequest(wrong)
      request.pushChunk("hello")
      last = await run(harness, request)
      expect(last.statusCode).toBe(401)
      expect(last.headerMap.get("www-authenticate")).toBe('Basic realm="OpenChat"')
      request.destroy()
    }
    return last
  }

  it("counts failed pre-auth attempts in the shared throttle until 429", async () => {
    const throttle = new FixedWindowThrottle({ limit: 3, windowMs: 60_000 })
    const harness = makeHarness({ env: { AUTH_MODE: "basic" }, throttle })
    await failedAttempts(harness, 3)

    const blockedRequest = uploadRequest(wrong)
    blockedRequest.pushChunk("hello")
    const blocked = await run(harness, blockedRequest)
    expect(blocked.statusCode).toBe(429)
    expect(Number(blocked.headerMap.get("retry-after"))).toBeGreaterThan(0)
    expect(blocked.json()).toEqual({ error: { code: "too_many_requests", message: "Too many failed login attempts" } })
    expect(blockedRequest.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    blockedRequest.destroy()
  })

  it("resets the shared budget after a successful pre-auth", async () => {
    const throttle = new FixedWindowThrottle({ limit: 3, windowMs: 60_000 })
    const harness = makeHarness({ env: { AUTH_MODE: "basic" }, throttle })
    await failedAttempts(harness, 2)

    const acceptedRequest = new FakeRequest({
      method: "GET",
      url: "/api/auth/me",
      headers: { authorization: basicHeader() },
    })
    acceptedRequest.finish()
    expect((await run(harness, acceptedRequest)).statusCode).toBe(200)

    // The success cleared the bucket: three fresh failures fit before 429.
    await failedAttempts(harness, 3)
    const blockedRequest = uploadRequest(wrong)
    expect((await run(harness, blockedRequest)).statusCode).toBe(429)
    blockedRequest.destroy()
  })
})

describe("node adapter buffered-body concurrency bound", () => {
  async function heldHarness(): Promise<{ harness: ReturnType<typeof makeHarness>; cookie: string }> {
    const dir = await mkdtemp(join(tmpdir(), "openchat-adapter-"))
    dirs.push(dir)
    const harness = makeHarness({ env: { WORKSPACE_DIR: dir } })
    return { harness, cookie: await loginCookie(harness.app) }
  }

  function heldUpload(cookie: string, name: string): FakeRequest {
    const request = new FakeRequest({
      method: "POST",
      url: `/api/sessions/ses_adapter/files?name=${name}`,
      headers: { cookie, "content-type": "application/octet-stream" },
    })
    request.pushChunk("partial")
    return request
  }

  it("answers 503 to a fifth concurrent buffered body and proceeds after a release", async () => {
    const { harness, cookie } = await heldHarness()
    const held = Array.from({ length: 4 }, (_v, i) => heldUpload(cookie, `held-${i}.txt`))
    const heldResponses = held.map(() => new FakeResponse())
    const pending = held.map((request, i) =>
      harness.handler(asRequest(request), asResponse(heldResponses[i] as FakeResponse)),
    )
    await tick()
    for (const request of held) expect(request.iterations).toBe(1)

    const fifth = heldUpload(cookie, "fifth.txt")
    const fifthResponse = await run(harness, fifth)
    expect(fifthResponse.statusCode).toBe(503)
    expect(fifthResponse.headerMap.get("retry-after")).toBe("1")
    expect(fifthResponse.json()).toEqual({ error: { code: "server_busy", message: "Too many concurrent requests" } })
    expect(fifth.iterations).toBe(0)
    expect(harness.fetchSpy).not.toHaveBeenCalled()
    fifth.destroy()

    // Releasing one held body frees its slot for the next request.
    ;(held[0] as FakeRequest).finish()
    await withTimeout(pending[0] as Promise<void>)
    expect((heldResponses[0] as FakeResponse).statusCode).toBe(201)
    expect(harness.fetchSpy).toHaveBeenCalledTimes(1)

    const after = heldUpload(cookie, "after.txt")
    after.finish()
    expect((await run(harness, after)).statusCode).toBe(201)

    for (const request of held.slice(1)) request.finish()
    await Promise.all(pending.slice(1))
    for (const response of heldResponses.slice(1)) expect(response.statusCode).toBe(201)
  })

  it("frees the slot when a client aborts mid-body", async () => {
    const { harness, cookie } = await heldHarness()
    const held = Array.from({ length: 4 }, (_v, i) => heldUpload(cookie, `held-${i}.txt`))
    const settled = held.map((request) =>
      harness.handler(asRequest(request), asResponse(new FakeResponse())).then(
        () => "resolved",
        () => "rejected",
      ),
    )
    await tick()

    ;(held[0] as FakeRequest).destroy(new Error("client gone"))
    expect(await withTimeout(settled[0] as Promise<string>)).toBe("rejected")

    const next = heldUpload(cookie, "next.txt")
    next.finish()
    expect((await run(harness, next)).statusCode).toBe(201)

    for (const request of held.slice(1)) request.finish()
    await Promise.all(settled.slice(1))
  })
})
