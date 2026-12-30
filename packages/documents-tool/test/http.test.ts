import type { Server } from "node:http"
import { signHansPrincipal } from "@openchat/mcp-http"
import { afterEach, describe, expect, it } from "vitest"
import { createMcpHttpServer, requireMcpHttpToken, type McpHttpOptions } from "../src/http"
import { SERVER_NAME, type ToolCall } from "../src/mcp"

const TOKEN = "documents-sidecar-token-fedcba9876543210"
const call: ToolCall = async () => ({ text: "{}", isError: false })
const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

async function start(options: { token?: string; principal?: McpHttpOptions["principal"] } = {}): Promise<string> {
  const server = createMcpHttpServer(call, { token: options.token ?? TOKEN, ...(options.principal ? { principal: options.principal } : {}) })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (typeof address !== "object" || address === null) throw new Error("no address")
  return `http://127.0.0.1:${address.port}`
}

async function post(base: string, body: unknown, token = TOKEN, headers: Record<string, string> = {}) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

const list = { jsonrpc: "2.0", id: 1, method: "tools/list" }

describe("documents MCP HTTP transport (issue #107)", () => {
  it("answers the Hans url-transport handshake and tools/list", async () => {
    const base = await start()
    const init = await post(
      base,
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    )
    expect(init.status).toBe(200)
    expect(await init.json()).toMatchObject({
      result: { serverInfo: { name: SERVER_NAME } },
    })
    const listed = await post(base, list)
    const body = (await listed.json()) as { result: { tools: { name: string }[] } }
    expect(body.result.tools.map((tool) => tool.name)).toEqual([
      "documents_fill",
      "documents_convert",
    ])
  })

  it("forwards tools/call to the handler", async () => {
    const base = await start()
    const response = await post(base, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "documents_convert", arguments: { templatePath: "s/files/a.docx" } },
    })
    expect(await response.json()).toMatchObject({
      result: { content: [{ type: "text", text: "{}" }] },
    })
  })

  it("answers notifications with 202 and malformed JSON with 400", async () => {
    const base = await start()
    expect(
      (await post(base, { jsonrpc: "2.0", method: "notifications/initialized" })).status,
    ).toBe(202)
    expect((await post(base, "{not json")).status).toBe(400)
  })

  it("serves /healthz and rejects unknown paths", async () => {
    const base = await start()
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    expect((await fetch(`${base}/nope`)).status).toBe(404)
  })

  it("refuses HTTP-mode tokens that are unset, blank, or under 32 chars", () => {
    for (const bad of [undefined, "", "   ", "short-token"]) {
      expect(() => requireMcpHttpToken(bad)).toThrow(
        "OPENCHAT_MCP_HTTP_TOKEN must be set to at least 32 characters for HTTP mode",
      )
    }
    expect(requireMcpHttpToken("x".repeat(32))).toBe("x".repeat(32))
  })

  it("cannot be constructed tokenless and requires the bearer at request time", async () => {
    for (const bad of [undefined, "", "   "]) {
      const options = { token: bad } as unknown as McpHttpOptions
      expect(() => createMcpHttpServer(call, options)).toThrow("MCP HTTP bearer token is required")
    }
    const base = await start({ token: "sidecar-secret" })
    expect((await post(base, list, TOKEN)).status).toBe(401)
    expect((await post(base, list, "Bearer wrong")).status).toBe(401)
    // The helper adds "Bearer ", so pass the raw secret here.
    expect((await post(base, list, "sidecar-secret")).status).toBe(200)
  })
})

it("only signed HTTP advertises HTML PDF; signed calls must name their current chat", async () => {
  const signedSecret = "synthetic-hans-principal-secret-0123456789"
  const base = await start({ principal: { server: SERVER_NAME, secret: signedSecret } })
  const signedList = await (await post(base, list)).json()
  expect(signedList).toMatchObject({ result: { tools: [
    { name: "documents_fill" }, { name: "documents_convert" }, { name: "documents_html_to_pdf" }, { name: "documents_list_assets" },
  ] } })
  const body = { jsonrpc: "2.0", id: 3, method: "tools/call", params: {
    name: "documents_html_to_pdf", arguments: { sessionID: "session-a", html: "<p>Example</p>" },
  } }
  function signed(session: string) {
    const timestamp = Math.floor(Date.now() / 1000)
    return {
      "x-hans-user": "test-user",
      "x-hans-session": session,
      "x-hans-assertion-ts": String(timestamp),
      "x-hans-assertion": signHansPrincipal(signedSecret, {
        timestamp, server: SERVER_NAME, tool: body.params.name, user: "test-user", session,
      }),
    }
  }
  expect(await (await post(base, body)).json()).toMatchObject({ error: { code: -32001 } })
  expect(await (await post(base, body, TOKEN, signed("session-b"))).json()).toMatchObject({ result: { isError: true } })
  expect(await (await post(base, body, TOKEN, signed("session-a"))).json()).toMatchObject({ result: { content: [{ text: "{}" }] } })
  const unsigned = await start()
  expect(await (await post(unsigned, body)).json()).toMatchObject({ error: { code: -32602 } })
})
