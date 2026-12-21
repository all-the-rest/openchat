import { describe, expect, it } from "vitest"
import type {
  CreatedMcpServer,
  McpServerTestResult,
  McpServerTools,
  McpToolRunResult,
} from "@openchat/contracts"
import { FixedWindowThrottle } from "../src/throttle"
import { TEST_PASSWORD_HASH, json, login, makeServer, testAccountStore } from "./helpers"
import type { TestServer } from "./helpers"

async function postJson(
  server: TestServer,
  cookie: string,
  path: string,
  body: unknown,
): Promise<Response> {
  return server.app.request(path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function patchJson(
  server: TestServer,
  cookie: string,
  path: string,
  body: unknown,
): Promise<Response> {
  return server.app.request(path, {
    method: "PATCH",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const CREATE_BODY = {
  name: "docs",
  description: "Documentation search",
  transport: "url",
  url: "https://example.test/mcp",
  auth: { kind: "bearer", value: "tok-secret-value" },
}

describe("MCP server administration routes (#70)", () => {
  it("lets only the deployment owner run the shared email sidecar's tools (#161)", async () => {
    const accounts = testAccountStore()
    accounts.createUser({
      email: "second-admin@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    const server = makeServer({ accountStore: accounts })
    const cookie = await login(server, "secret-password", "second-admin@example.com")

    // The sidecar holds the owner's mailboxes: another super-admin may reach
    // it in chat (documented), but not through the Apps tool-runner.
    const denied = await postJson(
      server,
      cookie,
      "/api/apps/openchat-email/tools/send_message/run",
      { arguments: {}, approved: true },
    )
    expect(denied.status).toBe(403)
    expect(await json(denied)).toMatchObject({ error: { code: "forbidden" } })

    // The gate is scoped to the email sidecar, not to MCP runs in general.
    await postJson(server, cookie, "/api/apps/github/tools/approve", {
      tools: ["create_issue"],
    })
    await patchJson(server, cookie, "/api/apps/github/tools/create_issue", {
      enabled: true,
    })
    const allowed = await postJson(
      server,
      cookie,
      "/api/apps/github/tools/create_issue/run",
      { arguments: { title: "x" }, approved: true },
    )
    expect(allowed.status).toBe(200)
  })

  it("creates a server with 201, never echoes the credential, and rejects duplicates with 409", async () => {
    const server = makeServer()
    const cookie = await login(server)

    const created = await postJson(server, cookie, "/api/apps", CREATE_BODY)
    expect(created.status).toBe(201)
    const text = await created.text()
    expect(text).not.toContain("tok-secret-value")
    expect(JSON.parse(text) as CreatedMcpServer).toEqual({
      name: "docs",
      description: "Documentation search",
      transport: "url",
      status: "disabled",
      managedBy: "api",
    })

    const duplicate = await postJson(server, cookie, "/api/apps", CREATE_BODY)
    expect(duplicate.status).toBe(409)
    expect(await json(duplicate)).toMatchObject({ error: { code: "conflict" } })

    // The created server shows up in the inventory read.
    const apps = await json<{ servers: Array<{ name: string }> }>(
      await server.app.request("/api/apps", { headers: { cookie } }),
    )
    expect(apps.servers.map((entry) => entry.name)).toContain("docs")
  })

  it("answers 400 for schema violations before any host call", async () => {
    const server = makeServer({
      appsActionThrottle: new FixedWindowThrottle({ limit: 100, windowMs: 60_000 }),
    })
    const cookie = await login(server)
    const invalidBodies: unknown[] = [
      { ...CREATE_BODY, name: "bad__name" },
      { ...CREATE_BODY, name: "has space" },
      { ...CREATE_BODY, name: "x".repeat(65) },
      { ...CREATE_BODY, transport: "stdio" },
      { ...CREATE_BODY, url: "" },
      { ...CREATE_BODY, url: "ftp://example.test/mcp" },
      { ...CREATE_BODY, url: "https://user:pass@example.test/mcp" },
      { ...CREATE_BODY, url: "https://example.test/mcp#frag" },
      { ...CREATE_BODY, url: "http://example.test/mcp" },
      { ...CREATE_BODY, auth: { kind: "none", value: "tok" } },
      { ...CREATE_BODY, auth: { kind: "bearer" } },
      { ...CREATE_BODY, auth: { kind: "bearer", name: "X-Key", value: "tok" } },
      { ...CREATE_BODY, auth: { kind: "header" } },
      { ...CREATE_BODY, description: "d".repeat(513) },
    ]
    for (const body of invalidBodies) {
      const response = await postJson(server, cookie, "/api/apps", body)
      expect(response.status).toBe(400)
      expect(await json(response)).toMatchObject({ error: { code: "invalid_request" } })
    }
    const malformed = await server.app.request("/api/apps", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{",
    })
    expect(malformed.status).toBe(400)

    // Nothing was created by the rejected calls.
    const tools = await server.app.request("/api/apps/docs/tools", { headers: { cookie } })
    expect(tools.status).toBe(404)
  })

  it("tests, reconnects and deletes servers; operator-managed deletion is 409", async () => {
    const server = makeServer()
    const cookie = await login(server)

    const tested = await postJson(server, cookie, "/api/apps/filesystem/test", {})
    expect(tested.status).toBe(200)
    expect(await json<McpServerTestResult>(tested)).toMatchObject({
      name: "filesystem",
      status: "ready",
      error: null,
    })

    const reconnected = await postJson(server, cookie, "/api/apps/github/reconnect", {})
    expect(reconnected.status).toBe(200)
    expect(await json<McpServerTestResult>(reconnected)).toMatchObject({
      name: "github",
      status: "ready",
    })

    const unknown = await postJson(server, cookie, "/api/apps/gone/test", {})
    expect(unknown.status).toBe(404)

    const managed = await server.app.request("/api/apps/filesystem", {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(managed.status).toBe(409)
    expect(await json(managed)).toMatchObject({ error: { code: "conflict" } })

    await postJson(server, cookie, "/api/apps", CREATE_BODY)
    const deleted = await server.app.request("/api/apps/docs", {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(deleted.status).toBe(200)
    expect(await json(deleted)).toEqual({ ok: true })
    const again = await server.app.request("/api/apps/docs", {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(again.status).toBe(404)
  })

  it("throttles mutations on the shared apps-action budget", async () => {
    const server = makeServer({
      appsActionThrottle: new FixedWindowThrottle({ limit: 2, windowMs: 60_000 }),
    })
    const cookie = await login(server)
    expect((await postJson(server, cookie, "/api/apps", CREATE_BODY)).status).toBe(201)
    expect(
      (await postJson(server, cookie, "/api/apps/filesystem/test", {})).status,
    ).toBe(200)
    const limited = await postJson(server, cookie, "/api/apps/filesystem/test", {})
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toBeTruthy()
    expect(await json(limited)).toMatchObject({ error: { code: "too_many_requests" } })
  })
})

describe("tool-list read throttle (#71)", () => {
  it("counts GET /api/apps/:name/tools against the shared apps-action budget", async () => {
    const server = makeServer({
      appsActionThrottle: new FixedWindowThrottle({ limit: 2, windowMs: 60_000 }),
    })
    const cookie = await login(server)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await server.app.request("/api/apps/filesystem/tools", {
        headers: { cookie },
      })
      expect(response.status).toBe(200)
    }
    const limited = await server.app.request("/api/apps/filesystem/tools", {
      headers: { cookie },
    })
    expect(limited.status).toBe(429)
    expect(await json(limited)).toMatchObject({ error: { code: "too_many_requests" } })
  })
})

describe("per-tool MCP routes (#71)", () => {
  it("lists tools, gates pending enable behind approval and runs behind ask/block", async () => {
    const server = makeServer({
      appsActionThrottle: new FixedWindowThrottle({ limit: 100, windowMs: 60_000 }),
    })
    const cookie = await login(server)

    const detail = await server.app.request("/api/apps/github/tools", {
      headers: { cookie },
    })
    expect(detail.status).toBe(200)
    const body = await json<McpServerTools>(detail)
    expect(body.tools[0]).toMatchObject({
      name: "create_issue",
      classification: "write",
      pending: true,
      enabled: false,
    })

    // Enabling a pending tool is a conflict until approval.
    const early = await patchJson(server, cookie, "/api/apps/github/tools/create_issue", {
      enabled: true,
    })
    expect(early.status).toBe(409)

    const emptyPatch = await patchJson(server, cookie, "/api/apps/github/tools/create_issue", {})
    expect(emptyPatch.status).toBe(400)

    for (const approveBody of [{}, { tools: ["create_issue"], all: true }]) {
      const response = await postJson(
        server,
        cookie,
        "/api/apps/github/tools/approve",
        approveBody,
      )
      expect(response.status).toBe(400)
    }

    const approved = await postJson(server, cookie, "/api/apps/github/tools/approve", {
      tools: ["create_issue"],
    })
    expect(approved.status).toBe(200)
    expect((await json<McpServerTools>(approved)).tools[0]).toMatchObject({
      pending: false,
      approved: true,
    })

    const patched = await patchJson(
      server,
      cookie,
      "/api/apps/github/tools/create_issue",
      { enabled: true },
    )
    expect(patched.status).toBe(200)
    expect(await json(patched)).toMatchObject({ name: "create_issue", enabled: true })

    // ask-mode runs need the approval flag; block mode refuses even with it.
    const askRun = await postJson(
      server,
      cookie,
      "/api/apps/github/tools/create_issue/run",
      { arguments: { title: "x" } },
    )
    expect(askRun.status).toBe(409)

    const ran = await postJson(
      server,
      cookie,
      "/api/apps/github/tools/create_issue/run",
      { arguments: { title: "x" }, approved: true },
    )
    expect(ran.status).toBe(200)
    expect(await json<McpToolRunResult>(ran)).toMatchObject({ ok: true, tool: "create_issue" })

    await patchJson(server, cookie, "/api/apps/github/tools/create_issue", { mode: "block" })
    const blocked = await postJson(
      server,
      cookie,
      "/api/apps/github/tools/create_issue/run",
      { arguments: { title: "x" }, approved: true },
    )
    expect(blocked.status).toBe(409)
    expect(await json(blocked)).toMatchObject({ error: { code: "conflict" } })

    const badRun = await postJson(
      server,
      cookie,
      "/api/apps/github/tools/create_issue/run",
      { arguments: ["not-an-object"] },
    )
    expect(badRun.status).toBe(400)

    const refreshed = await postJson(server, cookie, "/api/apps/github/tools/refresh", {})
    expect(refreshed.status).toBe(200)
    const unknownServer = await server.app.request("/api/apps/gone/tools", {
      headers: { cookie },
    })
    expect(unknownServer.status).toBe(404)
    const unknownTool = await patchJson(server, cookie, "/api/apps/github/tools/nope", {
      mode: "allow",
    })
    expect(unknownTool.status).toBe(404)
  })
})
