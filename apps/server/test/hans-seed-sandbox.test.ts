import { spawnSync } from "node:child_process"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * The Hans sandbox block the seed script owns (issue #97): the sandbox
 * network is written off when the key is absent (Hans' code default is on),
 * an explicit owner value is preserved with a warning, and `--check` reports
 * anything but false as drift.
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

interface SandboxConfig {
  sandbox?: { allowNetwork?: boolean; sharedFolders?: string[] }
}

const created: string[] = []
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function seed(args: string[], env: Record<string, string> = {}) {
  // HANS_ALLOW_NETWORK is the explicit override the check honours: never let
  // the caller's shell leak it into the "without" cases.
  const base = { ...process.env }
  delete base.HANS_ALLOW_NETWORK
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...base, ...TOKENS, ...env },
  })
}

function writeConfig(config: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-hans-sandbox-"))
  created.push(dir)
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  // The check-sensitive mode is covered elsewhere; keep these cases about
  // the sandbox block only.
  chmodSync(file, 0o600)
  return file
}

function read(file: string): SandboxConfig {
  return JSON.parse(readFileSync(file, "utf8")) as SandboxConfig
}

describe.skipIf(!pythonAvailable)("Hans sandbox seed", { timeout: 60_000 }, () => {
  it("turns the network off when absent and accepts the seeded false", () => {
    const file = writeConfig({ provider: { type: "none" } })
    expect(seed(["--config", file]).status).toBe(0)
    expect(read(file).sandbox).toEqual({ allowNetwork: false })
    expect(seed(["--config", file, "--check"]).status).toBe(0)
  })

  it("keeps an explicit true but fails the check without HANS_ALLOW_NETWORK=1", () => {
    const file = writeConfig({ sandbox: { allowNetwork: true } })
    // The seeder preserves the owner value and says what the check needs.
    const reseed = seed(["--config", file])
    expect(reseed.status, reseed.stderr).toBe(0)
    expect(reseed.stderr).toContain("sandbox.allowNetwork is not false")
    expect(reseed.stderr).toContain("HANS_ALLOW_NETWORK=1")
    expect(read(file).sandbox?.allowNetwork).toBe(true)

    // Without the declaration the check refuses it ...
    const refused = seed(["--config", file, "--check"])
    expect(refused.status).not.toBe(0)
    expect(refused.stderr).toContain("sandbox.allowNetwork is true")
    expect(refused.stderr).toContain("HANS_ALLOW_NETWORK=1")

    // ... with it, the check warns and passes.
    const declared = seed(["--config", file, "--check"], { HANS_ALLOW_NETWORK: "1" })
    expect(declared.status, declared.stderr).toBe(0)
    expect(declared.stderr).toContain("HANS_ALLOW_NETWORK=1")
  })

  it("refuses an unset or non-boolean value", () => {
    // Unset is as open as true: Hans defaults allowNetwork to true.
    const unsetFile = writeConfig({ sandbox: {} })
    const unset = seed(["--config", unsetFile, "--check"])
    expect(unset.status).not.toBe(0)
    expect(unset.stderr).toContain("sandbox.allowNetwork is unset")

    // A string is not a boolean, not even with the override declared.
    const stringFile = writeConfig({ sandbox: { allowNetwork: "yes" } })
    const stringValue = seed(["--config", stringFile, "--check"], { HANS_ALLOW_NETWORK: "1" })
    expect(stringValue.status).not.toBe(0)
    expect(stringValue.stderr).toContain("expected a boolean")
  })
})
