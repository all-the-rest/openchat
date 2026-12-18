import type { Server } from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import { createMcpHttpServer, requireMcpHttpToken, type McpHttpOptions } from "../src/http"
import { SERVER_NAME, type ToolHandler } from "../src/mcp"

const call: ToolHandler = async () => ({ text: "ok", isError: false })
const TOKEN = "artifact-sidecar-token-0123456789abcdef"

const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

async function start(options: { token?: string } = {}): Promise<string> {
  const server = createMcpHttpServer(call, { token: options.token ?? TOKEN })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (typeof address !== "object" || address === null) throw new Error("no address")
  return `http://127.0.0.1:${address.port}`
}

function rpc(method: string, params?: unknown, ...rest: [unknown?]) {
  // An explicit undefined id means a notification: omit the field entirely.
  // (A default parameter would swallow the undefined, so this uses rest.)
  const id = rest.length > 0 ? rest[0] : 1
  return id === undefined
    ? { jsonrpc: "2.0", method, params }
    : { jsonrpc: "2.0", id, method, params }
}

async function post(base: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

describe("artifact MCP HTTP transport (issue #65)", () => {
  it("answers the Hans url-transport handshake and tools/list", async () => {
    const base = await start()
    const init = await post(base, rpc("initialize", { protocolVersion: "2024-11-05" }))
    expect(init.status).toBe(200)
    expect(await init.json()).toMatchObject({
      result: { serverInfo: { name: SERVER_NAME } },
    })
    const listed = await post(base, rpc("tools/list", {}, 2))
    const listedBody = (await listed.json()) as {
      result: { tools: { name: string }[] }
    }
    expect(listedBody.result.tools.map((tool) => tool.name)).toEqual([
      "openchat_app_write",
      "openchat_document_write",
      "openchat_document_read",
    ])
  })

  it("forwards tools/call to the handler", async () => {
    const base = await start()
    const response = await post(
      base,
      rpc("tools/call", { name: "openchat_app_write", arguments: { title: "t", code: "x" } }),
    )
    expect(await response.json()).toMatchObject({
      result: { content: [{ type: "text", text: "ok" }] },
    })
  })

  it("answers notifications with 202 and malformed JSON with 400", async () => {
    const base = await start()
    expect((await post(base, rpc("notifications/initialized", {}, undefined))).status).toBe(202)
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
    expect(requireMcpHttpToken(`  ${"y".repeat(32)}  `)).toBe("y".repeat(32))
  })

  it("cannot be constructed tokenless", () => {
    for (const bad of [undefined, "", "   "]) {
      const options = { token: bad } as unknown as McpHttpOptions
      expect(() => createMcpHttpServer(call, options)).toThrow(
        "MCP HTTP bearer token is required",
      )
    }
  })

  it("requires the configured bearer token when one is set", async () => {
    const base = await start({ token: "sidecar-secret" })
    expect((await post(base, rpc("ping"))).status).toBe(401)
    expect((await post(base, rpc("ping"), { authorization: "Bearer wrong" })).status).toBe(401)
    expect(
      (await post(base, rpc("ping"), { authorization: "Bearer sidecar-secret" })).status,
    ).toBe(200)
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
  })
})
