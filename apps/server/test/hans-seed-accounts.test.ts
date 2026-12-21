import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * Per-user Hans provisioning (#99): the seeder reads the BFF account store
 * (`--accounts`) and upserts one Hans user per enabled account, with a
 * Hans-compatible scrypt hash of a discarded password. Spawns the real
 * `deploy/hans/seed-hans-mcp.py`; skipped only when no `python3` exists.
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

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  created.push(dir)
  return dir
}

function seed(args: string[]) {
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...TOKENS },
  })
}

function writeConfig(dir: string, config: unknown): string {
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  chmodSync(file, 0o644)
  return file
}

describe.skipIf(!pythonAvailable)("Hans per-user provisioning", { timeout: 60_000 }, () => {
  it("provisions one Hans user per account and mirrors disabled state", () => {
    const dir = temp("openchat-hans-accounts-")
    const file = writeConfig(dir, { users: [{ username: "admin", role: "admin" }] })
    expect(seed(["--config", file]).status).toBe(0)
    const accountsFile = join(dir, "accounts.json")
    const account = (id: string, role: string, disabledAt?: string) => ({
      id,
      email: `${id}@example.test`,
      passwordHash: "unused-by-the-seeder",
      role,
      sessionEpoch: 0,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      ...(disabledAt === undefined ? {} : { disabledAt }),
    })
    const writeAccounts = (users: unknown[]) =>
      writeFileSync(accountsFile, JSON.stringify({ version: 1, users, invites: [] }))
    writeAccounts([
      account("u_alpha12345678", "super-admin"),
      account("u_beta123456789", "user"),
      account("u_gamma12345678", "user", "2026-12-01T00:00:00Z"),
    ])

    const seeded = seed(["--config", file, "--accounts", accountsFile])
    expect(seeded.status, seeded.stderr).toBe(0)
    const config = JSON.parse(readFileSync(file, "utf8")) as {
      users: { username: string; role: string; passwordHash?: string; disabled?: boolean }[]
    }
    expect(config.users.map((user) => user.username).sort()).toEqual([
      "admin",
      "u_alpha12345678",
      "u_beta123456789",
      "u_gamma12345678",
    ])
    const alpha = config.users.find((user) => user.username === "u_alpha12345678")!
    expect(alpha.role).toBe("admin")
    expect(config.users.find((user) => user.username === "u_beta123456789")!.role).toBe("openchat")
    expect(config.users.find((user) => user.username === "u_gamma12345678")!.disabled).toBe(true)
    // Hans-compatible scrypt shape: 16-byte salt, 32-byte key, cost 16384.
    expect(alpha.passwordHash).toMatch(/^scrypt\$16384\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/)

    expect(seed(["--config", file, "--accounts", accountsFile, "--check"]).status).toBe(0)
    alpha.disabled = true
    writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
    const disabledDrift = seed(["--config", file, "--accounts", accountsFile, "--check"])
    expect(disabledDrift.status).not.toBe(0)
    expect(disabledDrift.stderr).toContain("Hans user u_alpha12345678 is not enabled like its OpenChat account")
    expect(seed(["--config", file, "--accounts", accountsFile]).status).toBe(0)
    expect(
      (JSON.parse(readFileSync(file, "utf8")) as typeof config).users.find(
        (user) => user.username === "u_alpha12345678",
      )!.disabled,
    ).toBe(false)
    // Idempotent: a second run keeps the generated hash.
    expect(seed(["--config", file, "--accounts", accountsFile]).status).toBe(0)
    const again = JSON.parse(readFileSync(file, "utf8")) as typeof config
    expect(again.users.find((user) => user.username === "u_alpha12345678")!.passwordHash).toBe(
      alpha.passwordHash,
    )

    // Disabling an account is drift; the next seed disables the Hans principal.
    writeAccounts([
      account("u_alpha12345678", "super-admin"),
      account("u_beta123456789", "user", "2026-12-18T00:00:00Z"),
    ])
    const drift = seed(["--config", file, "--accounts", accountsFile, "--check"])
    expect(drift.status).not.toBe(0)
    expect(drift.stderr).toContain("Hans user u_beta123456789 is not disabled like its OpenChat account")
    expect(seed(["--config", file, "--accounts", accountsFile]).status).toBe(0)
    const finalConfig = JSON.parse(readFileSync(file, "utf8")) as typeof config
    expect(finalConfig.users.map((user) => user.username).sort()).toEqual([
      "admin",
      "u_alpha12345678",
      "u_beta123456789",
    ])
    expect(finalConfig.users.find((user) => user.username === "u_beta123456789")!.disabled).toBe(true)
  })
})
