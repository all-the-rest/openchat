import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"
import { loadHansEnv } from "../src/env-hans"

const CREDENTIALS = { OPENCHAT_PASSWORD: "dev-password" }

describe("Hans backend env", () => {
  it("applies defaults and warns when mode hans has no password", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...CREDENTIALS, BACKEND_MODE: "hans" },
      warn: (message) => warnings.push(message),
    })
    expect(config.BACKEND_MODE).toBe("hans")
    expect(config.HANS_URL).toBe("http://127.0.0.1:8787")
    expect(config.HANS_USERNAME).toBe("hans")
    expect(config.HANS_PASSWORD).toBe("")
    expect(config.HANS_MODEL).toBe("")
    expect(config.HANS_SSO_HEADER).toBe("")
    expect(config.HANS_SYNC_USER).toBe("openchat-sync")
    expect(warnings).toContain(
      "BACKEND_MODE=hans without HANS_PASSWORD; Hans will answer 401",
    )
  })

  it("reads explicit Hans values and stays quiet with a password", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: {
        ...CREDENTIALS,
        BACKEND_MODE: "hans",
        HANS_URL: "https://hans.internal:8787/base/",
        HANS_USERNAME: "openchat-svc",
        HANS_PASSWORD: "p@ss word",
        HANS_MODEL: " fake-model ",
        HANS_SSO_HEADER: " X-OpenChat-User ",
        HANS_SYNC_USER: " mirror-bot ",
      },
      warn: (message) => warnings.push(message),
    })
    expect(config.HANS_URL).toBe("https://hans.internal:8787/base")
    expect(config.HANS_USERNAME).toBe("openchat-svc")
    expect(config.HANS_PASSWORD).toBe("p@ss word")
    expect(config.HANS_MODEL).toBe("fake-model")
    expect(config.HANS_SSO_HEADER).toBe("X-OpenChat-User")
    expect(config.HANS_SYNC_USER).toBe("mirror-bot")
    expect(warnings.some((warning) => warning.includes("HANS_PASSWORD"))).toBe(false)
  })

  it("rejects an SSO header name that is not a single HTTP token", () => {
    for (const value of ["X OpenChat User", "X-OpenChat-User, X-Other", "X-OpenChat-User:"]) {
      expect(() =>
        loadEnv({
          source: { ...CREDENTIALS, BACKEND_MODE: "hans", HANS_SSO_HEADER: value },
          warn: () => {},
        }),
      ).toThrow(/HANS_SSO_HEADER must be a single HTTP header token/)
    }
  })

  it("throws for an unknown BACKEND_MODE instead of coercing fake", () => {
    let message = ""
    try {
      loadEnv({ source: { ...CREDENTIALS, BACKEND_MODE: "hans-not-real" }, warn: () => {} })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("BACKEND_MODE must be fake or hans")
    expect(message).not.toContain("hans-not-real")
  })

  it("does not warn about HANS_PASSWORD outside mode hans", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...CREDENTIALS, BACKEND_MODE: "fake" },
      warn: (message) => warnings.push(message),
    })
    expect(config.BACKEND_MODE).toBe("fake")
    expect(warnings.some((warning) => warning.includes("HANS_PASSWORD"))).toBe(false)
  })

  it("refuses a production hans boot without HANS_PASSWORD", () => {
    expect(() =>
      loadEnv({
        source: { ...CREDENTIALS, NODE_ENV: "production", BACKEND_MODE: "hans" },
        warn: () => {},
      }),
    ).toThrow(/HANS_PASSWORD must be set/)
  })

  it("allows passwordless production Hans config when the trusted identity header is enabled", () => {
    const warnings: string[] = []
    const config = loadHansEnv(
      {
        ...CREDENTIALS,
        NODE_ENV: "production",
        BACKEND_MODE: "hans",
        HANS_SSO_HEADER: "X-OpenChat-User",
      },
      {
        backendMode: "hans",
        authMode: "session",
        production: true,
        warn: (message) => warnings.push(message),
      },
    )
    expect(config.HANS_PASSWORD).toBe("")
    expect(config.HANS_SSO_HEADER).toBe("X-OpenChat-User")
    expect(warnings).toEqual([])
  })

  it("allows trusted-header SSO with browser header mode", () => {
    const config = loadHansEnv(
      {
        ...CREDENTIALS,
        BACKEND_MODE: "hans",
        HANS_SSO_HEADER: "X-OpenChat-User",
      },
      {
        backendMode: "hans",
        authMode: "header",
        production: true,
        warn: () => undefined,
      },
    )
    expect(config.HANS_SSO_HEADER).toBe("X-OpenChat-User")
    expect(config.HANS_PASSWORD).toBe("")
  })

  it("fails closed when trusted-header SSO is paired with Basic account mode", () => {
    expect(() =>
      loadEnv({
        source: {
          ...CREDENTIALS,
          BACKEND_MODE: "hans",
          AUTH_MODE: "basic",
          HANS_SSO_HEADER: "X-OpenChat-User",
          HANS_PASSWORD: "service-password",
        },
        warn: () => undefined,
      }),
    ).toThrow(/HANS_SSO_HEADER requires AUTH_MODE=session or header/)
  })

  it("fails the boot for a malformed or credential-bearing HANS_URL", () => {
    expect(() =>
      loadEnv({ source: { ...CREDENTIALS, HANS_URL: "hans:8787" }, warn: () => {} }),
    ).toThrow("must use http or https")
    expect(() =>
      loadEnv({ source: { ...CREDENTIALS, HANS_URL: "not a url" }, warn: () => {} }),
    ).toThrow("absolute http(s) URL")
    expect(() =>
      loadEnv({ source: { ...CREDENTIALS, HANS_URL: "ftp://hans:8787" }, warn: () => {} }),
    ).toThrow("must use http or https")
    expect(() =>
      loadEnv({
        source: { ...CREDENTIALS, HANS_URL: "http://owner:hans-secret@hans:8787" },
        warn: () => {},
      }),
    ).toThrow("must not embed credentials")
  })
})
