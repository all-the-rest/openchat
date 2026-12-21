import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"

/** Every source needs one credential; the rules themselves live in env-auth. */
const CREDENTIALS = { OPENCHAT_PASSWORD: "dev-password" }

describe("loadEnv", () => {
  it("applies development defaults and warns about the ones it derives", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { OPENCHAT_PASSWORD: "dev-password" },
      warn: (message) => warnings.push(message),
    })

    expect(config.PORT).toBe(8787)
    expect(config.HOST).toBe("127.0.0.1")
    expect(config.TRUST_PROXY).toBe(false)
    expect(config.WORKSPACE_DIR).toBe(process.cwd())
    expect(config.BACKEND_MODE).toBe("fake")
    expect(config.FAKE_SCENARIO).toBe("default")
    expect(config.FAKE_APPS).toBe(true)
    expect(config.OPENCHAT_USER).toBe("owner")
    expect(config.OPENCHAT_PASSWORD).toBe("dev-password")
    expect(config.OPENCHAT_PASSWORD_HASH).toBe("")
    expect(config.AUTH_MODE).toBe("session")
    expect(config.SESSION_TTL_SECONDS).toBe(604_800)
    expect(config.COOKIE_SECURE).toBe(false)
    expect(config.STT_URL).toBe("")
    expect(config.STT_API_KEY).toBe("")
    expect(config.DICTATION_MAX_SECONDS).toBe(120)
    expect(config.DICTATION_MAX_BYTES).toBe(26_214_400)
    expect(config.SESSION_SECRET.length).toBeGreaterThanOrEqual(32)

    expect(warnings.some((entry) => entry.includes("SESSION_SECRET"))).toBe(true)
    expect(warnings.some((entry) => entry.includes("OPENCHAT_PASSWORD"))).toBe(false)
  })

  it("reads explicit values", () => {
    const config = loadEnv({
      source: {
        HOST: "0.0.0.0",
        PORT: "9999",
        WORKSPACE_DIR: "/srv/workspace",
        BACKEND_MODE: "hans",
        HANS_URL: "http://hans:8787",
        HANS_PASSWORD: "hans-secret",
        OPENCHAT_USER: "flo",
        OPENCHAT_PASSWORD: "app-secret",
        AUTH_MODE: "basic",
        SESSION_SECRET: "a".repeat(32),
        SESSION_TTL_SECONDS: "60",
        COOKIE_SECURE: "1",
        TRUST_PROXY: "1",
        STT_URL: "http://stt:8080/v1",
        STT_API_KEY: "stt-secret-key",
        DICTATION_MAX_SECONDS: "45",
        DICTATION_MAX_BYTES: "1048576",
      },
      warn: () => {},
    })

    expect(config).toMatchObject({
      HOST: "0.0.0.0",
      PORT: 9999,
      WORKSPACE_DIR: "/srv/workspace",
      BACKEND_MODE: "hans",
      HANS_URL: "http://hans:8787",
      OPENCHAT_USER: "flo",
      OPENCHAT_PASSWORD: "app-secret",
      AUTH_MODE: "basic",
      SESSION_SECRET: "a".repeat(32),
      SESSION_TTL_SECONDS: 60,
      COOKIE_SECURE: true,
      TRUST_PROXY: true,
      STT_URL: "http://stt:8080/v1",
      STT_API_KEY: "stt-secret-key",
      DICTATION_MAX_SECONDS: 45,
      DICTATION_MAX_BYTES: 1_048_576,
    })
  })

  it("treats a blank STT_URL as no dictation service", () => {
    const config = loadEnv({
      source: { ...CREDENTIALS, STT_URL: "   " },
      warn: () => {},
    })
    expect(config.STT_URL).toBe("")
  })

  it("falls back from invalid dictation caps without echoing values", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: {
        ...CREDENTIALS,
        STT_API_KEY: "never-log-this-key",
        DICTATION_MAX_SECONDS: "not-a-number",
        DICTATION_MAX_BYTES: "-5",
      },
      warn: (message) => warnings.push(message),
    })

    expect(config.DICTATION_MAX_SECONDS).toBe(120)
    expect(config.DICTATION_MAX_BYTES).toBe(26_214_400)
    const text = warnings.join("\n")
    expect(text).toContain("DICTATION_MAX_SECONDS")
    expect(text).toContain("DICTATION_MAX_BYTES")
    expect(text).not.toContain("not-a-number")
    expect(text).not.toContain("-5")
    expect(text).not.toContain("never-log-this-key")
  })

  it("clamps an absurd byte cap to the ceiling and says why", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...CREDENTIALS, DICTATION_MAX_BYTES: "999999999999" },
      warn: (message) => warnings.push(message),
    })

    expect(config.DICTATION_MAX_BYTES).toBe(104_857_600)
    const text = warnings.join("\n")
    expect(text).toContain("DICTATION_MAX_BYTES")
    expect(text).toContain("100 MiB")
    expect(text).not.toContain("999999999999")
  })

  it("binds loopback unless HOST is set explicitly", () => {
    // Container images set HOST=0.0.0.0; a bare local start must not listen on
    // every interface.
    const config = loadEnv({ source: CREDENTIALS, warn: () => {} })
    expect(config.HOST).toBe("127.0.0.1")
    expect(
      loadEnv({ source: { ...CREDENTIALS, HOST: "0.0.0.0" }, warn: () => {} }).HOST,
    ).toBe("0.0.0.0")
  })

  it("falls back from an unknown scenario", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...CREDENTIALS, FAKE_SCENARIO: "nope", SESSION_SECRET: "y" },
      warn: (message) => warnings.push(message),
    })
    expect(config.FAKE_SCENARIO).toBe("default")
    expect(warnings.some((entry) => entry.includes("FAKE_SCENARIO"))).toBe(true)
  })

  it("refuses the fake backend in production", () => {
    expect(() =>
      loadEnv({ source: { NODE_ENV: "production", BACKEND_MODE: "fake" }, warn: () => {} }),
    ).toThrow(/BACKEND_MODE=fake/)
  })

  it("refuses an unknown BACKEND_MODE instead of coercing fake", () => {
    expect(() =>
      loadEnv({ source: { ...CREDENTIALS, BACKEND_MODE: "hanz" }, warn: () => {} }),
    ).toThrow(/BACKEND_MODE must be fake or hans/)
  })
})


