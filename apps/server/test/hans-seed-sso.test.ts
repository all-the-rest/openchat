import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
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
  EMAIL_MCP_TOKEN: "email-token-0123456789abcdef0123456789ab",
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

function seed(args: string[], env: Record<string, string> = {}) {
  const base = { ...process.env }
  delete base.HANS_MCP_PRINCIPAL_SECRET
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...base, ...TOKENS, ...env },
  })
}

interface SeededConfig {
  sso?: Record<string, unknown>
  users?: { username: string; role?: string; passwordHash?: string; disabled?: boolean }[]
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

  it("enables automatic SSO user creation only with a trusted proxy and checks drift", () => {
    const file = writeConfig({ users: [{ username: "admin", role: "admin" }] })
    const env = {
      HANS_SSO_TRUSTED_PROXY: "172.31.0.3/32",
      HANS_BFF_IP: "172.31.0.3",
      HANS_MCP_PRINCIPAL_SECRET: `principal-${"p".repeat(40)}`,
    }
    const seeded = seed(["--config", file], env)
    expect(seeded.status, seeded.stderr).toBe(0)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.sso?.autoCreateUsers).toBe(true)
    expect(seed(["--config", file, "--check"], env).status).toBe(0)

    config.sso!.autoCreateUsers = false
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
    const drift = seed(["--config", file, "--check"], env)
    expect(drift.status).not.toBe(0)
    expect(drift.stderr).toContain("sso.autoCreateUsers must be true")
  })

  it("accepts only the BFF's host address as trusted proxy, in both modes", () => {
    const file = writeConfig({ users: [{ username: "admin", role: "admin" }] })
    const principal = `principal-${"p".repeat(40)}`
    const env = {
      HANS_SSO_TRUSTED_PROXY: "172.31.0.3/32",
      HANS_BFF_IP: "172.31.0.3",
      HANS_MCP_PRINCIPAL_SECRET: principal,
    }

    const seeded = seed(["--config", file], env)
    expect(seeded.status, seeded.stderr).toBe(0)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.sso?.trustedProxies).toEqual(["172.31.0.3/32"])
    expect(seed(["--config", file, "--check"], env).status).toBe(0)

    // A bare IP is a host too, and the override moves the expected address.
    const moved = {
      HANS_SSO_TRUSTED_PROXY: "172.31.0.9",
      HANS_BFF_IP: "172.31.0.9",
      HANS_MCP_PRINCIPAL_SECRET: principal,
    }
    expect(seed(["--config", file], moved).status).toBe(0)
    expect(seed(["--config", file, "--check"], moved).status).toBe(0)

    // A wildcard, a subnet or a foreign address is refused before writing and
    // reported as drift by --check, even when the config matches the env value.
    const cases: Array<[string, string]> = [
      ["0.0.0.0/0", "host address"],
      ["172.31.0.0/24", "host address"],
      ["172.31.0.7/32", "does not match HANS_BFF_IP=172.31.0.9"],
    ]
    for (const [value, message] of cases) {
      const before = readFileSync(file, "utf8")
      const refused = seed(["--config", file], { ...moved, HANS_SSO_TRUSTED_PROXY: value })
      expect(refused.status, value).not.toBe(0)
      expect(refused.stderr, value).toContain(message)
      // Never mutated: the invalid value cannot be written and compared to itself.
      expect(readFileSync(file, "utf8")).toBe(before)

      const drift = seed(["--config", file, "--check"], { ...moved, HANS_SSO_TRUSTED_PROXY: value })
      expect(drift.status, value).not.toBe(0)
      expect(drift.stderr, value).toContain("drift")
      expect(drift.stderr, value).toContain(message)
    }
  })

  it("ensures the BFF sync user while SSO is configured and never removes it", () => {
    const file = writeConfig({ users: [{ username: "admin", role: "admin" }] })
    const env = {
      HANS_SSO_TRUSTED_PROXY: "172.31.0.3/32",
      HANS_BFF_IP: "172.31.0.3",
      HANS_MCP_PRINCIPAL_SECRET: `principal-${"p".repeat(40)}`,
    }
    // Before SSO there is no sync user.
    expect(seed(["--config", file]).status).toBe(0)
    let config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.users?.map((entry) => entry.username)).toEqual(["admin"])

    const seeded = seed(["--config", file], env)
    expect(seeded.status, seeded.stderr).toBe(0)
    config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    const sync = config.users!.find((entry) => entry.username === "openchat-sync")!
    expect(sync.role).toBe("admin")
    expect(sync.disabled).toBe(false)
    expect(sync.passwordHash).toMatch(
      /^scrypt\$16384\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/,
    )
    expect(seed(["--config", file, "--check"], env).status).toBe(0)

    // A custom name is honoured and the row stays infrastructure even when it
    // carries the managed u_ prefix: --accounts must never sweep it away.
    const accountsFile = join(dirname(file), "accounts.json")
    writeFileSync(
      accountsFile,
      JSON.stringify({
        version: 1,
        users: [
          {
            id: "u_alpha12345678",
            email: "alpha@example.test",
            passwordHash: "unused",
            role: "user",
            sessionEpoch: 0,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        invites: [],
      }),
    )
    const custom = { ...env, HANS_SYNC_USER: "u_sync123456789" }
    expect(seed(["--config", file, "--accounts", accountsFile], custom).status).toBe(0)
    expect(seed(["--config", file, "--accounts", accountsFile, "--check"], custom).status).toBe(0)
    config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.users!.some((entry) => entry.username === "u_sync123456789")).toBe(true)

    // Role or enabled-state drift on the sync user is reported.
    config.users!.find((entry) => entry.username === "openchat-sync")!.role = "openchat"
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
    const drift = seed(["--config", file, "--accounts", accountsFile, "--check"], env)
    expect(drift.status).not.toBe(0)
    expect(drift.stderr).toContain("Hans sync user openchat-sync role is not admin")
  })
})
