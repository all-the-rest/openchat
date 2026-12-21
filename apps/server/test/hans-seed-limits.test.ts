import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * The BFF-to-Hans Basic-auth login floor (issue #185): with SSO off, every BFF
 * API call spends a `limits.loginPerMinute` token. The default 10/min produced
 * 502 "Hans backend rate limit exceeded" on ordinary requests in the live
 * check, so the seeder guarantees at least 600/min. Higher owner values and
 * unrelated limit keys are preserved; `--check` reports drift token-free.
 * Split from hans-seed-config.test.ts for the file-length budget.
 */
const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const SEED = join(ROOT, "deploy", "hans", "seed-hans-mcp.py")
const TOKENS = {
  ARTIFACT_MCP_TOKEN: "artifact-token-0123456789abcdef0123456789ab",
  MEMORY_MCP_TOKEN: "memory-token-fedcba9876543210fedcba98765432",
  DOCUMENTS_MCP_TOKEN: "documents-token-89abcdef0123456789abcdef01",
  GMAIL_MCP_TOKEN: "gmail-token-0123456789abcdef0123456789abcd",
  CALENDAR_MCP_TOKEN: "calendar-token-0123456789abcdef01234567",
  EMAIL_MCP_TOKEN: "email-token-0123456789abcdef0123456789ab",
}
const pythonAvailable = spawnSync("python3", ["--version"], { encoding: "utf8" }).status === 0

interface LimitsConfig {
  limits?: Record<string, unknown>
  sso?: Record<string, unknown>
}

const created: string[] = []
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function seed(args: string[], env: Record<string, string> = {}) {
  // Keep this suite about limits: an ambient SSO proxy would add unrelated drift.
  const base = { ...process.env }
  delete base.HANS_SSO_TRUSTED_PROXY
  delete base.HANS_MCP_PRINCIPAL_SECRET
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...base, ...TOKENS, ...env },
  })
}

function writeConfig(config: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-hans-limits-"))
  created.push(dir)
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  chmodSync(file, 0o600)
  return file
}

function read(file: string): LimitsConfig {
  return JSON.parse(readFileSync(file, "utf8")) as LimitsConfig
}

function write(file: string, config: unknown): void {
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
}

function expectTokenFree(result: ReturnType<typeof seed>): void {
  for (const token of Object.values(TOKENS)) {
    expect(result.stdout).not.toContain(token)
    expect(result.stderr).not.toContain(token)
  }
}

