import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * Role migration for the Hans MCP seed (#187, Astra review). The sidecar token
 * identifies no user, so no custom role may hold its permissions, and a
 * definition of Hans' built-in roles is invalid config. Kept beside
 * `hans-seed-config.test.ts` so both files stay within the length budget.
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

interface SeededConfig {
  roles?: Record<string, string[]>
  mcp?: { agents?: Record<string, string[]> }
}

const created: string[] = []
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function writeConfig(config: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-hans-roles-"))
  created.push(dir)
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  return file
}

function seed(file: string, extra: string[] = []) {
  return spawnSync("python3", [SEED, "--config", file, ...extra], {
    encoding: "utf8",
    env: { ...process.env, ...TOKENS },
  })
}

/** An account store beside the config; ids must look like `u_<8+ chars>`. */
function writeAccounts(
  rows: Array<{ id: string; role?: string; disabledAt?: string }>,
): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-hans-accounts-"))
  created.push(dir)
  const path = join(dir, "accounts.json")
  writeFileSync(path, `${JSON.stringify({ users: rows }, null, 2)}\n`)
  return path
}

describe("Hans role migration", () => {
  it("removes a generated built-in role and sidecar grants from any custom role", () => {
    const file = writeConfig({
      roles: {
        admin: ["mcp:openchat-memory"],
        helper: ["mcp:openchat-memory", "keep:me"],
      },
    })
    const result = seed(file)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toContain("removed the definition of built-in role 'admin'")
    expect(result.stderr).toContain("removed mcp:openchat-memory from role 'helper'")

    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.roles?.admin).toBeUndefined()
    expect(config.roles?.helper).toEqual(["keep:me"])
    expect(config.roles?.openchat).toEqual([])

    // The repaired file passes the strict check.
    const check = seed(file, ["--check"])
    expect(check.status, check.stderr).toBe(0)
  })

  it("removes the sidecar tools from the agents while two accounts are enabled", () => {
    const file = writeConfig({ roles: {} })
    const oneFirst = writeAccounts([{ id: "u_owner0001", role: "super-admin" }])
    expect(seed(file, ["--accounts", oneFirst]).status).toBe(0)
    const two = writeAccounts([
      { id: "u_owner0001", role: "super-admin" },
      { id: "u_second0002", role: "user" },
    ])
    const result = seed(file, ["--accounts", two])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toContain("from agent 'general'")
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.mcp?.agents?.general).not.toContain("openchat-artifacts")
    expect(config.mcp?.agents?.build).not.toContain("openchat-memory")
    expect(seed(file, ["--check", "--accounts", two]).status).toBe(0)

    // One enabled account again: the tools come back.
    const one = writeAccounts([
      { id: "u_owner0001", role: "super-admin" },
      { id: "u_second0002", role: "user", disabledAt: "2026-01-01T00:00:00.000Z" },
    ])
    expect(seed(file, ["--accounts", one]).status).toBe(0)
    const restored = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(restored.mcp?.agents?.general).toContain("openchat-artifacts")
    expect(seed(file, ["--check", "--accounts", one]).status).toBe(0)
  })

  it("refuses to seed without --accounts once managed users exist", () => {
    const file = writeConfig({ roles: {} })
    const accounts = writeAccounts([{ id: "u_owner0001", role: "super-admin" }])
    expect(seed(file, ["--accounts", accounts]).status).toBe(0)
    // A token-refresh run without the account store must not restore tools it
    // cannot prove are safe.
    const result = seed(file)
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("managed Hans users exist; pass --accounts")
  })

  it("rejects a residual grant in any role and any built-in definition", () => {
    const file = writeConfig({ roles: {} })
    expect(seed(file).status).toBe(0)
    const good = JSON.parse(readFileSync(file, "utf8")) as SeededConfig

    const cases: Array<[string, Record<string, string[]>, string]> = [
      [
        "helper",
        { ...good.roles, helper: ["mcp:openchat-artifacts"] },
        "role 'helper' grants sidecar permission",
      ],
      ["admin", { ...good.roles, admin: ["*"] }, "role 'admin' is built-in"],
    ]
    for (const [label, roles, message] of cases) {
      writeFileSync(file, `${JSON.stringify({ ...good, roles }, null, 2)}\n`)
      const check = seed(file, ["--check"])
      expect(check.status, label).not.toBe(0)
      expect(check.stderr, label).toContain(message)
    }
  })
})
