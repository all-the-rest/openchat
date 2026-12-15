import type { Server } from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import {
  createMcpHttpServer,
  requireMcpHttpToken,
  serveMcpHttp,
  type McpHttpOptions,
  type McpRpcHandler,
} from "../src/http"

const TOKEN = "shared-transport-token-0123456789abcdef"

type StubCall = (args: unknown) => Promise<{ text: string; isError: boolean }>
const call: StubCall = async () => ({ text: "ok", isError: false })

const handleRpc: McpRpcHandler<StubCall> = async (message, callFn) => {
  const record = message as { method?: unknown; id?: unknown; params?: unknown }
  const id = typeof record?.id === "string" || typeof record?.id === "number" ? record.id : null
  if (record?.method === "notifications/initialized") return null
  if (record?.method === "tools/call") {
    const result = await callFn((record.params as { arguments?: unknown })?.arguments)
    return { jsonrpc: "2.0", id, result }
  }
  return {
    jsonrpc: "2.0",
    id,
    result: { serverInfo: { name: "stub" }, pong: true },
  }
}

const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

async function start(token: string = TOKEN): Promise<string> {
  const server = createMcpHttpServer(call, handleRpc, { token })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (typeof address !== "object" || address === null) throw new Error("no address")
  return `http://127.0.0.1:${address.port}`
}

function rpc(method: string, params?: unknown, ...rest: [unknown?]) {
  const id = rest.length > 0 ? rest[0] : 1
  return id === undefined
    ? { jsonrpc: "2.0", method, params }
    : { jsonrpc: "2.0", id, method, params }
}

async function post(base: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

describe("shared MCP HTTP transport", () => {
  it("cannot be constructed without a token (undefined, empty, or blank)", () => {
    for (const bad of [undefined, "", "   "]) {
      const options = { token: bad } as unknown as McpHttpOptions
      expect(() => createMcpHttpServer(call, handleRpc, options)).toThrow(
        "MCP HTTP bearer token is required",
      )
      expect(() => serveMcpHttp(call, handleRpc, 0, options)).toThrow(
        "MCP HTTP bearer token is required",
      )
    }
    // A JS caller passing no options object at all fails the same way.
    const missing = undefined as unknown as McpHttpOptions
    expect(() => createMcpHttpServer(call, handleRpc, missing)).toThrow(
      "MCP HTTP bearer token is required",
    )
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

  it("requires the configured bearer token", async () => {
    const base = await start()
    expect(
      (
        await post(base, rpc("ping"), { authorization: "" })
      ).status,
    ).toBe(401)
    expect((await post(base, rpc("ping"), { authorization: "Bearer wrong" })).status).toBe(401)
    expect((await post(base, rpc("ping"))).status).toBe(200)
    expect(await (await post(base, rpc("ping"))).json()).toMatchObject({
      result: { pong: true },
    })
  })

  it("forwards tools/call to the injected handler and answers notifications with 202", async () => {
    const base = await start()
    const response = await post(
      base,
      rpc("tools/call", { name: "stub", arguments: { a: 1 } }, 2),
    )
    expect(await response.json()).toMatchObject({
      result: { text: "ok", isError: false },
    })
    expect((await post(base, rpc("notifications/initialized", {}, undefined))).status).toBe(202)
    expect((await post(base, "{not json")).status).toBe(400)
  })

  it("serves /healthz without auth and rejects unknown paths", async () => {
    const base = await start()
    expect((await fetch(`${base}/healthz`)).status).toBe(200)
    expect((await fetch(`${base}/nope`)).status).toBe(404)
  })
})
