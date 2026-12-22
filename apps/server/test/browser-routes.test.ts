import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BackendError, BrowserPortError } from "@openchat/opencode"
import type { BrowserAttachResult } from "@openchat/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createSession, json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"
import type { TestServer } from "./helpers"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

interface Fixture extends TestServer {
  cookie: string
  sessionID: string
}

async function fixture(): Promise<Fixture> {
  const server = makeServer()
  const cookie = await login(server)
  const session = await createSession(server, cookie, "Browser chat")
  return { ...server, cookie, sessionID: session.id }
}

const JSON_HEADERS = (cookie: string) => ({ cookie, "content-type": "application/json" })

function post(server: Fixture, path: string, body: unknown, cookie = server.cookie) {
  return server.app.request(path, {
    method: "POST",
    headers: JSON_HEADERS(cookie),
    body: JSON.stringify(body),
  })
}

async function attach(
  server: Fixture,
  role: "viewer" | "controller",
): Promise<BrowserAttachResult> {
  const response = await post(server, `/api/sessions/${server.sessionID}/attachments`, {
    surface: "browser",
    version: 1,
    capabilities: {},
    role,
  })
  expect(response.status).toBe(200)
  return json<BrowserAttachResult>(response)
}

const action = (attachmentID: string) => ({
  attachmentID,
  action: "click",
  tabID: "tab_fake_1",
  args: { x: 10, y: 20 },
})

