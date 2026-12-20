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
const GMAIL_TOKEN = "gmail-token-0123456789abcdef0123456789abcd"
const CALENDAR_TOKEN = "calendar-token-0123456789abcdef01234567"
const TOKENS = {
  ARTIFACT_MCP_TOKEN: ARTIFACT_TOKEN,
  MEMORY_MCP_TOKEN: MEMORY_TOKEN,
  DOCUMENTS_MCP_TOKEN: DOCUMENTS_TOKEN,
  GMAIL_MCP_TOKEN: GMAIL_TOKEN,
  CALENDAR_MCP_TOKEN: CALENDAR_TOKEN,
}

const SERVERS = [
  ["openchat-artifacts", "http://artifact-tool:8801/mcp", "mcp:openchat-artifacts", ARTIFACT_TOKEN],
  ["openchat-memory", "http://memory-tool:8802/mcp", "mcp:openchat-memory", MEMORY_TOKEN],
  ["openchat-documents", "http://documents-tool:8803/mcp", "mcp:openchat-documents", DOCUMENTS_TOKEN],
  ["openchat-gmail", "http://google-service:8806/gmail/mcp", "mcp:openchat-gmail", GMAIL_TOKEN],
  ["openchat-calendar", "http://google-service:8806/calendar/mcp", "mcp:openchat-calendar", CALENDAR_TOKEN],
] as const
const NAMES = SERVERS.map(([name]) => name)
const GRANTS = SERVERS.map(([, , permission]) => permission as string)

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
  sandbox?: { sharedFolders?: string[]; allowNetwork?: boolean }
  roles?: Record<string, string[]>
  mcp: {
    servers: Record<string, unknown>[]
    agents: Record<string, string[]>
  }
}

