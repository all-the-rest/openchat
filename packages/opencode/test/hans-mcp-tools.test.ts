import { describe, expect, it } from "vitest"
import { hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"

const DETAIL = {
  name: "docs",
  server: "docs",
  status: "ready",
  protocolVersion: "2024-11-05",
  eventsCapable: true,
  disabled: false,
  description: "Documentation",
  url: "https://example.test/mcp",
  tools: [
    {
      name: "search",
      description: "Search docs",
      classification: "read",
      enabled: true,
      mode: "allow",
      pending: false,
      approved: true,
      status: "approved",
      fingerprint: "fp1",
      approvedDescription: "Search docs",
      approvedClassification: "read",
      inputSchema: { type: "object", properties: { q: { type: "string" } } },
    },
    {
      name: "publish",
      description: "Publish a page",
      classification: "write",
      enabled: false,
      mode: "bogus",
      pending: true,
      approved: false,
      status: "pending-review",
      fingerprint: "fp2",
      approvedDescription: null,
      approvedClassification: null,
    },
    { description: "no name row is skipped" },
  ],
}

describe("Hans per-tool MCP controls (#63)", () => {
  it("lists the detail field-by-field, dropping upstream-only fields", async () => {
    const { backend } = hansBackend(() => jsonResponse(DETAIL))
    const detail = await backend.listMcpTools("docs")
    expect(detail.name).toBe("docs")
    expect(detail.status).toBe("ready")
    expect(detail.protocolVersion).toBe("2024-11-05")
    expect(detail.eventsCapable).toBe(true)
    expect(detail.tools).toHaveLength(2)
    expect(detail.tools[0]).toMatchObject({
      server: "docs",
      name: "search",
      classification: "read",
      enabled: true,
      mode: "allow",
      pending: false,
      approved: true,
      status: "approved",
      fingerprint: "fp1",
      approvedDescription: "Search docs",
    })
    expect(detail.tools[0]?.inputSchema).toEqual({
      type: "object",
      properties: { q: { type: "string" } },
    })
    // Unknown mode words fail safe to ask; pending state stays as reported.
    expect(detail.tools[1]).toMatchObject({
      name: "publish",
      mode: "ask",
      pending: true,
      approved: false,
      status: "pending-review",
      approvedDescription: null,
      approvedClassification: null,
    })
    expect(JSON.stringify(detail)).not.toContain("example.test/mcp")
  })

  it("slices an oversized tool list to 256 entries", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        ...DETAIL,
        tools: Array.from({ length: 300 }, (_, index) => ({
          name: `tool_${index}`,
          description: "t",
          classification: "read",
          enabled: true,
          mode: "allow",
          pending: false,
          approved: true,
          status: "approved",
        })),
      }),
    )
    const detail = await backend.listMcpTools("docs")
    expect(detail.tools).toHaveLength(256)
    expect(detail.tools[255]?.name).toBe("tool_255")
  })

  it("bounds an oversized input schema to the truncated marker", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        ...DETAIL,
        tools: [
          {
            name: "big",
            description: "Big schema",
            classification: "read",
            enabled: true,
            mode: "allow",
            pending: false,
            approved: true,
            status: "approved",
            inputSchema: { type: "object", properties: { blob: "x".repeat(20_000) } },
          },
        ],
      }),
    )
    const detail = await backend.listMcpTools("docs")
    expect(detail.tools[0]?.inputSchema).toEqual({
      type: "object",
      properties: {},
      _truncated: true,
    })
  })

  it("refreshes and approves through the admin routes, mapping 403 to unsupported", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/refresh") || call.url.endsWith("/approve")) {
        return jsonResponse(DETAIL)
      }
      return jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403)
    })
    expect((await backend.refreshMcpTools("docs")).tools).toHaveLength(2)
    expect((await backend.approveMcpTools("docs", { tools: ["publish"] })).name).toBe("docs")
    expect(calls.at(-1)?.body).toEqual({ tools: ["publish"] })
    await backend.approveMcpTools("docs", { all: true })
    expect(calls.at(-1)?.body).toEqual({ all: true })

    const denied = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403),
    )
    const error = await rejectsWith(denied.backend.refreshMcpTools("docs"), "unsupported")
    expect(error.message).toContain("hans#63")
    await rejectsWith(
      denied.backend.approveMcpTools("docs", { all: true }),
      "unsupported",
    )
  })

  it("patches one tool, rejects an empty patch locally and keeps pending-enable as conflict", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "PATCH") {
        return jsonResponse({
          name: "publish",
          description: "Publish a page",
          classification: "write",
          enabled: false,
          mode: "block",
          pending: true,
          approved: false,
          status: "pending-review",
        })
      }
      return jsonResponse({}, 404)
    })
    const before = calls.length
    await rejectsWith(backend.setMcpToolPolicy("docs", "publish", {}), "invalid")
    expect(calls.length).toBe(before)

    const policy = await backend.setMcpToolPolicy("docs", "publish", { mode: "block" })
    expect(policy.mode).toBe("block")
    expect(policy.server).toBe("docs")
    expect(calls.at(-1)?.method).toBe("PATCH")
    expect(calls.at(-1)?.body).toEqual({ mode: "block" })

    const pending = hansBackend(() =>
      jsonResponse(
        { _tag: "Conflict", message: "pending tool cannot be enabled before approval" },
        409,
      ),
    )
    const error = await rejectsWith(
      pending.backend.setMcpToolPolicy("docs", "publish", { enabled: true }),
      "conflict",
    )
    expect(error.message).toContain("pending tool cannot be enabled")
  })

  it("runs one tool, deep-sanitizes the result and pins approval-required wording", async () => {
    const ok = hansBackend(() =>
      jsonResponse({
        server: "docs",
        tool: "search",
        ok: true,
        result: { hits: ["a"], token: "s3cret-pw" },
      }),
    )
    const ran = await ok.backend.runMcpTool("docs", "search", {
      arguments: { q: "x" },
      approved: true,
    })
    expect(ran).toEqual({
      server: "docs",
      tool: "search",
      ok: true,
      result: { hits: ["a"], token: "[redacted]" },
    })
    expect(ok.calls.at(-1)?.body).toEqual({ arguments: { q: "x" }, approved: true })

    const ask = hansBackend(() =>
      jsonResponse(
        { _tag: "ApprovalRequired", message: "approval required", status: "approval-required" },
        409,
      ),
    )
    const error = await rejectsWith(
      ask.backend.runMcpTool("docs", "publish", { arguments: {} }),
      "conflict",
    )
    expect(error.message).toBe("MCP tool run requires approval (mode: ask)")

    // Casing variants of the Hans wording pin the same fixed message.
    const askCased = hansBackend(() =>
      jsonResponse(
        { _tag: "ApprovalRequired", message: "Approval Required by policy" },
        409,
      ),
    )
    const cased = await rejectsWith(
      askCased.backend.runMcpTool("docs", "publish", { arguments: {} }),
      "conflict",
    )
    expect(cased.message).toBe("MCP tool run requires approval (mode: ask)")

    // Deep-sanitized result strings are bounded at 4096 characters.
    const big = hansBackend(() =>
      jsonResponse({
        server: "docs",
        tool: "search",
        ok: true,
        result: { blob: "y".repeat(5_000) },
      }),
    )
    const bigRan = await big.backend.runMcpTool("docs", "search", { arguments: {} })
    const blob = (bigRan.result as { blob: string }).blob
    expect(blob).toHaveLength(4096)
    expect(blob.endsWith("…")).toBe(true)

    const blocked = hansBackend(() =>
      jsonResponse(
        { _tag: "Conflict", message: "MCP tool is blocked by policy", mode: "block" },
        409,
      ),
    )
    const blockedError = await rejectsWith(
      blocked.backend.runMcpTool("docs", "publish", { arguments: {}, approved: true }),
      "conflict",
    )
    expect(blockedError.message).toBe("MCP tool is blocked by policy")

    const denied = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403),
    )
    await rejectsWith(
      denied.backend.runMcpTool("docs", "search", { arguments: {} }),
      "unsupported",
    )
  })

  it("discovers push events field-by-field, dropping schemas", async () => {
    const { backend, calls } = hansBackend((call) => {
      expect(call.url).toBe("http://hans.internal:8787/api/mcp/servers/docs/events")
      return jsonResponse({
        server: "docs",
        protocolVersion: "2026-07-28",
        eventsCapable: true,
        status: "ready",
        events: [
          {
            name: "ping",
            description: "A ping arrived",
            delivery: ["push"],
            inputSchema: { type: "object" },
            payloadSchema: { type: "object" },
          },
          {
            name: "needs-id",
            description: "Needs an id argument",
            delivery: ["push"],
            inputSchema: {
              type: "object",
              properties: { id: { type: "string", description: "SECRET_SCHEMA_TEXT" } },
              required: ["id"],
            },
          },
          { description: "nameless rows are skipped" },
        ],
      })
    })
    const discovery = await backend.listMcpServerEvents("docs")
    expect(calls).toHaveLength(1)
    expect(discovery).toEqual({
      name: "docs",
      status: "ready",
      eventsCapable: true,
      events: [
        { name: "ping", description: "A ping arrived", delivery: ["push"], requiresArgs: false },
        { name: "needs-id", description: "Needs an id argument", delivery: ["push"], requiresArgs: true },
      ],
    })
    expect(JSON.stringify(discovery)).not.toContain("payloadSchema")
    // Only the required-props presence crosses, never the schema itself.
    expect(JSON.stringify(discovery)).not.toContain("SECRET_SCHEMA_TEXT")
  })

  it("maps disabled automations on event discovery to unsupported", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ _tag: "AutomationsDisabled", message: "automations are disabled" }, 403),
    )
    await rejectsWith(backend.listMcpServerEvents("docs"), "unsupported")
  })
})
