import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"

/**
 * Bounds on the BFF's own listener and its Code status probe. Split from
 * `env.test.ts` to keep both files well under the 400-line ceiling.
 */

function env(overrides: Record<string, string>, warnings: string[] = []) {
  return loadEnv({
    source: { OPENCHAT_PASSWORD: "dev-password", ...overrides },
    warn: (message) => warnings.push(message),
  })
}

describe("BFF env bounds", () => {
  it("rejects a PORT outside 1..65535 and keeps the boundary value", () => {
    const warnings: string[] = []
    expect(env({ PORT: "0" }, warnings).PORT).toBe(8787)
    expect(env({ PORT: "99999" }, warnings).PORT).toBe(8787)
    expect(env({ PORT: "65535" }).PORT).toBe(65_535)
    const text = warnings.join("\n")
    expect(text).toContain("PORT")
    expect(text).not.toContain("99999")
  })

  it("clamps CODE_STATUS_TIMEOUT_MS to 100..10000 ms", () => {
    const warnings: string[] = []
    expect(env({ CODE_STATUS_TIMEOUT_MS: "20" }, warnings).CODE_STATUS_TIMEOUT_MS).toBe(100)
    expect(
      env({ CODE_STATUS_TIMEOUT_MS: "3600000" }, warnings).CODE_STATUS_TIMEOUT_MS,
    ).toBe(10_000)
    expect(env({ CODE_STATUS_TIMEOUT_MS: "100" }).CODE_STATUS_TIMEOUT_MS).toBe(100)
    expect(env({ CODE_STATUS_TIMEOUT_MS: "10000" }).CODE_STATUS_TIMEOUT_MS).toBe(10_000)
    const text = warnings.join("\n")
    expect(text).toContain("CODE_STATUS_TIMEOUT_MS")
    expect(text).not.toContain("3600000")
  })

  it("defaults the pet caps to 20 pets, 8 MiB per sheet and 64 MiB per user", () => {
    const config = env({})
    expect(config.PETS_MAX_PER_USER).toBe(20)
    expect(config.PETS_MAX_SHEET_BYTES).toBe(8_388_608)
    expect(config.PETS_MAX_BYTES_PER_USER).toBe(67_108_864)
  })

  it("clamps pet caps to their floors and ceilings without echoing values", () => {
    const warnings: string[] = []
    const config = env({
      PETS_MAX_PER_USER: "5000",
      PETS_MAX_SHEET_BYTES: "1",
      PETS_MAX_BYTES_PER_USER: "99999999999",
    }, warnings)
    expect(config.PETS_MAX_PER_USER).toBe(1000)
    expect(config.PETS_MAX_SHEET_BYTES).toBe(1024)
    expect(config.PETS_MAX_BYTES_PER_USER).toBe(1024 * 1024 * 1024)
    const text = warnings.join("\n")
    expect(text).toContain("PETS_MAX_PER_USER")
    expect(text).toContain("PETS_MAX_SHEET_BYTES")
    expect(text).toContain("PETS_MAX_BYTES_PER_USER")
    expect(text).not.toContain("99999999999")
  })

  it("warns when the per-user pet cap is below the sheet cap", () => {
    const warnings: string[] = []
    env({ PETS_MAX_SHEET_BYTES: "131072", PETS_MAX_BYTES_PER_USER: "65536" }, warnings)
    expect(warnings.join("\n")).toContain("PETS_MAX_BYTES_PER_USER is below PETS_MAX_SHEET_BYTES")
  })
})
