import { describe, expect, it } from "vitest"
import { loadToolEnv } from "../src/env"

const BASE = {
  OPENCHAT_BFF_URL: "http://bff:8787",
  DOCUMENTS_INTERNAL_TOKEN: "documents-internal-token-0123456789abcdef",
}

describe("documents tool env", () => {
  it("needs only the BFF internal token, never service or workspace values", () => {
    const env = loadToolEnv({ source: BASE })
    expect(env).toEqual({ bffUrl: "http://bff:8787", token: BASE.DOCUMENTS_INTERNAL_TOKEN })
    // The sidecar must not read (or need) the BFF-only values at all: a change
    // here would put a service credential or workspace inside the MCP process.
    for (const key of ["DOCUMENTS_TOKEN", "DOCUMENTS_URL", "WORKSPACE_DIR"]) {
      expect(Object.keys(env)).not.toContain(key)
      expect(JSON.stringify(env)).not.toContain(key)
    }
    const noServiceEnv = loadToolEnv({
      source: {
        ...BASE,
        DOCUMENTS_URL: undefined,
        DOCUMENTS_TOKEN: undefined,
        WORKSPACE_DIR: undefined,
      },
    })
    expect(noServiceEnv).toEqual(env)
  })

  it("defaults the BFF URL and accepts a path prefix without a trailing slash", () => {
    expect(loadToolEnv({ source: { DOCUMENTS_INTERNAL_TOKEN: BASE.DOCUMENTS_INTERNAL_TOKEN } }).bffUrl).toBe(
      "http://127.0.0.1:8787",
    )
    expect(loadToolEnv({ source: { ...BASE, OPENCHAT_BFF_URL: "http://bff:8787/bff/" } }).bffUrl).toBe(
      "http://bff:8787/bff",
    )
  })

  it("reads the Hans principal verifier only as a pair", () => {
    const secret = `principal-${"p".repeat(40)}`
    expect(
      loadToolEnv({
        source: {
          DOCUMENTS_INTERNAL_TOKEN: BASE.DOCUMENTS_INTERNAL_TOKEN,
          HANS_MCP_PRINCIPAL_SECRET: secret,
          HANS_MCP_SERVER_NAME: "openchat-documents",
        },
      }),
    ).toMatchObject({ principal: { secret, server: "openchat-documents" } })
    expect(() =>
      loadToolEnv({
        source: {
          DOCUMENTS_INTERNAL_TOKEN: BASE.DOCUMENTS_INTERNAL_TOKEN,
          HANS_MCP_SERVER_NAME: "openchat-documents",
        },
      }),
    ).toThrow(/must be set together/)
  })

  it("refuses a missing or short token and a malformed BFF URL", () => {
    expect(() => loadToolEnv({ source: {} })).toThrow("DOCUMENTS_INTERNAL_TOKEN")
    expect(() => loadToolEnv({ source: { DOCUMENTS_INTERNAL_TOKEN: "   " } })).toThrow(
      "DOCUMENTS_INTERNAL_TOKEN",
    )
    expect(() => loadToolEnv({ source: { DOCUMENTS_INTERNAL_TOKEN: "short" } })).toThrow(
      "at least 32 characters",
    )
    for (const url of ["file:///etc/passwd", "http://user:pw@bff:8787", "http://bff:8787/?x=1"]) {
      expect(() => loadToolEnv({ source: { ...BASE, OPENCHAT_BFF_URL: url } })).toThrow(
        "OPENCHAT_BFF_URL",
      )
    }
    // A valid token succeeds; refusals name the variable, never the value.
    const long = `secret-${"x".repeat(40)}`
    expect(loadToolEnv({ source: { DOCUMENTS_INTERNAL_TOKEN: long } }).token).toBe(long)
  })
})
