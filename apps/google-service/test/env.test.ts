import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import { loadGoogleEnv, parseAllowedOrigins, readTokenKey } from "../src/env"

function base(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    GOOGLE_TOKEN_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_TOKEN: "internal-token-0123456789abcdef0123456789",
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
    expect(env.TOKEN_FILE).toBe("/data/google/tokens.json")
    expect(env.ALLOWED_ORIGINS).toEqual(["https://chat.example.com"])
    expect(env.TOKEN_KEY.length).toBe(32)
    expect(env.STATE_TTL_MS).toBe(10 * 60_000)
  })

  it.each([
    ["a missing token key", base({ GOOGLE_TOKEN_KEY: undefined }), /GOOGLE_TOKEN_KEY/],
    ["a short token key", base({ GOOGLE_TOKEN_KEY: randomBytes(16).toString("base64") }), /GOOGLE_TOKEN_KEY/],
    ["a short internal token", base({ GOOGLE_INTERNAL_TOKEN: "short" }), /GOOGLE_INTERNAL_TOKEN/],
    ["a half client pair", base({ GOOGLE_CLIENT_SECRET: undefined }), /GOOGLE_CLIENT_ID/],
    ["no allowed origins", base({ GOOGLE_ALLOWED_ORIGINS: undefined }), /GOOGLE_ALLOWED_ORIGINS/],
    ["an origin with a path", base({ GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com/apps" }), /GOOGLE_ALLOWED_ORIGINS/],
    ["an origin with a query", base({ GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com?x=1" }), /GOOGLE_ALLOWED_ORIGINS/],
    ["an invalid port", base({ GOOGLE_INTERNAL_PORT: "99999" }), /GOOGLE_INTERNAL_PORT/],
  ])("refuses %s", (_label, source, pattern) => {
    expect(() => loadGoogleEnv(source)).toThrow(pattern)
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