describe.skipIf(!pythonAvailable)("Hans MCP seed login limit", { timeout: 60_000 }, () => {
  it("creates a limits object with the 600/min floor when limits is absent", () => {
    const file = writeConfig({ provider: { type: "none" } })
    const result = seed(["--config", file])
    expect(result.status, result.stderr).toBe(0)
    expect(read(file).limits).toEqual({ loginPerMinute: 600 })
  })

  it("raises a too-low loginPerMinute and keeps unrelated limit keys", () => {
    const file = writeConfig({
      limits: { loginPerMinute: 10, messagesPerMinute: 25, toolCallsPerMinute: 5, ownerKey: "keep" },
    })
    const result = seed(["--config", file])
    expect(result.status, result.stderr).toBe(0)
    expect(read(file).limits).toEqual({
      loginPerMinute: 600,
      messagesPerMinute: 25,
      toolCallsPerMinute: 5,
      ownerKey: "keep",
    })
  })

  it("preserves a higher owner-selected loginPerMinute, up to Hans' 1,000,000 maximum", () => {
    for (const loginPerMinute of [0, 600, 601, 1_000_000]) {
      const file = writeConfig({ limits: { loginPerMinute, messagesPerMinute: 2 } })
      const result = seed(["--config", file])
      expect(result.status, result.stderr).toBe(0)
      expect(read(file).limits).toEqual({ loginPerMinute, messagesPerMinute: 2 })
    }
  })

  it("does not raise the Basic-auth budget when trusted-header SSO is active", () => {
    const env = {
      HANS_SSO_TRUSTED_PROXY: "172.31.0.3/32",
      HANS_MCP_PRINCIPAL_SECRET: `principal-${"p".repeat(40)}`,
    }
    for (const limits of [{ loginPerMinute: 10 }, {}]) {
      const file = writeConfig({
        limits,
        sso: {
          mode: "header",
          headers: ["X-OpenChat-User"],
          trustedProxies: ["172.31.0.3/32"],
          allowBasicAuth: false,
          autoCreateUsers: false,
        },
      })
      const seeded = seed(["--config", file], env)
      expect(seeded.status, seeded.stderr).toBe(0)
      expect(read(file).limits).toEqual(limits)
      expect(seed(["--config", file, "--check"], env).status).toBe(0)
    }
  })

  it("refuses an invalid loginPerMinute or a non-object limits block without writing", () => {
    for (const limits of [
      { loginPerMinute: "600" },
      { loginPerMinute: true },
      { loginPerMinute: -1 },
      { loginPerMinute: 1_000_001 },
    ]) {
      const file = writeConfig({ limits })
      const before = readFileSync(file, "utf8")
      const result = seed(["--config", file])
      expect(result.status, JSON.stringify(limits)).not.toBe(0)
      expect(result.stderr).toContain("limits.loginPerMinute")
      expect(readFileSync(file, "utf8")).toBe(before)
    }
    const shapeFile = writeConfig({ limits: [] })
    const shapeResult = seed(["--config", shapeFile])
    expect(shapeResult.status).not.toBe(0)
    expect(shapeResult.stderr).toContain("config key 'limits' is not an object")
  })

  it("is byte-idempotent for the floor and for a higher owner value", () => {
    for (const initial of [{}, { limits: { loginPerMinute: 900 } }]) {
      const file = writeConfig(initial)
      expect(seed(["--config", file]).status).toBe(0)
      const once = readFileSync(file, "utf8")
      const rerun = seed(["--config", file])
      expect(rerun.status, rerun.stderr).toBe(0)
      expect(rerun.stdout).toContain("kept")
      expect(readFileSync(file, "utf8")).toBe(once)
    }
  })

  it("--check accepts the seeded floor and rejects absent, low and invalid values token-free", () => {
    const file = writeConfig({})
    expect(seed(["--config", file]).status).toBe(0)
    const good = readFileSync(file, "utf8")
    const base = read(file)
    expect(seed(["--config", file, "--check"]).status).toBe(0)

    const absent = { ...base }
    delete absent.limits
    write(file, absent)
    const absentResult = seed(["--config", file, "--check"])
    expect(absentResult.status).not.toBe(0)
    expect(absentResult.stderr).toContain("config key 'limits' is missing or not an object")
    expectTokenFree(absentResult)

    write(file, { ...base, limits: {} })
    const unsetResult = seed(["--config", file, "--check"])
    expect(unsetResult.status).not.toBe(0)
    expect(unsetResult.stderr).toContain("limits.loginPerMinute is unset; expected at least 600")
    expectTokenFree(unsetResult)

    for (const [value, message] of [
      [10, "limits.loginPerMinute is 10; expected at least 600"],
      [-1, "limits.loginPerMinute is outside 0..1000000"],
      ["600", "limits.loginPerMinute is a str"],
      [true, "limits.loginPerMinute is a bool"],
      [1_000_001, "limits.loginPerMinute is outside 0..1000000"],
    ] as const) {
      write(file, { ...base, limits: { ...base.limits, loginPerMinute: value } })
      const drifted = readFileSync(file, "utf8")
      const result = seed(["--config", file, "--check"])
      expect(result.status, String(value)).not.toBe(0)
      expect(result.stderr).toContain(message)
      expectTokenFree(result)
      // Read-only: no drift check rewrites the config.
      expect(readFileSync(file, "utf8")).toBe(drifted)
    }
    write(file, base)
    expect(readFileSync(file, "utf8")).toBe(good)
    expect(seed(["--config", file, "--check"]).status).toBe(0)

    write(file, { ...base, limits: { ...base.limits, loginPerMinute: 0 } })
    expect(seed(["--config", file, "--check"]).status).toBe(0)
  })

  it("--dry-run announces the floor without writing the config", () => {
    const file = writeConfig({})
    const before = readFileSync(file, "utf8")
    const result = seed(["--config", file, "--dry-run"], {})
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("would: ensure limits.loginPerMinute is 0 (unlimited) or >= 600")
    expectTokenFree(result)
    expect(readFileSync(file, "utf8")).toBe(before)
  })
})
