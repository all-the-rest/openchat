import { afterEach, describe, expect, it } from "vitest"
import { GOOGLE_SCOPES, OAuthClientSet } from "../src/auth/oauth"
import {
  DESKTOP_CLIENT_ID,
  INTERNAL_TOKEN,
  TOKEN_URL,
  internalRequest,
  jsonResponse,
  makeHarness,
  type Harness,
} from "./harness"

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function harness(options?: Parameters<typeof makeHarness>[0]): Promise<Harness> {
  const built = await makeHarness(options)
  cleanups.push(built.cleanup)
  return built
}

const REFRESH_TOKEN = "refresh-imported-0123456789abcdef"
const IMPORT_TOKEN = "import-token-0123456789abcdef0123456789abcdef"

function grant(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    access_token: "access-imported",
    expires_in: 3600,
    scope: GOOGLE_SCOPES.join(" "),
    ...overrides,
  }
}

function importRequest(importToken: string | null, body: unknown = { refreshToken: REFRESH_TOKEN }): Request {
  const headers = new Headers()
  if (importToken !== null) headers.set("x-import-token", importToken)
  return internalRequest("/internal/google/import", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

describe("POST /internal/google/import", () => {
  it("requires the internal bearer and a bounded import token", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    const { token } = await h.importTokens.mint()
    expect(
      (
        await h.app.request(
          internalRequest("/internal/google/import", {
            method: "POST",
            body: JSON.stringify({ refreshToken: REFRESH_TOKEN }),
          }, null),
        )
      ).status,
    ).toBe(401)
    expect((await h.app.request(importRequest(null))).status).toBe(400)
    expect((await h.app.request(importRequest("short"))).status).toBe(400)
    expect((await h.app.request(importRequest(IMPORT_TOKEN))).status).toBe(401)
    expect((await h.app.request(importRequest(token))).status).toBe(200)
  })

  it("stores the imported grant with the Desktop client and resolves the account", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    const { token } = await h.importTokens.mint()
    const response = await h.app.request(importRequest(token))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(await h.store.load()).toMatchObject({
      refreshToken: REFRESH_TOKEN,
      accessToken: "access-imported",
      account: "owner@example.com",
      needsAuth: false,
      client: "desktop",
    })
    const exchange = h.tokenCalls.find((call) => call.url === TOKEN_URL)
    const form = new URLSearchParams(String(exchange?.init?.body))
    expect(form.get("grant_type")).toBe("refresh_token")
    expect(form.get("refresh_token")).toBe(REFRESH_TOKEN)
    expect(form.get("client_id")).toBe(DESKTOP_CLIENT_ID)
    expect(h.apiCalls.some((call) => call.url.includes("/gmail/"))).toBe(true)
    const status = await h.app.request(internalRequest("/internal/google/status"))
    expect(await status.json()).toMatchObject({ state: "connected", account: "owner@example.com" })
    expect(h.audit).toContain("import ok")
  })

  it("is single use: the same import token cannot be replayed", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    const { token } = await h.importTokens.mint()
    expect((await h.app.request(importRequest(token))).status).toBe(200)
    const replay = await h.app.request(importRequest(token))
    expect(replay.status).toBe(401)
    expect(h.audit).toContain("import denied")
  })

  it("refuses an expired import token", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    const { token } = await h.importTokens.mint()
    h.advance(10 * 60_000)
    expect((await h.app.request(importRequest(token))).status).toBe(401)
    expect(await h.store.load()).toBeNull()
  })

  it("consumes the import token before storing: a failed refresh burns it", async () => {
    const h = await harness({ tokenResponder: () => new Response("boom", { status: 500 }) })
    const { token } = await h.importTokens.mint()
    expect((await h.app.request(importRequest(token))).status).toBe(503)
    expect(await h.store.load()).toBeNull()
    expect((await h.app.request(importRequest(token))).status).toBe(401)
  })

  it("maps invalid_grant to one fixed refusal without upstream text", async () => {
    const h = await harness({
      tokenResponder: () =>
        jsonResponse({ error: "invalid_grant", error_description: `bad ${REFRESH_TOKEN}` }, 400),
    })
    const { token } = await h.importTokens.mint()
    const response = await h.app.request(importRequest(token))
    expect(response.status).toBe(400)
    const text = await response.text()
    expect(text).not.toContain(REFRESH_TOKEN)
    expect(text).not.toContain("invalid_grant")
    expect(await h.store.load()).toBeNull()
  })

  it.each([
    ["an empty body", "{}"],
    ["a missing refresh token", "{}"],
    ["an empty refresh token", JSON.stringify({ refreshToken: "" })],
    ["a short refresh token", JSON.stringify({ refreshToken: "short" })],
    ["a refresh token with whitespace", JSON.stringify({ refreshToken: "refresh token 1" })],
    ["an oversized refresh token", JSON.stringify({ refreshToken: "r".repeat(4097) })],
    ["an unknown key", JSON.stringify({ refreshToken: REFRESH_TOKEN, scopes: [] })],
    ["non-JSON", "not json"],
  ])("refuses %s without consuming the import token", async (_label, body) => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    const { token } = await h.importTokens.mint()
    expect((await h.app.request(importRequest(token, body))).status).toBe(400)
    expect((await h.app.request(importRequest(token))).status).toBe(200)
  })

  it("refuses a grant that misses one of the three scopes", async () => {
    const h = await harness({
      tokenResponder: () => jsonResponse(grant({ scope: "https://www.googleapis.com/auth/gmail.modify" })),
    })
    const { token } = await h.importTokens.mint()
    expect((await h.app.request(importRequest(token))).status).toBe(400)
    expect(await h.store.load()).toBeNull()
    expect(h.audit).toContain("import invalid")
  })

  it("keeps the required scopes when Google omits them on refresh", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant({ scope: undefined })) })
    const { token } = await h.importTokens.mint()
    expect((await h.app.request(importRequest(token))).status).toBe(200)
    expect((await h.store.load())?.scopes).toEqual([...GOOGLE_SCOPES])
  })

  it("answers not_configured without a Desktop client, after consuming", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    h.deps.import = {
      tokens: h.importTokens,
      oauth: new OAuthClientSet({ web: h.deps.oauth }),
    }
    const { token } = await h.importTokens.mint()
    expect((await h.app.request(importRequest(token))).status).toBe(501)
    expect((await h.app.request(importRequest(token))).status).toBe(401)
  })

  it("never echoes the import or refresh token", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grant()) })
    const { token } = await h.importTokens.mint()
    const success = await (await h.app.request(importRequest(token))).text()
    expect(success).not.toContain(token)
    expect(success).not.toContain(REFRESH_TOKEN)
    const minted = await h.importTokens.mint()
    const failure = await (await h.app.request(importRequest(`${minted.token}wrong`))).text()
    expect(failure).not.toContain(minted.token)
  })
})