describe.skipIf(!pythonAvailable)("Hans MCP seed config", { timeout: 60_000 }, () => {
  it("seeds url-only sidecars, strips plan, preserves an existing palette and unknown keys", () => {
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
    for (const token of Object.values(TOKENS)) {
      expect(result.stdout).not.toContain(token)
      expect(result.stderr).not.toContain(token)
    }
    expect(result.stderr).toContain("removed openchat-artifacts from the plan allowlist")

    expect(statSync(file).mode & 0o777).toBe(0o600)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.customTop).toEqual({ keep: true })
    expect(config.provider?.customProviderKey).toBe("keep-me")
    expect(config.users).toEqual([{ username: "admin", role: "admin" }])
    // Per-user workspaces only: no shared folder survives seeding; the sandbox
    // network is turned off because the key was absent (Hans defaults to on).
    expect(config.sandbox?.sharedFolders).toBeUndefined()
    expect(config.sandbox?.allowNetwork).toBe(false)

    for (const server of config.mcp.servers) {
      expect(server).not.toHaveProperty("command")
      expect(server).not.toHaveProperty("args")
      expect(server).not.toHaveProperty("env")
    }
    const artifacts = config.mcp.servers.find((s) => s.name === "openchat-artifacts")
    expect(artifacts).toBeDefined()
    for (const [name, url, permission, token] of SERVERS) {
      expect(config.mcp.servers.find((s) => s.name === name), name).toMatchObject({
        url,
        permission,
        auth: { kind: "bearer", value: token },
      })
    }

    expect(config.mcp.agents.general).toContain("other-tool")
    for (const agent of ["general", "build"] as const) {
      expect(config.mcp.agents[agent]).toEqual(expect.arrayContaining([...NAMES]))
    }
    expect(config.mcp.agents.plan).toEqual(["other-tool"])
    // The pre-existing openchat grants survive untouched; the sidecar
    // permissions live only with admin's built-in wildcard.
    expect(config.roles?.openchat).toEqual(["*", "mcp:python"])
    expect(config.roles?.admin).toBeUndefined()
  })

  it("creates an empty openchat role on a fresh config and is byte-idempotent", () => {
    const dir = temp("openchat-hans-seed-fresh-")
    const file = writeConfig(dir, { users: [{ username: "admin", role: "admin" }] })
    expect(seed(["--config", file]).status).toBe(0)
    const once = readFileSync(file, "utf8")
    const config = JSON.parse(once) as SeededConfig
    expect(config.roles?.openchat).toEqual([])
    // Hans' built-in admin role is never touched (v0.14 refuses a redefinition).
    expect(config.roles?.admin).toBeUndefined()
    expect(Object.keys(config.mcp.agents).sort()).toEqual(["build", "general"])

    const rerun = seed(["--config", file])
    expect(rerun.status, rerun.stderr).toBe(0)
    expect(rerun.stdout).toContain("kept")
    expect(readFileSync(file, "utf8")).toBe(once)
  })

  it("removes sidecar grants an earlier seed wrote to the openchat role", () => {
    const dir = temp("openchat-hans-seed-upgrade-")
    const file = writeConfig(dir, {
      roles: { openchat: ["mcp:openchat-memory", "keep:me"] },
    })
    const result = seed(["--config", file])
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toContain("removed mcp:openchat-memory from role 'openchat'")
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig
    expect(config.roles?.openchat).toEqual(["keep:me"])

    // The upgraded file now passes the strict check.
    const check = seed(["--config", file, "--check"])
    expect(check.status, check.stderr).toBe(0)
  })

  it("registers no python or headless-documents MCP server and no stdio entry", () => {
    const dir = temp("openchat-hans-seed-invariants-")
    const file = writeConfig(dir, { users: [{ username: "admin", role: "admin" }] })
    expect(seed(["--config", file]).status).toBe(0)
    const config = JSON.parse(readFileSync(file, "utf8")) as SeededConfig

    // Exactly the five url-only HTTP entries: no command/args/env anywhere.
    expect(config.mcp.servers.map((server) => server.name).sort()).toEqual([...NAMES].sort())
    for (const server of config.mcp.servers) {
      expect(server).not.toHaveProperty("command")
      expect(server).not.toHaveProperty("args")
      expect(server).not.toHaveProperty("env")
      expect(String(server.url)).toMatch(/^http:\/\//)
    }
    // Python never becomes an MCP server; the only documents entry is the
    // hardened URL sidecar, never the headless documents service (8099).
    const registrations = config.mcp.servers.map(
      (server) => `${String(server.name)} ${String(server.url)}`,
    )
    expect(registrations.filter((entry) => /python/i.test(entry))).toEqual([])
    expect(registrations.filter((entry) => /documents:\d+/.test(entry))).toEqual([])
    expect(config.mcp.servers.find((server) => server.name === "openchat-documents")?.url).toBe(
      "http://documents-tool:8803/mcp",
    )
    expect(config.roles?.openchat).toEqual([])
    expect(config.roles?.admin).toBeUndefined()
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
    for (const token of Object.values(TOKENS)) {
      expect(result.stdout).not.toContain(token)
      expect(result.stderr).not.toContain(token)
    }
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
    const driftCheck = (env: Record<string, string> = {}) =>
      seed(["--config", file, "--check"], { ...TOKENS, ...env })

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

    // Each sidecar token drifts independently of the others.
    for (const [name, envKey] of [
      ["openchat-documents", "DOCUMENTS_MCP_TOKEN"],
      ["openchat-gmail", "GMAIL_MCP_TOKEN"],
      ["openchat-calendar", "CALENDAR_MCP_TOKEN"],
    ] as const) {
      const drifted = JSON.parse(good) as SeededConfig
      const server = drifted.mcp.servers.find((s) => s.name === name)!
      ;(server.auth as { value: string }).value = PLANTED
      writeFileSync(file, `${JSON.stringify(drifted, null, 2)}\n`)
      const result = driftCheck()
      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain(`auth token does not match ${envKey}`)
      expect(result.stderr).not.toContain(PLANTED)
      for (const token of Object.values(TOKENS)) expect(result.stderr).not.toContain(token)
      restore()
    }

    // Sidecar grant re-added to the regular role.
    const roleDrift = JSON.parse(good) as SeededConfig
    roleDrift.roles!.openchat = ["mcp:openchat-memory"]
    writeFileSync(file, `${JSON.stringify(roleDrift, null, 2)}\n`)
    const roleResult = driftCheck()
    expect(roleResult.status).not.toBe(0)
    expect(roleResult.stderr).toContain("grants sidecar permission(s) mcp:openchat-memory")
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

    // An operator-added stdio server (e.g. python) is drift even though the
    // seeder deliberately preserves unknown entries: Hans runs MCP servers
    // outside the per-user sandbox, so stdio means unsandboxed code execution.
    const stdioDrift = JSON.parse(good) as SeededConfig
    stdioDrift.mcp.servers.push({ name: "python", command: "python3", args: ["-m", "mcp"] })
    // No `name`: the scan must still see a bare stdio entry.
    stdioDrift.mcp.servers.push({ command: "python3" })
    writeFileSync(file, `${JSON.stringify(stdioDrift, null, 2)}\n`)
    const stdioResult = driftCheck()
    expect(stdioResult.status).not.toBe(0)
    expect(stdioResult.stderr).toContain("mcp server python carries stdio command/args")
    expect(stdioResult.stderr).toContain("mcp server <unnamed> carries stdio command")
    restore()

    // Sidecar grant for documents re-added to the regular role.
    const documentsRoleDrift = JSON.parse(good) as SeededConfig
    documentsRoleDrift.roles!.openchat = ["mcp:openchat-documents"]
    writeFileSync(file, `${JSON.stringify(documentsRoleDrift, null, 2)}\n`)
    const documentsRoleResult = driftCheck()
    expect(documentsRoleResult.status).not.toBe(0)
    expect(documentsRoleResult.stderr).toContain("grants sidecar permission(s) mcp:openchat-documents")
    restore()

    // Environment token missing entirely (one case per bearer).
    for (const key of ["ARTIFACT_MCP_TOKEN", "DOCUMENTS_MCP_TOKEN", "GMAIL_MCP_TOKEN", "CALENDAR_MCP_TOKEN"]) {
      const envResult = driftCheck({ [key]: "" })
      expect(envResult.status, key).not.toBe(0)
      expect(envResult.stderr).toContain(`${key} is not set`)
    }
  })
})
