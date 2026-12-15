import { describe, expect, it, vi } from "vitest"
import type { OpenCodeClient } from "@opencode/client"
import { LiveBackend } from "../src/live"
import { rejectsWith } from "./hans-helpers"

function liveWith(client: Record<string, unknown>): LiveBackend {
  return new LiveBackend({
    baseUrl: "http://unused",
    password: "unused",
    workspace: "/workspace",
    client: client as unknown as OpenCodeClient,
  })
}

describe("LiveBackend MCP admin over the pinned client", () => {
  it("creates a remote server with bearer/header auth and OAuth disabled, then re-reads its status", async () => {
    const add = vi.fn(async () => undefined)
    const live = liveWith({
      experimental: { mcp: { add, remove: vi.fn(async () => undefined) } },
      mcp: {
        list: vi.fn(async () => ({
          data: [{ name: "docs", status: { status: "connected" } }],
        })),
      },
    })
    const created = await live.createMcpServer({
      name: "docs",
      transport: "url",
      url: "https://example.test/mcp",
      auth: { kind: "bearer", value: "tok-secret" },
    })
    expect(created).toEqual({
      name: "docs",
      description: null,
      transport: "url",
      status: "connected",
      managedBy: "api",
    })
    expect(add).toHaveBeenCalledWith({
      server: "docs",
      location: { directory: "/workspace" },
      config: {
        type: "remote",
        url: "https://example.test/mcp",
        headers: { Authorization: "Bearer tok-secret" },
        oauth: false,
      },
    })
    expect(JSON.stringify(created)).not.toContain("tok-secret")

    const headed = await live.createMcpServer({
      name: "docs2",
      transport: "url",
      url: "https://example.test/mcp",
      auth: { kind: "header", name: "X-Api-Key", value: "k" },
    })
    expect(headed.name).toBe("docs2")
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ headers: { "X-Api-Key": "k" } }),
      }),
    )
  })

  it("removes servers and keeps add failures generic", async () => {
    const remove = vi.fn(async () => undefined)
    const live = liveWith({
      experimental: { mcp: { add: vi.fn(async () => undefined), remove } },
      mcp: { list: vi.fn(async () => ({ data: [] })) },
    })
    await live.deleteMcpServer("docs")
    expect(remove).toHaveBeenCalledWith({
      server: "docs",
      location: { directory: "/workspace" },
    })

    const failing = liveWith({
      experimental: {
        mcp: {
          add: vi.fn(async () => {
            throw new Error("upstream tok-secret boom")
          }),
          remove: vi.fn(async () => undefined),
        },
      },
      mcp: { list: vi.fn(async () => ({ data: [] })) },
    })
    const error = await rejectsWith(
      failing.createMcpServer({
        name: "docs",
        transport: "url",
        url: "https://example.test/mcp",
      }),
      "unavailable",
    )
    expect(error.message).not.toContain("tok-secret")
  })

  it("rejects empty and dot-segment server names before any client call", async () => {
    const add = vi.fn(async () => undefined)
    const remove = vi.fn(async () => undefined)
    const live = liveWith({
      experimental: { mcp: { add, remove } },
      mcp: { list: vi.fn(async () => ({ data: [] })) },
    })
    for (const name of ["..", ".", "", " .. "]) {
      await rejectsWith(live.deleteMcpServer(name), "invalid")
      await rejectsWith(
        live.createMcpServer({
          name,
          transport: "url",
          url: "https://example.test/mcp",
        }),
        "invalid",
      )
    }
    expect(add).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })
})

describe("LiveBackend unsupported admin/policy surface", () => {
  it("answers unsupported with the accurate reason for every method without a pinned-client equivalent", async () => {
    const live = liveWith({})
    const calls: Array<[string, () => Promise<unknown>]> = [
      ["no MCP probe", () => live.testMcpServer("docs")],
      ["no MCP reconnect", () => live.reconnectMcpServer("docs")],
      ["per-tool", () => live.listMcpTools("docs")],
      ["per-tool", () => live.refreshMcpTools("docs")],
      ["per-tool", () => live.approveMcpTools("docs", { all: true })],
      ["per-tool", () => live.setMcpToolPolicy("docs", "search", { mode: "allow" })],
      ["MCP tool-run", () => live.runMcpTool("docs", "search", { arguments: {} })],
      ["no session pause", () => live.pauseSession("s1")],
      ["no session pause", () => live.resumeSession("s1")],
      ["config-defined", () => live.getAgentInstructions("build")],
      ["config-defined", () => live.putAgentInstructions("build", "x")],
      ["custom-rules", () => live.listRules()],
      ["custom-rules", () => live.createRule({ actionPattern: { tool: "read" }, mode: "auto" })],
      ["custom-rules", () => live.updateRule("r1", { mode: "auto" })],
      ["custom-rules", () => live.deleteRule("r1")],
      ["handoffs", () => live.listSessionHandoffs("s1")],
      ["handoffs", () => live.markHandoffHandled("s1", "h1")],
    ]
    for (const [needle, call] of calls) {
      const error = await rejectsWith(call(), "unsupported")
      expect(error.message).toContain(needle)
    }
  })
})
