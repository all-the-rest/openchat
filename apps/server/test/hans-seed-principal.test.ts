import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * The MCP principal secret in the Hans seed (#97): with
 * HANS_MCP_PRINCIPAL_SECRET set, Hans signs each tools/call for the artifact,
 * memory and documents servers (never the Google paths, which have no BFF
 * internal route); header SSO requires it. `--check` compares it without ever
 * printing it. Spawns the real `deploy/hans/seed-hans-mcp.py`.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const SEED = join(ROOT, "deploy", "hans", "seed-hans-mcp.py")
const PRINCIPAL = `principal-${"p".repeat(40)}`
const TOKENS = {
  ARTIFACT_MCP_TOKEN: "artifact-token-0123456789abcdef0123456789ab",
  MEMORY_MCP_TOKEN: "memory-token-fedcba9876543210fedcba98765432",
  DOCUMENTS_MCP_TOKEN: "documents-token-89abcdef0123456789abcdef01",
  GMAIL_MCP_TOKEN: "gmail-token-0123456789abcdef0123456789abcd",
  CALENDAR_MCP_TOKEN: "calendar-token-0123456789abcdef01234567",
  EMAIL_MCP_TOKEN: "email-token-0123456789abcdef0123456789ab",
}
const PRINCIPAL_SERVERS = ["openchat-artifacts", "openchat-memory", "openchat-documents"]
const TRUSTED_PROXY = "172.31.0.3/32"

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

function seed(args: string[], env: Record<string, string> = TOKENS) {
  const base = { ...process.env }
  delete base.HANS_SSO_TRUSTED_PROXY
  delete base.HANS_MCP_PRINCIPAL_SECRET
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...base, ...env },
  })
}

function writeConfig(dir: string): string {
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify({ users: [{ username: "admin", role: "admin" }] }, null, 2)}\n`)
  chmodSync(file, 0o644)
  return file
}

interface Seeded {
  mcp: { servers: Array<{ name: string; principalSecret?: string }> }
}

function servers(file: string): Map<string, { principalSecret?: string }> {
  const config = JSON.parse(readFileSync(file, "utf8")) as Seeded
  return new Map(config.mcp.servers.map((entry) => [entry.name, entry]))
}

describe.skipIf(!pythonAvailable)("Hans seed: MCP principal secret", { timeout: 60_000 }, () => {
  it("writes principalSecret only on the BFF-side sidecars", () => {
    const file = writeConfig(temp("openchat-hans-principal-"))
    const result = seed(["--config", file], { ...TOKENS, HANS_MCP_PRINCIPAL_SECRET: PRINCIPAL })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).not.toContain(PRINCIPAL)
    expect(result.stderr).not.toContain(PRINCIPAL)

    const entries = servers(file)
    for (const name of PRINCIPAL_SERVERS) {
      expect(entries.get(name)?.principalSecret, name).toBe(PRINCIPAL)
    }
    // No BFF internal route behind Gmail/Calendar: nothing to scope there.
    expect(entries.get("openchat-gmail")?.principalSecret).toBeUndefined()
    expect(entries.get("openchat-calendar")?.principalSecret).toBeUndefined()
  })

  it("leaves the entries without it when the secret is not set", () => {
    const file = writeConfig(temp("openchat-hans-principal-"))
    expect(seed(["--config", file]).status).toBe(0)
    const entries = servers(file)
    for (const name of PRINCIPAL_SERVERS) expect(entries.get(name)?.principalSecret).toBeUndefined()
  })

  it("--check accepts a matching value and refuses a mismatch without printing it", () => {
    const file = writeConfig(temp("openchat-hans-principal-"))
    const env = { ...TOKENS, HANS_MCP_PRINCIPAL_SECRET: PRINCIPAL }
    expect(seed(["--config", file], env).status).toBe(0)
    expect(seed(["--config", file, "--check"], env).status).toBe(0)

    const rotated = `rotated-${"r".repeat(40)}`
    const drift = seed(["--config", file, "--check"], { ...env, HANS_MCP_PRINCIPAL_SECRET: rotated })
    expect(drift.status).not.toBe(0)
    expect(drift.stderr).toContain("principalSecret does not match HANS_MCP_PRINCIPAL_SECRET")
    expect(drift.stderr).not.toContain(rotated)
    expect(drift.stderr).not.toContain(PRINCIPAL)
  })

  it("refuses to seed header SSO without the principal secret", () => {
    const file = writeConfig(temp("openchat-hans-principal-"))
    const result = seed(["--config", file], {
      ...TOKENS,
      HANS_SSO_TRUSTED_PROXY: TRUSTED_PROXY,
    })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("HANS_MCP_PRINCIPAL_SECRET is required")
  })

  it("--check reports a missing secret as drift while header SSO is configured", () => {
    const file = writeConfig(temp("openchat-hans-principal-"))
    const env = { ...TOKENS, HANS_MCP_PRINCIPAL_SECRET: PRINCIPAL, HANS_SSO_TRUSTED_PROXY: TRUSTED_PROXY }
    expect(seed(["--config", file], env).status).toBe(0)
    const check = seed(["--config", file, "--check"], { ...env, HANS_MCP_PRINCIPAL_SECRET: "" })
    expect(check.status).not.toBe(0)
    expect(check.stderr).toContain("HANS_MCP_PRINCIPAL_SECRET is required")
    expect(check.stderr).not.toContain(PRINCIPAL)
  })
})