describe("fallback paid-turn cap", () => {
  it("reads the new name as a turn count without a deprecation warning", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...CREDENTIALS, FALLBACK_PAID_DAILY_TURNS: "4" },
      warn: (message) => warnings.push(message),
    })
    expect(config.FALLBACK_PAID_DAILY_TURNS).toBe(4)
    expect(warnings.some((entry) => entry.includes("FALLBACK_PAID_DAILY_CAP"))).toBe(false)
  })

  it("accepts the deprecated name as turns and warns once without echoing it", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...CREDENTIALS, FALLBACK_PAID_DAILY_CAP: "7000000" },
      warn: (message) => warnings.push(message),
    })
    expect(config.FALLBACK_PAID_DAILY_TURNS).toBe(7_000_000)
    const deprecations = warnings.filter((entry) => entry.includes("FALLBACK_PAID_DAILY_CAP"))
    expect(deprecations).toHaveLength(1)
    expect(deprecations[0]).toContain("deprecated")
    expect(deprecations[0]).toContain("turns")
    expect(deprecations[0]).not.toContain("7000000")
  })

  it("lets the new name win when both are set", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: {
        ...CREDENTIALS,
        FALLBACK_PAID_DAILY_TURNS: "3",
        FALLBACK_PAID_DAILY_CAP: "9",
      },
      warn: (message) => warnings.push(message),
    })
    expect(config.FALLBACK_PAID_DAILY_TURNS).toBe(3)
    expect(warnings.filter((entry) => entry.includes("FALLBACK_PAID_DAILY_CAP"))).toHaveLength(1)
  })
})
