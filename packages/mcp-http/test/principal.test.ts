import type { Server } from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import {
  HANS_PRINCIPAL_ASSERTION_HEADER,
  HANS_PRINCIPAL_SESSION_HEADER,
  HANS_PRINCIPAL_SKEW_SECONDS,
  HANS_PRINCIPAL_TS_HEADER,
  HANS_PRINCIPAL_USER_HEADER,
  createMcpHttpServer,
  hansPrincipalFromEnv,
  signHansPrincipal,
  verifyHansPrincipal,
  type HansPrincipalOptions,
  type McpPrincipal,
} from "../src/http"

const TOKEN = "shared-transport-token-0123456789abcdef"
const SECRET = `principal-${"p".repeat(40)}`
const SERVER = "openchat-memory"
const TOOL = "mem_write"
const NOW_MS = 1_800_000_000_000
const NOW_S = NOW_MS / 1000

const options: HansPrincipalOptions = { secret: SECRET, server: SERVER, now: () => NOW_MS }

function signed(
  overrides: { user?: string; session?: string; tool?: string; server?: string; timestamp?: number } = {},
): Record<string, string> {
  const user = overrides.user ?? "u_alice"
  const session = overrides.session
  const timestamp = overrides.timestamp ?? NOW_S
  return {
    [HANS_PRINCIPAL_USER_HEADER]: user,
    ...(session !== undefined ? { [HANS_PRINCIPAL_SESSION_HEADER]: session } : {}),
    [HANS_PRINCIPAL_TS_HEADER]: String(timestamp),
    [HANS_PRINCIPAL_ASSERTION_HEADER]: signHansPrincipal(SECRET, {
      timestamp,
      server: overrides.server ?? SERVER,
      tool: overrides.tool ?? TOOL,
      user,
      session: session ?? "",
    }),
  }
}

function verify(headers: Record<string, string>, tool = TOOL) {
  return verifyHansPrincipal(options, { tool, header: (name) => headers[name] })
}

describe("Hans MCP principal assertion", () => {
  it("accepts a correctly signed user and session", () => {
    expect(verify(signed({ session: "ses_1" }))).toEqual({
      ok: true,
      principal: { user: "u_alice", session: "ses_1" },
    })
    expect(verify(signed())).toEqual({ ok: true, principal: { user: "u_alice" } })
  })

  it("refuses a missing assertion", () => {
    expect(verify({})).toEqual({ ok: false, reason: "missing" })
  })

  it("refuses a bare x-hans-user header: the assertion is what authenticates it", () => {
    expect(verify({ [HANS_PRINCIPAL_USER_HEADER]: "u_alice" })).toEqual({
      ok: false,
      reason: "invalid",
    })
  })

  it.each([
    ["another user", signed(), { ...signed(), [HANS_PRINCIPAL_USER_HEADER]: "u_bob" }],
    [
      "another session",
      signed({ session: "ses_1" }),
      { ...signed({ session: "ses_1" }), [HANS_PRINCIPAL_SESSION_HEADER]: "ses_2" },
    ],
    [
      "another timestamp",
      signed(),
      { ...signed(), [HANS_PRINCIPAL_TS_HEADER]: String(NOW_S + 1) },
    ],
    ["a garbage assertion", signed(), { ...signed(), [HANS_PRINCIPAL_ASSERTION_HEADER]: "a".repeat(64) }],
  ])("refuses %s", (_label, _base, tampered) => {
    expect(verify(tampered)).toEqual({ ok: false, reason: "forged" })
  })

  it("binds the assertion to the server name and the tool", () => {
    expect(verify(signed({ server: "openchat-artifacts" }))).toEqual({ ok: false, reason: "forged" })
    expect(verify(signed({ tool: "mem_stats" }), TOOL)).toEqual({ ok: false, reason: "forged" })
    expect(verify(signed({ tool: "mem_stats" }), "mem_stats")).toMatchObject({ ok: true })
  })

  it("refuses an assertion outside the skew window", () => {
    const old = signed({ timestamp: NOW_S - HANS_PRINCIPAL_SKEW_SECONDS - 1 })
    expect(verify(old)).toEqual({ ok: false, reason: "stale" })
    const future = signed({ timestamp: NOW_S + HANS_PRINCIPAL_SKEW_SECONDS + 1 })
    expect(verify(future)).toEqual({ ok: false, reason: "stale" })
    expect(verify(signed({ timestamp: NOW_S - HANS_PRINCIPAL_SKEW_SECONDS }))).toMatchObject({
      ok: true,
    })
  })
})

describe("sidecar principal configuration", () => {
  it("is off when neither variable is set", () => {
    expect(hansPrincipalFromEnv({})).toBeUndefined()
    expect(hansPrincipalFromEnv({ HANS_MCP_PRINCIPAL_SECRET: " ", HANS_MCP_SERVER_NAME: " " })).toBeUndefined()
  })

  it("refuses a half-configured or short secret", () => {
    expect(() => hansPrincipalFromEnv({ HANS_MCP_PRINCIPAL_SECRET: SECRET })).toThrow(
      "must be set together",
    )
    expect(() => hansPrincipalFromEnv({ HANS_MCP_SERVER_NAME: SERVER })).toThrow(
      "must be set together",
    )
    expect(() =>
      hansPrincipalFromEnv({ HANS_MCP_PRINCIPAL_SECRET: "short", HANS_MCP_SERVER_NAME: SERVER }),
    ).toThrow("at least 32 characters")
  })

  it("reads the pair when both are set", () => {
    expect(
      hansPrincipalFromEnv({ HANS_MCP_PRINCIPAL_SECRET: SECRET, HANS_MCP_SERVER_NAME: SERVER }),
    ).toEqual({ secret: SECRET, server: SERVER })
  })
})

describe("transport: verified principal reaches the RPC handler", () => {
  const servers: Server[] = []
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  async function start(): Promise<string> {
    const handleRpc = async (
      message: unknown,
      _call: unknown,
      principal?: McpPrincipal,
    ): Promise<unknown> => {
      const id = (message as { id?: unknown }).id ?? null
      return { jsonrpc: "2.0", id, result: { principal: principal ?? null } }
    }
    const server = createMcpHttpServer(async () => ({ text: "ok", isError: false }), handleRpc, {
      token: TOKEN,
      principal: options,
    })
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    if (typeof address !== "object" || address === null) throw new Error("no address")
    return `http://127.0.0.1:${address.port}`
  }

  async function post(
    base: string,
    headers: Record<string, string>,
    method = "tools/call",
    params: unknown = { name: TOOL, arguments: {} },
  ): Promise<Response> {
    return fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
    })
  }

  it("leaves initialize and tools/list ungated while a verifier is configured", async () => {
    const base = await start()
    for (const method of ["initialize", "tools/list"]) {
      const response = await post(base, {}, method, {})
      expect(response.status, method).toBe(200)
      expect(await response.json(), method).toEqual({
        jsonrpc: "2.0",
        id: 7,
        result: { principal: null },
      })
    }
  })

  it("passes the verified principal and refuses a forged one", async () => {
    const base = await start()
    const accepted = await post(base, signed({ session: "ses_1" }))
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({
      jsonrpc: "2.0",
      id: 7,
      result: { principal: { user: "u_alice", session: "ses_1" } },
    })

    const refused = await post(base, {
      ...signed(),
      [HANS_PRINCIPAL_USER_HEADER]: "u_bob",
    })
    expect(refused.status).toBe(200)
    expect(await refused.json()).toEqual({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32001, message: "unauthorized principal" },
    })
  })
})
