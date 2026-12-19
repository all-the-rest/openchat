import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * Hans 0.13 first boot writes an inactive `sso` block (`mode: "off"`, empty
 * `trustedProxies`). Password-mode deployments keep SSO env empty, so
 * `--check` must accept that default while still rejecting an active block
 * without a trusted proxy. Split from hans-seed-config.test.ts for the
 * file-length budget.
 */
const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const SEED = join(ROOT, "deploy", "hans", "seed-hans-mcp.py")
const TOKENS = {
  ARTIFACT_MCP_TOKEN: "artifact-token-0123456789abcdef0123456789ab",
  MEMORY_MCP_TOKEN: "memory-token-fedcba9876543210fedcba98765432",
  DOCUMENTS_MCP_TOKEN: "documents-token-89abcdef0123456789abcdef01",
  GMAIL_MCP_TOKEN: "gmail-token-0123456789abcdef0123456789abcd",
  CALENDAR_MCP_TOKEN: "calendar-token-0123456789abcdef01234567",
}
const pythonAvailable = spawnSync("python3", ["--version"], { encoding: "utf8" }).status === 0
const created: string[] = []

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function writeConfig(config: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-hans-seed-sso-"))
  created.push(dir)
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  chmodSync(file, 0o644)
  return file
}

function seed(args: string[]) {
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...TOKENS },
  })
}

interface SeededConfig {
  sso?: Record<string, unknown>
}

describe.skipIf(!pythonAvailable)("Hans MCP seed SSO check", { timeout: 60_000 }, () => {
  it("--check accepts Hans' inactive default sso block and rejects an active one without a proxy", () => {
    const file = writeConfig({
      users: [{ username: "admin", role: "admin" }],
      // Hans 0.13 writes this block on first boot when SSO is not configured.
      sso: {
        mode: "off",
        headers: ["X-Forwarded-User"],
        trustedProxies: [],
        allowBasicAuth: false,
      },
    })
    expect(seed(["--config", file]).status).toBe(0)

    const inactive = seed(["--config", file, "--check"])
    expect(inactive.status, inactive.stderr).toBe(0)

    const active = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    active.sso = { ...active.sso, mode: "header" }
    writeFileSync(file, `${JSON.stringify(active, null, 2)}\n`)
    const activeResult = seed(["--config", file, "--check"])
    expect(activeResult.status).not.toBe(0)
    expect(activeResult.stderr).toContain(
      "config has an active 'sso' block but HANS_SSO_TRUSTED_PROXY is not set",
    )
  })

  it("disables Hans 0.14 automatic SSO account creation and checks drift", () => {
    const file = writeConfig({
      users: [{ username: "admin", role: "admin" }],
      sso: { mode: "off", trustedProxies: [], autoCreateUsers: true },
    })
    const seeded = seed(["--config", file])
    expect(seeded.status, seeded.stderr).toBe(0)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.sso?.autoCreateUsers).toBe(false)
    expect(seed(["--config", file, "--check"]).status).toBe(0)

    config.sso!.autoCreateUsers = "yes"
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
    const drift = seed(["--config", file, "--check"])
    expect(drift.status).not.toBe(0)
    expect(drift.stderr).toContain("sso.autoCreateUsers must be false or unset")
  })
})
