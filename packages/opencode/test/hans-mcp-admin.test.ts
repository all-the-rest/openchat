import { describe, expect, it } from "vitest"
import { hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"

const CREATE_INPUT = {
  name: "docs",
  description: "Documentation search",
  transport: "url" as const,
  url: "https://example.test/mcp",
  auth: { kind: "bearer" as const, value: "tok-secret-value" },
}

describe("Hans MCP server administration (#62)", () => {
  it("creates a remote server, forwards only contract fields and never echoes the credential", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "POST" && call.url.endsWith("/api/mcp/servers")) {
        return jsonResponse(
          {
            name: "docs",
            description: "Documentation search",
            transport: "url",
            status: "disabled",
            managedBy: "api",
          },
          201,
        )
      }
      return jsonResponse({}, 404)
    })

    const created = await backend.createMcpServer(CREATE_INPUT)
    expect(created).toEqual({
      name: "docs",
      description: "Documentation search",
      transport: "url",
      status: "disabled",
      managedBy: "api",
    })
    expect(JSON.stringify(created)).not.toContain("tok-secret-value")
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe("POST")
    expect(calls[0]?.body).toEqual(CREATE_INPUT)
  })

  it("maps a duplicate name to conflict and a validation failure to invalid with fixed wording only", async () => {
    const duplicate = hansBackend(() =>
      jsonResponse({ _tag: "Conflict", message: "MCP server already exists" }, 409),
    )
    const conflict = await rejectsWith(
      duplicate.backend.createMcpServer(CREATE_INPUT),
      "conflict",
    )
    expect(conflict.message).toBe("An MCP server with this name already exists")

    const invalid = hansBackend(() =>
      jsonResponse({ _tag: "BadRequest", message: "url rejected s3cret-pw" }, 400),
    )
    const error = await rejectsWith(
      invalid.backend.createMcpServer(CREATE_INPUT),
      "invalid",
    )
    expect(error.message).toBe("Hans rejected the MCP server configuration")
    expect(error.message).not.toContain("s3cret-pw")
  })

  it("never forwards a Hans 400 echoing the submitted bearer credential", async () => {
    const { backend } = hansBackend((call) => {
      const body = call.body as { auth?: { value?: string } }
      return jsonResponse(
        {
          _tag: "BadRequest",
          message: `invalid auth header Authorization: Bearer ${body.auth?.value}`,
        },
        400,
      )
    })
    const error = await rejectsWith(
      backend.createMcpServer(CREATE_INPUT),
      "invalid",
    )
    expect(error.message).toBe("Hans rejected the MCP server configuration")
    expect(error.message).not.toContain("tok-secret-value")
    expect(error.message).not.toContain("Bearer")
  })

  it("maps the admin-only 403 to unsupported citing the admin requirement", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403),
    )
    for (const call of [
      () => backend.createMcpServer(CREATE_INPUT),
      () => backend.testMcpServer("docs"),
      () => backend.reconnectMcpServer("docs"),
      () => backend.deleteMcpServer("docs"),
    ]) {
      const error = await rejectsWith(call(), "unsupported")
      expect(error.message).toContain("admin")
      expect(error.message).toContain("hans#62")
      expect(error.message).not.toContain("admin role required")
    }
  })

  it("maps test results field-by-field and recounts tools instead of trusting the host count", async () => {
    const ready = hansBackend(() =>
      jsonResponse({
        name: "docs",
        status: "ready",
        error: null,
        protocolVersion: "2024-11-05",
        tools: ["search", "fetch https://secret.test/x"],
        toolCount: 99,
      }),
    )
    expect(await ready.backend.testMcpServer("docs")).toEqual({
      name: "docs",
      status: "ready",
      error: null,
      protocolVersion: "2024-11-05",
      tools: ["search", "fetch https://secret.test/x"],
      toolCount: 2,
    })

    const needsAuth = hansBackend(() =>
      jsonResponse({
        name: "docs",
        status: "needs_auth",
        error: "authentication_failed",
        protocolVersion: null,
        tools: ["ignored"],
        toolCount: 1,
      }),
    )
    const result = await needsAuth.backend.testMcpServer("docs")
    expect(result.status).toBe("needs_auth")
    expect(result.error).toBe("authentication_failed")
    expect(result.protocolVersion).toBeNull()
  })

  it("replaces a free-text probe error with the fixed generic failure wording", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        name: "docs",
        status: "unavailable",
        error: "Bearer tok-secret-value was refused by the upstream",
        protocolVersion: null,
        tools: [],
        toolCount: 0,
      }),
    )
    const result = await backend.testMcpServer("docs")
    expect(result.status).toBe("unavailable")
    expect(result.error).toBe("Hans could not connect to the MCP server")
    expect(result.error).not.toContain("tok-secret-value")
    expect(result.error).not.toContain("Bearer")
  })

  it("rejects dot-segment server names before any request", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({}))
    await rejectsWith(backend.testMcpServer(".."), "invalid")
    await rejectsWith(backend.testMcpServer("."), "invalid")
    await rejectsWith(backend.deleteMcpServer(" .. "), "invalid")
    await rejectsWith(backend.listMcpTools(".."), "invalid")
    expect(calls).toHaveLength(0)
  })

  it("maps reconnect disabled answers and keeps probe failures as results", async () => {
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/reconnect")) {
        return jsonResponse({
          name: "docs",
          status: "unavailable",
          error: "unavailable",
          protocolVersion: null,
          disabled: true,
          tools: [],
          toolCount: 0,
        })
      }
      return jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404)
    })
    expect(await backend.reconnectMcpServer("docs")).toEqual({
      name: "docs",
      status: "unavailable",
      error: "unavailable",
      protocolVersion: null,
      disabled: true,
      tools: [],
      toolCount: 0,
    })
    await rejectsWith(backend.testMcpServer("gone"), "not_found")
  })

  it("deletes user servers and maps operator-managed refusal to conflict", async () => {
    const ok = hansBackend(() => jsonResponse({ name: "docs", deleted: true }))
    await ok.backend.deleteMcpServer("docs")
    expect(ok.calls[0]?.method).toBe("DELETE")
    expect(ok.calls[0]?.url).toBe("http://hans.internal:8787/api/mcp/servers/docs")

    const managed = hansBackend(() =>
      jsonResponse({ _tag: "Conflict", message: "server is operator-managed" }, 409),
    )
    const error = await rejectsWith(managed.backend.deleteMcpServer("fs"), "conflict")
    expect(error.message).toBe("server is operator-managed")
  })

  it("answers unavailable for a malformed create or test answer", async () => {
    const { backend } = hansBackend(() => jsonResponse({}))
    await rejectsWith(backend.createMcpServer(CREATE_INPUT), "unavailable")
    await rejectsWith(backend.testMcpServer("docs"), "unavailable")
  })
})