describe("browser BFF routes", () => {
  it("answers 401 without an OpenChat session on every route", async () => {
    const server = await fixture()
    const base = `/api/sessions/${server.sessionID}`
    const requests: Array<[string, string, string?]> = [
      ["POST", `${base}/attachments`, "{}"],
      ["GET", `${base}/attachments`],
      ["DELETE", `${base}/attachments/att_x`],
      ["GET", `${base}/browser/frames/frame_x`],
      ["POST", `${base}/browser/actions`, "{}"],
      ["GET", `${base}/browser/control`],
      ["PATCH", `${base}/browser/control`, "{}"],
      ["POST", `${base}/browser/stream-ticket`, "{}"],
      ["POST", `${base}/browser/signin`, "{}"],
    ]
    for (const [method, path, body] of requests) {
      const response = await server.app.request(path, {
        method,
        headers: { "content-type": "application/json" },
        ...(body === undefined ? {} : { body }),
      })
      expect(response.status, `${method} ${path}`).toBe(401)
    }
  })

  it("answers a fixed 404 when the host has no browser port", async () => {
    const server = await fixture()
    Reflect.deleteProperty(server.backend, "browser")
    const response = await server.app.request(`/api/sessions/${server.sessionID}/attachments`, {
      headers: { cookie: server.cookie },
    })
    expect(response.status).toBe(404)
    expect(await json(response)).toEqual({
      error: { code: "browser_unavailable", message: "The browser is unavailable" },
    })
  })

  it("hides a foreign chat behind the same 404 as an unknown one", async () => {
    const server = await fixture()
    server.accounts.createUser({
      email: "other@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "user",
    })
    const other = await login(server, "secret-password", "other@example.com")
    const response = await server.app.request(`/api/sessions/${server.sessionID}/attachments`, {
      headers: { cookie: other },
    })
    expect(response.status).toBe(404)
    expect(await json(response)).toEqual({
      error: { code: "session_unknown", message: "Unknown chat" },
    })
  })

  it("attaches a viewer, lists it and detaches it", async () => {
    const server = await fixture()
    const attached = await attach(server, "viewer")
    expect(attached).toMatchObject({ role: "viewer", protocol: 1 })
    expect(attached.attachmentID).toMatch(/^att_/)

    const listed = await server.app.request(`/api/sessions/${server.sessionID}/attachments`, {
      headers: { cookie: server.cookie },
    })
    expect(listed.status).toBe(200)
    const rows = (await json<{ data: Array<{ id: string; role: string }> }>(listed)).data
    expect(rows).toEqual([expect.objectContaining({ id: attached.attachmentID, role: "viewer" })])

    const removed = await server.app.request(
      `/api/sessions/${server.sessionID}/attachments/${attached.attachmentID}`,
      {
        method: "DELETE",
        headers: { cookie: server.cookie, "content-type": "application/json" },
        body: "{}",
      },
    )
    expect(removed.status).toBe(204)
  })

  it("refuses a viewer action with 409 and accepts a controller's after taking the lease", async () => {
    const server = await fixture()
    const viewer = await attach(server, "viewer")
    const viewerAction = await post(
      server,
      `/api/sessions/${server.sessionID}/browser/actions`,
      action(viewer.attachmentID),
    )
    expect(viewerAction.status).toBe(409)

    const controller = await attach(server, "controller")
    const lease = await server.app.request(`/api/sessions/${server.sessionID}/browser/control`, {
      method: "PATCH",
      headers: JSON_HEADERS(server.cookie),
      body: JSON.stringify({ control: "owner" }),
    })
    expect(lease.status).toBe(200)
    expect(await json(lease)).toMatchObject({ control: "owner" })

    const accepted = await post(
      server,
      `/api/sessions/${server.sessionID}/browser/actions`,
      action(controller.attachmentID),
    )
    expect(accepted.status).toBe(200)
    expect(await json(accepted)).toEqual({ ok: true })
  })

  it("serves the control view and validates the patch", async () => {
    const server = await fixture()
    await attach(server, "controller")
    const view = await server.app.request(`/api/sessions/${server.sessionID}/browser/control`, {
      headers: { cookie: server.cookie },
    })
    expect(view.status).toBe(200)
    expect(await json(view)).toEqual({ control: "agent", leaseExpiresAt: null })

    const invalid = await server.app.request(`/api/sessions/${server.sessionID}/browser/control`, {
      method: "PATCH",
      headers: JSON_HEADERS(server.cookie),
      body: JSON.stringify({ control: "agent" }),
    })
    expect(invalid.status).toBe(400)

    const released = await server.app.request(`/api/sessions/${server.sessionID}/browser/control`, {
      method: "PATCH",
      headers: JSON_HEADERS(server.cookie),
      body: JSON.stringify({ control: "agent", release: true }),
    })
    expect(released.status).toBe(200)
    expect(await json(released)).toMatchObject({ control: "agent", leaseExpiresAt: null })
  })

  it("returns one JPEG frame with no-store and the fake bytes", async () => {
    const server = await fixture()
    const response = await server.app.request(
      `/api/sessions/${server.sessionID}/browser/frames/frame_fake_1`,
      { headers: { cookie: server.cookie } },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/jpeg")
    expect(response.headers.get("cache-control")).toBe("no-store")
    const bytes = new Uint8Array(await response.arrayBuffer())
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8])
    expect([bytes[bytes.length - 2], bytes[bytes.length - 1]]).toEqual([0xff, 0xd9])
  })

  it("mints a ticket bound to the attachment", async () => {
    const server = await fixture()
    const attached = await attach(server, "viewer")
    const response = await post(server, `/api/sessions/${server.sessionID}/browser/stream-ticket`, {
      attachmentID: attached.attachmentID,
    })
    expect(response.status).toBe(200)
    const ticket = await json<{ ticket: string; expiresAt: number; attachmentID: string }>(
      response,
    )
    expect(ticket).toMatchObject({
      ticket: expect.stringMatching(/^bst_/),
      attachmentID: attached.attachmentID,
      expiresAt: expect.any(Number),
    })
  })

  it("validates the sign-in body and caps it at 4 KiB", async () => {
    const server = await fixture()
    const attached = await attach(server, "controller")
    const path = `/api/sessions/${server.sessionID}/browser/signin`

    const missing = await post(server, path, {
      attachmentID: attached.attachmentID,
      tabID: "tab_fake_1",
      username: "user",
      submit: true,
    })
    expect(missing.status).toBe(400)

    const unknownField = await post(server, path, {
      attachmentID: attached.attachmentID,
      tabID: "tab_fake_1",
      password: "pw",
      url: "https://example.com",
    })
    expect(unknownField.status).toBe(400)

    const oversized = await post(server, path, {
      attachmentID: attached.attachmentID,
      tabID: "tab_fake_1",
      password: "x".repeat(5000),
    })
    expect(oversized.status).toBe(413)
    expect(await json(oversized)).toMatchObject({ error: { code: "payload_too_large" } })
  })

  it("keeps a backend message out of the error body", async () => {
    const server = await fixture()
    const attached = await attach(server, "controller")
    vi.spyOn(server.backend.browser, "action").mockRejectedValueOnce(
      new BackendError("conflict", "hans said secret-token-xyz"),
    )
    const response = await post(
      server,
      `/api/sessions/${server.sessionID}/browser/actions`,
      action(attached.attachmentID),
    )
    expect(response.status).toBe(409)
    const text = await response.text()
    expect(text).not.toContain("secret-token-xyz")
    expect(JSON.parse(text)).toEqual({
      error: { code: "conflict", message: "The browser is controlled elsewhere" },
    })
  })

  it("maps a plan 403 to 403 and keeps Retry-After on a 429", async () => {
    const server = await fixture()
    vi.spyOn(server.backend.browser, "attach").mockRejectedValueOnce(
      new BrowserPortError(403, "plan forbids the browser"),
    )
    const forbidden = await post(server, `/api/sessions/${server.sessionID}/attachments`, {
      surface: "browser",
      version: 1,
    })
    expect(forbidden.status).toBe(403)
    expect(await json(forbidden)).toEqual({
      error: { code: "forbidden", message: "The browser is not allowed for this account" },
    })

    vi.spyOn(server.backend.browser, "control").mockRejectedValueOnce(
      new BrowserPortError(429, "slow down", 7),
    )
    const limited = await server.app.request(
      `/api/sessions/${server.sessionID}/browser/control`,
      { headers: { cookie: server.cookie } },
    )
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toBe("7")
    expect(await json(limited)).toEqual({
      error: { code: "too_many_requests", message: "Too many browser requests" },
    })
  })

  it("refuses non-JPEG frames with a fixed 404", async () => {
    const server = await fixture()
    const frame = vi.spyOn(server.backend.browser, "frame")
    frame.mockResolvedValueOnce({ bytes: Uint8Array.from([1, 2, 3]), contentType: "image/png" })
    frame.mockResolvedValueOnce({
      bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]),
      contentType: "image/jpeg",
    })
    const path = `/api/sessions/${server.sessionID}/browser/frames/frame_fake_1`
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await server.app.request(path, { headers: { cookie: server.cookie } })
      expect(response.status).toBe(404)
      expect(await json(response)).toEqual({
        error: { code: "not_found", message: "Not found" },
      })
    }

    frame.mockResolvedValueOnce({
      bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
      contentType: "image/jpeg; charset=binary",
    })
    const ok = await server.app.request(path, { headers: { cookie: server.cookie } })
    expect(ok.status).toBe(200)
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff")
  })

  it("refuses unknown keys and nested forbidden action arguments", async () => {
    const server = await fixture()
    const attached = await attach(server, "controller")

    const extraAttach = await post(server, `/api/sessions/${server.sessionID}/attachments`, {
      surface: "browser",
      version: 1,
      url: "https://example.com",
    })
    expect(extraAttach.status).toBe(400)

    const extraAction = await post(server, `/api/sessions/${server.sessionID}/browser/actions`, {
      ...action(attached.attachmentID),
      script: "alert(1)",
    })
    expect(extraAction.status).toBe(400)

    for (const args of [
      { nested: { url: "https://example.com" } },
      { rows: [{ cdp: "Runtime.evaluate" }] },
      { deep: { deeper: { method: "Page.navigate" } } },
    ]) {
      const response = await post(server, `/api/sessions/${server.sessionID}/browser/actions`, {
        ...action(attached.attachmentID),
        args,
      })
      expect(response.status, JSON.stringify(args)).toBe(400)
      expect(await json(response)).toEqual({
        error: { code: "invalid_request", message: "Invalid browser request" },
      })
    }
  })
})
