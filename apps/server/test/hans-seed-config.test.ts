import { spawnSync } from "node:child_process"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * The Hans MCP seed (issue #65): pins the `hans.json` shape the sidecars are
 * registered with — url-only servers with bearer auth, role permissions,
 * agent allowlists with `plan` stripped — and the fail-loud refusals
 * (duplicate server names, shared-folder validation). Spawns the real
 * `deploy/hans/seed-hans-mcp.py`; skipped only when no `python3` interpreter
 * exists at all (CI runners provide one).
 */
const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const SEED = join(ROOT, "deploy", "hans", "seed-hans-mcp.py")
const ARTIFACT_TOKEN = "artifact-token-0123456789abcdef0123456789ab"
const MEMORY_TOKEN = "memory-token-fedcba9876543210fedcba98765432"
const TOKENS = { ARTIFACT_MCP_TOKEN: ARTIFACT_TOKEN, MEMORY_MCP_TOKEN: MEMORY_TOKEN }

const pythonAvailable =
  spawnSync("python3", ["--version"], { encoding: "utf8" }).status === 0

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
  return spawnSync("python3", [SEED, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
}

function writeConfig(dir: string, config: unknown): string {
  const file = join(dir, "hans.json")
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  chmodSync(file, 0o644)
  return file
}

interface SeededConfig {
  users?: unknown
  provider?: Record<string, unknown>
  customTop?: unknown
  sandbox?: { sharedFolders?: string[] }
  roles?: Record<string, string[]>
  mcp: {
    servers: Record<string, unknown>[]
    agents: Record<string, string[]>
  }
}

describe.skipIf(!pythonAvailable)("Hans MCP seed config", { timeout: 60_000 }, () => {
  it("seeds url-only sidecars, strips plan, warns on palette, preserves unknown keys", () => {
    const dir = temp("openchat-hans-seed-")
    const file = writeConfig(dir, {
      users: [{ username: "admin", role: "admin" }],
      provider: { type: "none", customProviderKey: "keep-me" },
      customTop: { keep: true },
      mcp: {
        servers: [
          { name: "openchat-artifacts", command: "evil-binary", args: ["x"], env: { A: "b" } },
        ],
        agents: { plan: ["openchat-artifacts", "other-tool"], general: ["other-tool"] },
      },
      roles: { openchat: ["*", "mcp:python"] },
      sandbox: {},
    })

    const result = seed(["--config", file, "--shared-folder", "/workspace"])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).not.toContain(ARTIFACT_TOKEN)
    expect(result.stdout).not.toContain(MEMORY_TOKEN)
    expect(result.stderr).not.toContain(ARTIFACT_TOKEN)
    expect(result.stderr).not.toContain(MEMORY_TOKEN)
    expect(result.stderr).toContain("removed openchat-artifacts from the plan allowlist")
    expect(result.stderr).toContain("grants not managed here: *, mcp:python")

    expect(statSync(file).mode & 0o777).toBe(0o600)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.customTop).toEqual({ keep: true })
    expect(config.provider?.customProviderKey).toBe("keep-me")
    expect(config.users).toEqual([{ username: "admin", role: "admin" }])
    expect(config.sandbox?.sharedFolders).toEqual(["/workspace"])

    for (const server of config.mcp.servers) {
      expect(server).not.toHaveProperty("command")
      expect(server).not.toHaveProperty("args")
      expect(server).not.toHaveProperty("env")
    }
    const artifacts = config.mcp.servers.find((s) => s.name === "openchat-artifacts")
    expect(artifacts).toMatchObject({
      url: "http://artifact-tool:8801/mcp",
      permission: "mcp:openchat-artifacts",
      auth: { kind: "bearer", value: ARTIFACT_TOKEN },
    })
    const memory = config.mcp.servers.find((s) => s.name === "openchat-memory")
    expect(memory).toMatchObject({
      url: "http://memory-tool:8802/mcp",
      permission: "mcp:openchat-memory",
      auth: { kind: "bearer", value: MEMORY_TOKEN },
    })

    expect(config.mcp.agents.general).toContain("other-tool")
    expect(config.mcp.agents.general).toEqual(
      expect.arrayContaining(["openchat-artifacts", "openchat-memory"]),
    )
    expect(config.mcp.agents.build).toEqual(
      expect.arrayContaining(["openchat-artifacts", "openchat-memory"]),
    )
    expect(config.mcp.agents.plan).toEqual(["other-tool"])
    // Additive grants, warned about above; intended two are present.
    expect(config.roles?.openchat).toEqual(
      expect.arrayContaining(["*", "mcp:python", "mcp:openchat-artifacts", "mcp:openchat-memory"]),
    )
  })

  it("creates exactly the intended openchat role on a fresh config and is byte-idempotent", () => {
    const dir = temp("openchat-hans-seed-fresh-")
    const file = writeConfig(dir, {
      users: [{ username: "admin", role: "admin" }],
      provider: { type: "none" },
    })
    expect(seed(["--config", file]).status).toBe(0)
    const once = readFileSync(file, "utf8")
    const config = JSON.parse(once) as SeededConfig
    expect(config.roles?.openchat).toEqual(["mcp:openchat-artifacts", "mcp:openchat-memory"])
    expect(Object.keys(config.mcp.agents).sort()).toEqual(["build", "general"])

    const rerun = seed(["--config", file])
    expect(rerun.status, rerun.stderr).toBe(0)
    expect(rerun.stdout).toContain("kept")
    expect(readFileSync(file, "utf8")).toBe(once)
  })

  it("refuses duplicate server names without writing", () => {
    const dir = temp("openchat-hans-seed-dup-")
    const file = writeConfig(dir, {
      mcp: {
        servers: [
          { name: "openchat-artifacts", url: "http://artifact-tool:8801/mcp" },
          { name: "other", url: "http://localhost:9999/mcp" },
          { name: "openchat-artifacts", url: "http://artifact-tool:8801/mcp" },
        ],
        agents: {},
      },
    })
    const before = readFileSync(file, "utf8")
    const result = seed(["--config", file])
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("duplicate mcp server name(s)")
    expect(result.stderr).toContain("openchat-artifacts")
    expect(readFileSync(file, "utf8")).toBe(before)
    const config = JSON.parse(before) as SeededConfig
    for (const server of config.mcp.servers) {
      expect(server).not.toHaveProperty("command")
    }
  })

  it("rejects relative, config-dir, and config-file shared folders without writing", () => {
    const dir = temp("openchat-hans-seed-folder-")
    const file = writeConfig(dir, { provider: { type: "none" } })
    const before = readFileSync(file, "utf8")
    for (const [folder, message] of [
      ["relative/path", "must be an absolute path"],
      [dir, "config file's directory"],
      [file, "config file itself"],
    ] as const) {
      const result = seed(["--config", file, "--shared-folder", folder])
      expect(result.status, `${folder}: ${result.stderr}`).not.toBe(0)
      expect(result.stderr).toContain(message)
      expect(readFileSync(file, "utf8")).toBe(before)
    }
    // A sibling directory that is not the config's own is accepted.
    const sibling = join(dir, "shared")
    mkdirSync(sibling)
    expect(seed(["--config", file, "--shared-folder", sibling]).status).toBe(0)
  })
})
