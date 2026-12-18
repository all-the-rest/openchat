import type { Server } from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import { handleCalendarRpc, CALENDAR_SERVER_NAME } from "../src/mcp/calendar"
import { handleGmailRpc, GMAIL_SERVER_NAME } from "../src/mcp/gmail"
import { CALENDAR_MCP_PATH, GMAIL_MCP_PATH, createGoogleMcpServer } from "../src/mcp/server"
import type { ToolCall } from "../src/mcp/common"

/**
 * The MCP surface over the shared HTTP transport: per-endpoint protocol
 * answers, tool isolation, the isError envelope, and one listener serving two
 * paths with independent bearer tokens.
 */

const GMAIL_TOKEN = "gmail-mcp-bearer-0123456789abcdef"
const CALENDAR_TOKEN = "calendar-mcp-bearer-0123456789abc"

const okCall: ToolCall = async () => ({ text: "ok", isError: false })

function rpc(method: string, params?: unknown, ...rest: [(number | string | undefined)?]) {
  // Rest, not a default: an explicit undefined id means a notification.
  const id = rest.length > 0 ? rest[0] : 1
  return id === undefined
    ? { jsonrpc: "2.0", method, params }
    : { jsonrpc: "2.0", id, method, params }
}

interface JsonRpcAnswer {
  result?: { tools?: Array<{ name: string; annotations?: unknown }>; serverInfo?: { name: string }; [key: string]: unknown }
  error?: { code: number; message: string }
}

function answer(value: unknown): JsonRpcAnswer {
  return value as JsonRpcAnswer
}

describe("Gmail/Calendar MCP protocol", () => {
  it("initializes each endpoint with its own server name", async () => {
    expect(answer(await handleGmailRpc(rpc("initialize", { protocolVersion: "2025-06-18" }), okCall)).result?.serverInfo?.name).toBe(
      GMAIL_SERVER_NAME,
    )
    expect(answer(await handleCalendarRpc(rpc("initialize", { protocolVersion: "2024-11-05" }), okCall)).result?.serverInfo?.name).toBe(
      CALENDAR_SERVER_NAME,
    )
    expect(answer(await handleGmailRpc(rpc("initialize", { protocolVersion: "2024-11-05" }), okCall)).result?.protocolVersion).toBe(
      "2024-11-05",
    )
  })

  it("answers ping and drops notifications", async () => {
    expect(await handleGmailRpc(rpc("ping"), okCall)).toEqual({ jsonrpc: "2.0", id: 1, result: {} })
    expect(await handleGmailRpc(rpc("notifications/initialized", {}, undefined), okCall)).toBeNull()
  })

  it("lists only its own tools", async () => {
    const gmail = answer(await handleGmailRpc(rpc("tools/list"), okCall)).result?.tools?.map((tool) => tool.name)
    const calendar = answer(await handleCalendarRpc(rpc("tools/list"), okCall)).result?.tools?.map((tool) => tool.name)
    expect(gmail).toContain("search_emails")
    expect(gmail).not.toContain("list_events")
    expect(calendar).toContain("list_events")
    expect(calendar).not.toContain("search_emails")
    const annotations = answer(await handleGmailRpc(rpc("tools/list"), okCall)).result?.tools?.find(
      (tool) => tool.name === "send_email",
    )?.annotations
    expect(annotations).toEqual({ readOnlyHint: false, destructiveHint: true })
  })

  it("refuses a tool of the other endpoint as unknown", async () => {
    const refused = answer(
      await handleGmailRpc(rpc("tools/call", { name: "list_events", arguments: {} }), okCall),
    )
    expect(refused.error).toEqual({ code: -32602, message: "Unknown tool" })
  })

  it("keeps a tool's isError envelope and hides a thrown error", async () => {
    const flagged = answer(
      await handleGmailRpc(rpc("tools/call", { name: "get_email", arguments: { id: "m1" } }), async () => ({
        text: "needs_auth: Google authorization is required",
        isError: true,
      })),
    )
    expect(flagged.result).toEqual({
      content: [{ type: "text", text: "needs_auth: Google authorization is required" }],
      isError: true,
    })
    const thrown = answer(
      await handleGmailRpc(rpc("tools/call", { name: "get_email", arguments: { id: "m1" } }), async () => {
        throw new Error("upstream detail owner@example.com")
      }),
    )
    expect(thrown.result).toEqual({
      content: [{ type: "text", text: "internal: the tool failed" }],
      isError: true,
    })
    expect(JSON.stringify(thrown)).not.toContain("owner@example.com")
  })
})

describe("Google MCP HTTP listener", () => {
  const servers: Server[] = []
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  async function start(calls: string[] = []): Promise<string> {
    const server = createGoogleMcpServer({
      gmail: {
        token: GMAIL_TOKEN,
        call: async (name) => {
          calls.push(`gmail:${name}`)
          return { text: "gmail ok", isError: false }
        },
      },
      calendar: {
        token: CALENDAR_TOKEN,
        call: async (name) => {
          calls.push(`calendar:${name}`)
          return { text: "calendar ok", isError: false }
        },
      },
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (typeof address !== "object" || address === null) throw new Error("no address")
    return `http://127.0.0.1:${address.port}`
  }

  async function post(base: string, path: string, body: unknown, token: string) {
    return fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  }

  it("requires the bearer of that path, not the other path's", async () => {
    const base = await start()
    expect((await post(base, GMAIL_MCP_PATH, rpc("ping"), GMAIL_TOKEN)).status).toBe(200)
    expect((await post(base, GMAIL_MCP_PATH, rpc("ping"), CALENDAR_TOKEN)).status).toBe(401)
    expect((await post(base, CALENDAR_MCP_PATH, rpc("ping"), CALENDAR_TOKEN)).status).toBe(200)
    expect((await post(base, CALENDAR_MCP_PATH, rpc("ping"), GMAIL_TOKEN)).status).toBe(401)
    expect((await post(base, GMAIL_MCP_PATH, rpc("ping"), "wrong")).status).toBe(401)
  })

  it("serves both paths on one port with healthz and a fixed 404", async () => {
    const base = await start()
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    expect((await post(base, "/mcp", rpc("ping"), GMAIL_TOKEN)).status).toBe(404)
    expect((await post(base, "/gmail", rpc("ping"), GMAIL_TOKEN)).status).toBe(404)
  })

  it("routes tools/call to the dispatcher of its own path", async () => {
    const calls: string[] = []
    const base = await start(calls)
    const gmail = await post(
      base,
      GMAIL_MCP_PATH,
      rpc("tools/call", { name: "search_emails", arguments: { query: "x" } }),
      GMAIL_TOKEN,
    )
    const calendar = await post(
      base,
      CALENDAR_MCP_PATH,
      rpc("tools/call", { name: "list_calendars", arguments: {} }),
      CALENDAR_TOKEN,
    )
    expect(await gmail.json()).toMatchObject({ result: { content: [{ text: "gmail ok" }] } })
    expect(await calendar.json()).toMatchObject({ result: { content: [{ text: "calendar ok" }] } })
    expect(calls).toEqual(["gmail:search_emails", "calendar:list_calendars"])
  })

  it("answers notifications with 202 and malformed JSON with 400", async () => {
    const base = await start()
    expect(
      (await post(base, GMAIL_MCP_PATH, rpc("notifications/initialized", {}, undefined), GMAIL_TOKEN))
        .status,
    ).toBe(202)
    expect((await post(base, GMAIL_MCP_PATH, "{not json", GMAIL_TOKEN)).status).toBe(400)
  })
})
