import { spawnSync } from "node:child_process"
import {
  chmodSync,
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
 * The Hans MCP seed (issues #65/#66): pins the `hans.json` shape the sidecars
 * are registered with — url-only servers with bearer auth, role permissions,
 * agent allowlists with `plan` stripped — and the fail-loud refusals
 * (duplicate server names). Per-user workspaces only: the seeder has no
 * `--shared-folder` option and strips any shared folder it finds in the config;
 * `--check` flags one as drift. Spawns the real `deploy/hans/seed-hans-mcp.py`;
 * skipped only when no `python3` interpreter exists at all (CI provides one).
 */
const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const SEED = join(ROOT, "deploy", "hans", "seed-hans-mcp.py")
const ARTIFACT_TOKEN = "artifact-token-0123456789abcdef0123456789ab"
const MEMORY_TOKEN = "memory-token-fedcba9876543210fedcba98765432"
const DOCUMENTS_TOKEN = "documents-token-89abcdef0123456789abcdef01"
const TOKENS = {
  ARTIFACT_MCP_TOKEN: ARTIFACT_TOKEN,
  MEMORY_MCP_TOKEN: MEMORY_TOKEN,
  DOCUMENTS_MCP_TOKEN: DOCUMENTS_TOKEN,
}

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
      // An operator left a shared folder behind; the seeder must strip it.
      sandbox: { sharedFolders: ["/workspace"] },
    })

    const result = seed(["--config", file])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toContain("removed sandbox.sharedFolders /workspace")
    expect(result.stdout).not.toContain(ARTIFACT_TOKEN)
    expect(result.stdout).not.toContain(MEMORY_TOKEN)
    expect(result.stdout).not.toContain(DOCUMENTS_TOKEN)
    expect(result.stderr).not.toContain(ARTIFACT_TOKEN)
    expect(result.stderr).not.toContain(MEMORY_TOKEN)
    expect(result.stderr).not.toContain(DOCUMENTS_TOKEN)
    expect(result.stderr).toContain("removed openchat-artifacts from the plan allowlist")
    expect(result.stderr).toContain("grants not managed here: *, mcp:python")

    expect(statSync(file).mode & 0o777).toBe(0o600)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.customTop).toEqual({ keep: true })
    expect(config.provider?.customProviderKey).toBe("keep-me")
    expect(config.users).toEqual([{ username: "admin", role: "admin" }])
    // Per-user workspaces only: no shared folder survives seeding.
    expect(config.sandbox?.sharedFolders).toBeUndefined()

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
    const documents = config.mcp.servers.find((s) => s.name === "openchat-documents")
    expect(documents).toMatchObject({
      url: "http://documents-tool:8803/mcp",
      permission: "mcp:openchat-documents",
      auth: { kind: "bearer", value: DOCUMENTS_TOKEN },
    })

    expect(config.mcp.agents.general).toContain("other-tool")
    for (const agent of ["general", "build"] as const) {
      expect(config.mcp.agents[agent]).toEqual(
        expect.arrayContaining([
          "openchat-artifacts",
          "openchat-memory",
          "openchat-documents",
        ]),
      )
    }
    expect(config.mcp.agents.plan).toEqual(["other-tool"])
    // Additive grants, warned about above; the three intended ones are present.
    expect(config.roles?.openchat).toEqual(
      expect.arrayContaining([
        "*",
        "mcp:python",
        "mcp:openchat-artifacts",
        "mcp:openchat-memory",
        "mcp:openchat-documents",
      ]),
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
    expect(config.roles?.openchat).toEqual([
      "mcp:openchat-artifacts",
      "mcp:openchat-memory",
      "mcp:openchat-documents",
    ])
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

  it("has no --shared-folder option and strips any shared folder from config", () => {
    const dir = temp("openchat-hans-seed-folder-")
    const file = writeConfig(dir, { provider: { type: "none" } })
    const before = readFileSync(file, "utf8")

    // The option is gone: it cannot silently reintroduce a shared folder.
    const rejected = seed(["--config", file, "--shared-folder", "/workspace"])
    expect(rejected.status).not.toBe(0)
    expect(rejected.stderr).toMatch(/unrecognized arguments|no such option/)
    expect(readFileSync(file, "utf8")).toBe(before)

    // Whatever an operator put in sharedFolders (relative path, config dir,
    // config file) is removed, never validated into an accepted shared folder.
    writeConfig(dir, { provider: { type: "none" }, sandbox: { sharedFolders: ["relative/path", dir, file] } })
    const result = seed(["--config", file])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toContain("removed sandbox.sharedFolders")
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.sandbox?.sharedFolders).toBeUndefined()
  })

  it("--check verifies a seeded config read-only and token-free", () => {
    const dir = temp("openchat-hans-seed-check-")
    const file = writeConfig(dir, { users: [{ username: "admin", role: "admin" }] })
    expect(seed(["--config", file]).status).toBe(0)
    const seeded = readFileSync(file, "utf8")

    const result = seed(["--config", file, "--check"])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("ok")
    expect(result.stdout).not.toContain(ARTIFACT_TOKEN)
    expect(result.stdout).not.toContain(MEMORY_TOKEN)
    expect(result.stdout).not.toContain(DOCUMENTS_TOKEN)
    expect(result.stderr).not.toContain(ARTIFACT_TOKEN)
    expect(result.stderr).not.toContain(MEMORY_TOKEN)
    expect(result.stderr).not.toContain(DOCUMENTS_TOKEN)
    // Read-only: the file is byte-identical after verification.
    expect(readFileSync(file, "utf8")).toBe(seeded)
  })

  it("--check exits non-zero with token-free messages on every drift class", () => {
    const dir = temp("openchat-hans-seed-drift-")
    const file = writeConfig(dir, { users: [{ username: "admin", role: "admin" }] })
    expect(seed(["--config", file]).status).toBe(0)
    const good = readFileSync(file, "utf8")
    const PLANTED = "planted-wrong-token-value"
    const restore = () => writeFileSync(file, good)
    const driftCheck = (env: Record<string, string> = TOKENS) =>
      seed(["--config", file, "--check"], env)

    // Bearer token in hans.json no longer matches the environment.
    const tokenDrift = JSON.parse(good) as SeededConfig
    const artifacts = tokenDrift.mcp.servers.find((s) => s.name === "openchat-artifacts")!
    ;(artifacts.auth as { value: string }).value = PLANTED
    writeFileSync(file, `${JSON.stringify(tokenDrift, null, 2)}\n`)
    const tokenResult = driftCheck()
    expect(tokenResult.status).not.toBe(0)
    expect(tokenResult.stderr).toContain("auth token does not match ARTIFACT_MCP_TOKEN")
    expect(tokenResult.stderr).not.toContain(PLANTED)
    expect(tokenResult.stderr).not.toContain(ARTIFACT_TOKEN)
    expect(tokenResult.stderr).not.toContain(MEMORY_TOKEN)
    expect(tokenResult.stderr).not.toContain(DOCUMENTS_TOKEN)
    restore()

    // The documents sidecar token drifts independently of the other two.
    const documentsTokenDrift = JSON.parse(good) as SeededConfig
    const documentsServer = documentsTokenDrift.mcp.servers.find(
      (s) => s.name === "openchat-documents",
    )!
    ;(documentsServer.auth as { value: string }).value = PLANTED
    writeFileSync(file, `${JSON.stringify(documentsTokenDrift, null, 2)}\n`)
    const documentsTokenResult = driftCheck()
    expect(documentsTokenResult.status).not.toBe(0)
    expect(documentsTokenResult.stderr).toContain("auth token does not match DOCUMENTS_MCP_TOKEN")
    expect(documentsTokenResult.stderr).not.toContain(PLANTED)
    expect(documentsTokenResult.stderr).not.toContain(DOCUMENTS_TOKEN)
    restore()

    // Role grant removed.
    const roleDrift = JSON.parse(good) as SeededConfig
    roleDrift.roles!.openchat = roleDrift.roles!.openchat!.filter(
      (grant) => grant !== "mcp:openchat-memory",
    )
    writeFileSync(file, `${JSON.stringify(roleDrift, null, 2)}\n`)
    const roleResult = driftCheck()
    expect(roleResult.status).not.toBe(0)
    expect(roleResult.stderr).toContain("missing grant mcp:openchat-memory")
    restore()

    // The documents sidecar re-added to the plan allowlist.
    const planDrift = JSON.parse(good) as SeededConfig
    planDrift.mcp.agents.plan = ["openchat-documents"]
    writeFileSync(file, `${JSON.stringify(planDrift, null, 2)}\n`)
    const planResult = driftCheck()
    expect(planResult.status).not.toBe(0)
    expect(planResult.stderr).toContain("plan allowlist must not contain openchat-documents")
    restore()

    // Shared folder ADDED to the sandbox block: per-user workspaces only, so
    // even a single entry is drift (the seeder would have stripped it).
    const folderDrift = JSON.parse(good) as SeededConfig
    folderDrift.sandbox = { sharedFolders: ["/workspace"] }
    writeFileSync(file, `${JSON.stringify(folderDrift, null, 2)}\n`)
    const folderResult = driftCheck()
    expect(folderResult.status).not.toBe(0)
    expect(folderResult.stderr).toContain("sandbox.sharedFolders is set; per-user workspaces only")
    restore()

    // Seeded description edited away.
    const descDrift = JSON.parse(good) as SeededConfig
    const descServer = descDrift.mcp.servers.find((s) => s.name === "openchat-memory")!
    descServer.description = "something else entirely"
    writeFileSync(file, `${JSON.stringify(descDrift, null, 2)}\n`)
    const descResult = driftCheck()
    expect(descResult.status).not.toBe(0)
    expect(descResult.stderr).toContain(
      "mcp server openchat-memory description does not match the seeded value",
    )
    restore()

    // Extra key smuggled into the auth object (seed writes exactly kind+value).
    const authDrift = JSON.parse(good) as SeededConfig
    const authServer = authDrift.mcp.servers.find((s) => s.name === "openchat-artifacts")!
    ;(authServer.auth as Record<string, unknown>).type = "bearer"
    writeFileSync(file, `${JSON.stringify(authDrift, null, 2)}\n`)
    const authResult = driftCheck()
    expect(authResult.status).not.toBe(0)
    expect(authResult.stderr).toContain(
      "mcp server openchat-artifacts auth carries unexpected key(s): type",
    )
    restore()

    // Role grant for documents removed.
    const documentsRoleDrift = JSON.parse(good) as SeededConfig
    documentsRoleDrift.roles!.openchat = documentsRoleDrift.roles!.openchat!.filter(
      (grant) => grant !== "mcp:openchat-documents",
    )
    writeFileSync(file, `${JSON.stringify(documentsRoleDrift, null, 2)}\n`)
    const documentsRoleResult = driftCheck()
    expect(documentsRoleResult.status).not.toBe(0)
    expect(documentsRoleResult.stderr).toContain("missing grant mcp:openchat-documents")
    restore()

    // Environment token missing entirely.
    const envResult = driftCheck({ ARTIFACT_MCP_TOKEN: "" })
    expect(envResult.status).not.toBe(0)
    expect(envResult.stderr).toContain("ARTIFACT_MCP_TOKEN is not set")
    const documentsEnvResult = driftCheck({ DOCUMENTS_MCP_TOKEN: "" })
    expect(documentsEnvResult.status).not.toBe(0)
    expect(documentsEnvResult.stderr).toContain("DOCUMENTS_MCP_TOKEN is not set")
  })
})
