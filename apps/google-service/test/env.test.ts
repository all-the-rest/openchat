import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import { loadGoogleEnv, parseAllowedOrigins, readTokenKey } from "../src/env"

function base(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    GOOGLE_TOKEN_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_TOKEN: "internal-token-0123456789abcdef0123456789",
    GMAIL_MCP_TOKEN: "gmail-mcp-token-0123456789abcdef0123456789",
    CALENDAR_MCP_TOKEN: "calendar-mcp-token-0123456789abcdef012345",
    GOOGLE_CLIENT_ID: "client-id",
    GOOGLE_CLIENT_SECRET: "client-secret",
    GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com",
    ...overrides,
  }
}

describe("loadGoogleEnv", () => {
  it("loads the documented defaults", () => {
    const env = loadGoogleEnv(base())
    expect(env.PORT).toBe(8805)
    expect(env.MCP_PORT).toBe(8806)
    expect(env.TOKEN_FILE).toBe("/data/google/tokens.json")
    expect(env.ALLOWED_ORIGINS).toEqual(["https://chat.example.com"])
    expect(env.TOKEN_KEY.length).toBe(32)
    expect(env.STATE_TTL_MS).toBe(10 * 60_000)
    expect(env.GMAIL_ALLOW_DIRECT_SEND).toBe(false)
    expect(env.DEFAULT_TIMEZONE).toBe("Europe/Vienna")
    expect(env.CONFIGURED).toBe(true)
  })

  it("boots unconfigured with neither a web client pair nor origins (#288)", () => {
    const env = loadGoogleEnv(
      base({
        GOOGLE_CLIENT_ID: undefined,
        GOOGLE_CLIENT_SECRET: undefined,
        GOOGLE_ALLOWED_ORIGINS: undefined,
      }),
    )
    expect(env.CONFIGURED).toBe(false)
    expect(env.CLIENT_ID).toBe("")
    expect(env.ALLOWED_ORIGINS).toEqual([])
  })

  it("still validates origins when they are set without a web client (#288)", () => {
    expect(() =>
      loadGoogleEnv(
        base({
          GOOGLE_CLIENT_ID: undefined,
          GOOGLE_CLIENT_SECRET: undefined,
          GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com/apps",
        }),
      ),
    ).toThrow(/GOOGLE_ALLOWED_ORIGINS/)
  })

  it("reads the MCP listener port, the send gate and the time zone", () => {
    const env = loadGoogleEnv(
      base({
        GOOGLE_MCP_PORT: "9000",
        GMAIL_ALLOW_DIRECT_SEND: "true",
        GOOGLE_DEFAULT_TIMEZONE: "UTC",
      }),
    )
    expect(env.MCP_PORT).toBe(9000)
    expect(env.GMAIL_ALLOW_DIRECT_SEND).toBe(true)
    expect(env.DEFAULT_TIMEZONE).toBe("UTC")
  })

  it.each([
    ["a missing token key", base({ GOOGLE_TOKEN_KEY: undefined }), /GOOGLE_TOKEN_KEY/],
    ["a short token key", base({ GOOGLE_TOKEN_KEY: randomBytes(16).toString("base64") }), /GOOGLE_TOKEN_KEY/],
    ["a short internal token", base({ GOOGLE_INTERNAL_TOKEN: "short" }), /GOOGLE_INTERNAL_TOKEN/],
    ["a missing Gmail MCP token", base({ GMAIL_MCP_TOKEN: undefined }), /GMAIL_MCP_TOKEN/],
    ["a short Calendar MCP token", base({ CALENDAR_MCP_TOKEN: "short" }), /CALENDAR_MCP_TOKEN/],
    [
      "the same Gmail and Calendar MCP token",
      base({ CALENDAR_MCP_TOKEN: "gmail-mcp-token-0123456789abcdef0123456789" }),
      /must differ/,
    ],
    [
      "the Gmail MCP token reused as the internal token",
      base({ GMAIL_MCP_TOKEN: "internal-token-0123456789abcdef0123456789" }),
      /GMAIL_MCP_TOKEN must differ from GOOGLE_INTERNAL_TOKEN/,
    ],
    [
      "the Calendar MCP token reused as the internal token",
      base({ CALENDAR_MCP_TOKEN: "internal-token-0123456789abcdef0123456789" }),
      /CALENDAR_MCP_TOKEN must differ from GOOGLE_INTERNAL_TOKEN/,
    ],
    ["a half client pair", base({ GOOGLE_CLIENT_SECRET: undefined }), /GOOGLE_CLIENT_ID/],
    ["a half Desktop client pair", base({ GOOGLE_DESKTOP_CLIENT_ID: "desktop-id" }), /GOOGLE_DESKTOP_CLIENT_SECRET/],
    ["no allowed origins", base({ GOOGLE_ALLOWED_ORIGINS: undefined }), /GOOGLE_ALLOWED_ORIGINS/],
    ["an origin with a path", base({ GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com/apps" }), /GOOGLE_ALLOWED_ORIGINS/],
    ["an origin with a query", base({ GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com?x=1" }), /GOOGLE_ALLOWED_ORIGINS/],
    ["an invalid internal port", base({ GOOGLE_INTERNAL_PORT: "99999" }), /GOOGLE_INTERNAL_PORT/],
    ["an invalid MCP port", base({ GOOGLE_MCP_PORT: "0" }), /GOOGLE_MCP_PORT/],
    ["an invalid direct-send flag", base({ GMAIL_ALLOW_DIRECT_SEND: "yes" }), /GMAIL_ALLOW_DIRECT_SEND/],
    ["an unknown time zone", base({ GOOGLE_DEFAULT_TIMEZONE: "Mars/Olympus" }), /GOOGLE_DEFAULT_TIMEZONE/],
  ])("refuses %s", (_label, source, pattern) => {
    expect(() => loadGoogleEnv(source)).toThrow(pattern)
  })

  it.each([
    ["Gmail", base({ GMAIL_MCP_TOKEN: "internal-token-0123456789abcdef0123456789" }), "internal-token-0123456789abcdef0123456789"],
    ["Calendar", base({ CALENDAR_MCP_TOKEN: "internal-token-0123456789abcdef0123456789" }), "internal-token-0123456789abcdef0123456789"],
  ])("does not echo the %s/internal token collision", (_label, source, token) => {
    let thrown: unknown
    try {
      loadGoogleEnv(source)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).not.toContain(token)
  })

  it("reads the optional Desktop client pair and derives the import token file", () => {
    const env = loadGoogleEnv(
      base({
        GOOGLE_DESKTOP_CLIENT_ID: "desktop-id",
        GOOGLE_DESKTOP_CLIENT_SECRET: "desktop-secret",
      }),
    )
    expect(env.DESKTOP_CLIENT_ID).toBe("desktop-id")
    expect(env.DESKTOP_CLIENT_SECRET).toBe("desktop-secret")
    expect(env.IMPORT_TOKEN_FILE).toBe("/data/google/import-token.json")
    const custom = loadGoogleEnv(
      base({
        GOOGLE_TOKEN_FILE: "/data/other/tokens.json",
        GOOGLE_IMPORT_TOKEN_FILE: "/data/other/pending.json",
      }),
    )
    expect(custom.IMPORT_TOKEN_FILE).toBe("/data/other/pending.json")
    expect(loadGoogleEnv(base()).DESKTOP_CLIENT_ID).toBeNull()
  })

  it("requires https origins in production", () => {
    expect(() =>
      loadGoogleEnv(base({ NODE_ENV: "production", GOOGLE_ALLOWED_ORIGINS: "http://chat.example.com" })),
    ).toThrow(/https/)
    expect(
      loadGoogleEnv(base({ NODE_ENV: "production", GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com" }))
        .ALLOWED_ORIGINS,
    ).toEqual(["https://chat.example.com"])
  })

  it("reads the client pair from a 0600 client file and refuses a readable one in production", () => {
    const file = "/data/google/client.json"
    const content = JSON.stringify({ web: { client_id: "file-id", client_secret: "file-secret" } })
    const source = base({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined, GOOGLE_CLIENT_FILE: file })
    const env = loadGoogleEnv(source, {
      readFile: () => content,
      fileMode: () => 0o600,
    })
    expect(env.CLIENT_ID).toBe("file-id")
    expect(env.CLIENT_SECRET).toBe("file-secret")
    expect(() =>
      loadGoogleEnv(
        { ...source, NODE_ENV: "production" },
        { readFile: () => content, fileMode: () => 0o644 },
      ),
    ).toThrow(/0600/)
  })

  it("reads the token key from a 0600 key file and refuses a readable one in production", () => {
    const file = "/data/google/token-key"
    const key = randomBytes(32).toString("base64")
    const source = base({ GOOGLE_TOKEN_KEY: undefined, GOOGLE_TOKEN_KEY_FILE: file })
    expect(loadGoogleEnv(source, { readFile: () => key, fileMode: () => 0o600 }).TOKEN_KEY.length).toBe(32)
    expect(() =>
      loadGoogleEnv({ ...source, NODE_ENV: "production" }, { readFile: () => key, fileMode: () => 0o640 }),
    ).toThrow(/GOOGLE_TOKEN_KEY_FILE.*0600/)
  })

  it("refuses an env token key and a key file together", () => {
    expect(() =>
      loadGoogleEnv(base({ GOOGLE_TOKEN_KEY_FILE: "/data/google/token-key" }), {
        readFile: () => randomBytes(32).toString("base64"),
        fileMode: () => 0o600,
      }),
    ).toThrow(/either/)
  })

  it("refuses env credentials and a client file together", () => {
    expect(() =>
      loadGoogleEnv(base({ GOOGLE_CLIENT_FILE: "/data/google/client.json" }), {
        readFile: () => "{}",
        fileMode: () => 0o600,
      }),
    ).toThrow(/either/)
  })
})

describe("readTokenKey / parseAllowedOrigins", () => {
  it("deduplicates origins and normalizes the default port", () => {
    expect(
      parseAllowedOrigins(
        "https://chat.example.com, https://chat.example.com:443 ,http://localhost:8787",
        false,
      ),
    ).toEqual(["https://chat.example.com", "http://localhost:8787"])
  })

  it("rejects a key that does not decode to 32 bytes", () => {
    expect(() => readTokenKey(randomBytes(31).toString("base64"))).toThrow(/32 bytes/)
    expect(readTokenKey(randomBytes(32).toString("base64")).length).toBe(32)
  })
})
