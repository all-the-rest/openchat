import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { serviceBlock } from "./remote-deploy-fixtures"

/**
 * The remote deployment layer: the derived OpenCode image (kept for rollback),
 * the Hans-backed SSH driver and its helper scripts, the Caddy fragment and the
 * host-only `.env` bootstrap.
 *
 * The tests read shell scripts as text or run them with local fixtures. No SSH,
 * no Docker daemon, no Caddy binary: the image build itself is proven separately
 * (`docker build -f deploy/Dockerfile.opencode …`), the Caddy file against
 * `caddy:2-alpine` (`caddy validate` prints `Valid configuration`).
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), "utf8")

const DOCKERFILE = read("deploy", "Dockerfile.opencode")
const COMPOSE = read("compose.yaml")
const REMOTE = read("deploy", "remote", "compose.yaml")
const DEPLOY = read("deploy", "remote", "deploy.sh")
const BOOTSTRAP = read("deploy", "remote", "env-bootstrap.sh")
const ESCAPE = join(ROOT, "deploy", "remote", "env-value.sh")
const SEED = join(ROOT, "deploy", "remote", "seed-config.sh")
const DISKS = join(ROOT, "deploy", "remote", "mount-disks.sh")
const ENV_TEMPLATE = read("deploy", "env.example")
const DOC = read("docs", "implementation", "20-remote-deploy.md")

const created: string[] = []
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  created.push(dir)
  return dir
}

function bash(args: string[], input = "", env: Record<string, string> = {}) {
  return spawnSync("bash", args, {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
  })
}

function escapeValue(value: string): string {
  const result = bash([ESCAPE], value)
  expect(result.status, result.stderr).toBe(0)
  return result.stdout
}

/**
 * Docker Compose's env-file interpolation, reduced to what matters here: `$$`
 * is a literal `$`, `${VAR}` and `$VAR` expand (to nothing when unset), and a
 * `$` before a digit is literal. Returns the value the container would see.
 */
function composeRender(escaped: string): string {
  return escaped
    .replace(/\$\$/g, "\u0000")
    .replace(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g, "")
    .replace(/\u0000/g, "$")
}

const DIGEST = "$2b$12$spVi86mZhum2ngLrW8ZH7Om0ROPu20t.XaZYoEML6L42PCyOhQuQq"

/** Multi-arch index digest from `docker buildx imagetools inspect`. */
const OPENCODE_INDEX_DIGEST =
  "sha256:be07cc4afd6d668d91b77accf1bc4338c87b39fbacc0a61666eb003781015f5a"

describe("derived OpenCode image", () => {
  it("pins the official 2.3.2 base by tag and index digest", () => {
    expect(DOCKERFILE).toContain(
      `ARG OPENCODE_BASE=ghcr.io/anomalyco/opencode:2.3.2@${OPENCODE_INDEX_DIGEST}`,
    )
    expect(DOCKERFILE).toMatch(
      /^ARG OPENCODE_BASE=ghcr\.io\/anomalyco\/opencode:2\.3\.2@sha256:[0-9a-f]{64}$/m,
    )
    expect(DOCKERFILE).toContain("FROM ${OPENCODE_BASE}")
    // `latest` is the stale 1.19.6 line (measured); no image may use it.
    expect(DOCKERFILE).not.toMatch(/^ARG OPENCODE_BASE=.*:latest$/m)
    expect(COMPOSE).toContain("ghcr.io/anomalyco/opencode:2.3.2")
    expect(COMPOSE).not.toMatch(/^\s*image:.*opencode:latest/m)
  })

  it("keeps the upstream entrypoint, CMD and user contract", () => {
    expect(DOCKERFILE).not.toMatch(/^ENTRYPOINT\b/m)
    expect(DOCKERFILE).not.toMatch(/^CMD\b/m)
    expect(DOCKERFILE).not.toMatch(/^USER\b/m)
    expect(DOCKERFILE).toContain('CMD ["opencode", "--version"]')
    // Compose passes arguments to the inherited `opencode` entrypoint.
    expect(COMPOSE).toMatch(/command:\n\s+- serve\n\s+- --hostname\n\s+- 0\.0\.0\.0\n\s+- --port/)
  })

  it("adds the runtime the official image lacks, with a verified Docker CLI", () => {
    expect(DOCKERFILE).toMatch(/apk add --no-cache [^\n]*\bgit\b/)
    expect(DOCKERFILE).toMatch(/apk add --no-cache [^\n]*\bnodejs\b/)
    expect(DOCKERFILE).toContain("sha256sum -c")
    expect(DOCKERFILE).toContain("ARG TARGETARCH=amd64")
    expect(DOCKERFILE).toContain("/opt/artifact-tool/node_modules/.bin/tsx")
    // The install line wraps; join continuations before matching.
    expect(DOCKERFILE.replace(/\\\n/g, " ")).toMatch(
      /pnpm install [^\n]*--prod[^\n]*--filter @openchat\/artifact-tool/,
    )
    expect(DOCKERFILE).toContain(
      "COPY --from=tool /repo /opt/artifact-tool",
    )
  })

  it("ships the memory MCP tool beside the other tools on the shared tsx binary", () => {
    expect(DOCKERFILE).toContain("COPY packages/memory-tool/package.json ./packages/memory-tool/package.json")
    expect(DOCKERFILE).toContain("COPY packages/memory-tool ./packages/memory-tool")
    expect(DOCKERFILE.replace(/\\\n/g, " ")).toMatch(
      /pnpm install [^\n]*--prod[^\n]*--filter @openchat\/memory-tool/,
    )
    expect(DOCKERFILE).toContain("test -f /opt/artifact-tool/packages/memory-tool/src/index.ts")
    // The seed config launches every tool through the same pinned tsx path.
    expect(DOCKERFILE).toContain("/opt/artifact-tool/node_modules/.bin/tsx")
  })

  it("copies only paths that exist in the repository", () => {
    const dockerfiles = [
      ...readdirSync(join(ROOT, "deploy"))
        .filter((name) => name.startsWith("Dockerfile"))
        .map((name) => join("deploy", name)),
      join("deploy", "code-host", "tools.Dockerfile"),
    ]

    for (const file of dockerfiles) {
      let text = read(file)
      // Join continuation lines so a wrapped COPY is parsed as one instruction.
      text = text.replace(/\\\r?\n/g, " ")
      for (const line of text.split("\n")) {
        const instruction = /^\s*COPY\s+(.+)$/.exec(line)?.[1]
        if (instruction === undefined) continue
        const tokens = instruction.trim().split(/\s+/)
        if (tokens[0]?.startsWith("--from=")) continue
        const sources = tokens.filter((token) => !token.startsWith("--")).slice(0, -1)
        for (const source of sources) {
          // Globs and remote URLs are not static paths.
          if (/[*?[]/.test(source) || /^https?:/.test(source)) continue
          const path = source.replace(/^\.?\//, "").replace(/\/$/, "")
          expect(existsSync(join(ROOT, path)), `${file}: COPY ${source} must exist`).toBe(true)
        }
      }
    }
  })
})

describe("remote overlay", () => {
  it("joins the host's existing proxy network with only the chat/artifact aliases", () => {
    expect(REMOTE).toContain("external: true")
    expect(REMOTE).toContain("name: webnet")
    for (const alias of ["openchat-bff", "openchat-artifact-host"]) {
      expect(REMOTE).toContain(alias)
    }
    // No Code surface on Hans: code-host is parked, so it is not an edge alias.
    expect(REMOTE).not.toContain("openchat-code-host")
  })

  it("caps memory per service and does not shrink the BFF below 512m", () => {
    expect(REMOTE).toContain("mem_limit: 64m") // disks-ready gate
    expect(REMOTE).toContain("mem_limit: 512m") // BFF
    expect(REMOTE).toContain("mem_limit: 128m") // artifact-host
    expect(REMOTE).toContain("mem_limit: 1024m") // documents
    expect(REMOTE).toContain("mem_limit: 2g") // Hans
    // dind/opencode are parked; their old 1536m cap is gone from this overlay.
    expect(REMOTE).not.toContain("mem_limit: 1536m")
  })

  it("gates every disk consumer on the marker inside the mounted image", () => {
    const gate = serviceBlock(REMOTE, "disks-ready")
    expect(gate).toContain("alpine:3")
    expect(gate.match(/\.openchat-disk/g)).toHaveLength(4)
    expect(gate).toContain("test -f /disks/memory/.openchat-disk")
    expect(gate).toMatch(/disks\/memory:\/disks\/memory:ro/)
    // Hans state is a disk too, so an unmounted image refuses the start instead
    // of letting Hans write an empty directory (its config carries MCP tokens).
    expect(gate).toContain("test -f /disks/hans-data/.openchat-disk")
    expect(gate).toMatch(/disks\/hans-data:\/disks\/hans-data:ro/)
    // No dind/opencode-data marker on the Hans first-deploy path.
    expect(gate).not.toContain("/disks/opencode-data/")
    expect(gate).not.toContain("/disks/dind/")
    for (const name of ["bff", "artifact-host", "documents", "hans"]) {
      expect(serviceBlock(REMOTE, name), `${name} must wait for the disks`).toContain(
        "condition: service_completed_successfully",
      )
    }
    // The gate reads the images read-only; it must not become a writer.
    expect(gate).toMatch(/disks\/artifacts:\/disks\/artifacts:ro/)
  })

  it("keeps Hans on the local-build tag and leaves profiles to the deploy script", () => {
    // The base pin is a build arg in compose.hans.yaml (hans-image.test pins
    // it); this overlay must not pull the service image over the local build.
    expect(REMOTE).toContain("image: openchat-hans:${OPENCHAT_TAG:-local}")
    expect(REMOTE).not.toMatch(/pull_policy|ghcr\.io\/all-the-rest\/hans/)
    expect(REMOTE).not.toMatch(/^\s+profiles:/m)
    expect(DEPLOY).toContain("COMPOSE_PROFILES")
    expect(DEPLOY).toContain("printf 'hans'")
  })
})

describe("deploy script", { timeout: 60_000 }, () => {
  it("prints a complete dry-run and changes nothing", () => {
    const result = bash([join(ROOT, "deploy", "remote", "deploy.sh"), "--dry-run", "--tag", "deadbeef"])
    expect(result.status, result.stderr).toBe(0)
    for (const step of ["rsync", "mount-disks.sh", "env-bootstrap.sh", "seed-hans-mcp.py", "swap.sh", "caddy.sh"]) {
      expect(result.stdout, `dry run must show ${step}`).toContain(step)
    }
    expect(result.stdout).toContain("== Hans MCP config migration and verification (hans stopped)")
    expect(result.stdout).toContain("--check")
    expect(result.stdout).toContain("restarting the current release")
    expect(result.stdout).toContain("--no-build")
    // The token values must be exported into the remote python process; shell
    // variables assigned without `export` never reach `os.environ`.
    for (const key of [
      "ARTIFACT_MCP_TOKEN",
      "MEMORY_MCP_TOKEN",
      "DOCUMENTS_MCP_TOKEN",
      "GMAIL_MCP_TOKEN",
      "CALENDAR_MCP_TOKEN",
      "EMAIL_MCP_TOKEN",
    ]) {
      expect(DEPLOY).toContain(`${key}=\\$(sed -n 's/^${key}=//p'`)
    }
    expect(DEPLOY).toContain('seed_command="export ARTIFACT_MCP_TOKEN=')
    // --check runs first; the migrating write only happens on drift. An
    // invalid value is refused before the config is mutated.
    const seedLine = result.stdout
      .split("\n")
      .find((line) => line.includes("Hans config verification failed"))
    expect(seedLine).toBeDefined()
    const firstSeed = seedLine!.indexOf("seed-hans-mcp.py")
    const firstCheck = seedLine!.indexOf("--check", firstSeed)
    const firstWrite = seedLine!.indexOf("seed-hans-mcp.py", firstSeed + 1)
    expect(firstCheck).toBeGreaterThan(-1)
    expect(firstCheck).toBeLessThan(firstWrite)
    // The seeder cross-checks the trusted proxy against the BFF's address.
    expect(DEPLOY).toContain("HANS_BFF_IP=\\$(sed -n 's/^HANS_BFF_IP=//p'")
    expect(result.stdout).toContain("dry run: nothing was synced")
    expect(result.stdout).not.toContain("OPENCHAT_PASSWORD_HASH=")
    // The fragment is rendered from the stack .env, never always-gated.
    expect(result.stdout).toContain("render-caddy.sh")

    // Header mode installs the gate BEFORE the swap: a header BFF must never
    // run behind an ungated edge, and a Caddy failure aborts the deploy before
    // the BFF changes. The ungated removal runs after it. Both are conditional
    // on the rendered fragment, so the plan carries the grep, not a decision.
    const lines = result.stdout.split("\n")
    const gateInstall = lines.findIndex(
      (line) => line.includes("caddy.sh") && line.includes("openchat-gate:begin"),
    )
    const swap = lines.findIndex((line) => line.includes("swap.sh"))
    const ungatedInstall = lines.findIndex(
      (line) => line.includes("caddy.sh") && line.includes("! grep -q '# openchat-gate:begin'"),
    )
    expect(gateInstall).toBeGreaterThan(-1)
    expect(swap).toBeGreaterThan(-1)
    expect(ungatedInstall).toBeGreaterThan(-1)
    expect(gateInstall).toBeLessThan(swap)
    expect(swap).toBeLessThan(ungatedInstall)
    // The install reads the stack .env so --no-gate can refuse header mode.
    expect(lines[gateInstall]).toContain("--env-file")
  })

  it("refuses a secret as an argument", () => {
    for (const args of [["OPENCHAT_PASSWORD=secret"], ["--password", "secret"]]) {
      const result = bash([join(ROOT, "deploy", "remote", "deploy.sh"), "--dry-run", ...args])
      expect(result.status).toBe(2)
      expect(result.stderr).toMatch(/refused|unknown argument/)
    }
  })

  it("records the four-disk layout including the Hans data size", () => {
    expect(DEPLOY).toContain("HANS_DATA_SIZE=2G")
    expect(DEPLOY).toContain("disks/layout")
    expect(DEPLOY).toContain("--hans-data-size")
    expect(DEPLOY).toContain("hans-data=%s")
    expect(DEPLOY).toContain("--memory-size")
    expect(DEPLOY).toContain("memory=")
    // --with-dind belongs to the parked predecessor, so the driver refuses it.
    expect(DEPLOY).toContain("--with-dind is not part of the Hans deploy")
  })

  it("threads the admin identity and prefixes the throwaway Hans admin password", () => {
    const script = join(ROOT, "deploy", "remote", "deploy.sh")
    const withId = bash([script, "--dry-run", "--tag", "deadbeef", "--admin-external-id", "uid-owner"])
    expect(withId.status, withId.stderr).toBe(0)
    expect(withId.stdout).toMatch(/env-bootstrap\.sh'[^\n]*'--admin-external-id' 'uid-owner'/)
    // Without the flag the argument is omitted entirely (no empty argument).
    const withoutId = bash([script, "--dry-run", "--tag", "deadbeef"])
    expect(withoutId.status, withoutId.stderr).toBe(0)
    expect(withoutId.stdout).not.toContain("--admin-external-id")

    // D: `HANS_ADMIN_PASSWORD=…` must PREFIX both compose calls. A standalone
    // assignment is not exported, so compose would fail on a cleared .env.
    const line = withId.stdout
      .split("\n")
      .find((entry) => entry.includes("Hans config verification failed"))
    expect(line).toBeDefined()
    expect(line?.match(/HANS_ADMIN_PASSWORD=\$\(openssl rand -hex 16\)/g)).toHaveLength(2)
    expect(line).toMatch(/HANS_ADMIN_PASSWORD=\$\(openssl rand -hex 16\) 'env' 'OPENCHAT_TAG=[^\n]* 'stop' 'hans';/)
    expect(line).toMatch(/HANS_ADMIN_PASSWORD=\$\(openssl rand -hex 16\) OPENCHAT_TAG=\$\(cat /)
  })

  it("keeps operator-generated Google secrets out of the sync and build context", () => {
    // The consent output and the downloaded client secret are secrets: never
    // in a release source tree on the host, never in an image.
    const rsync = DEPLOY.slice(
      DEPLOY.indexOf("rsync -az --delete"),
      DEPLOY.indexOf('"$ROOT/" "$HOST:$SRC/"'),
    )
    expect(rsync).not.toBe("")
    const ignore = read(".dockerignore")
    for (const secret of ["google-refresh-token.json", "client_secret_*.json"]) {
      expect(rsync).toContain(secret)
      expect(ignore).toContain(secret)
    }
  })

  it("does not give docker.service a hard dependency on the disk unit", () => {
    // A `Requires=openchat-disks.service` drop-in would stop Docker itself when
    // a mount fails, taking the host's unrelated sites down. The compose gate
    // scopes the failure to this stack instead.
    expect(DEPLOY).not.toContain("docker.service.d")
    expect(DEPLOY).not.toMatch(/^Requires=openchat-disks\.service$/m)
  })
})

describe("dollar signs in .env", { timeout: 60_000 }, () => {
  it("doubles every `$` and stays idempotent", () => {
    expect(escapeValue(DIGEST)).toBe("$$2b$$12$$spVi86mZhum2ngLrW8ZH7Om0ROPu20t.XaZYoEML6L42PCyOhQuQq")
    expect(escapeValue("$$2b$$12$$abc")).toBe("$$2b$$12$$abc")
    expect(escapeValue(escapeValue(DIGEST))).toBe(escapeValue(DIGEST))
  })

  it("pins the measured corruption and proves the escape repairs it", () => {
    // Measured with `docker compose config`: `$2b` and `$12` are literal, the
    // segment after the third `$` is an unset variable and expands away.
    expect(composeRender("$2b$12$abc")).toBe("$2b$12")
    expect(composeRender(DIGEST)).toBe("$2b$12.XaZYoEML6L42PCyOhQuQq")
    expect(composeRender(escapeValue(DIGEST))).toBe(DIGEST)
  })

  it("documents the rule in the template", () => {
    expect(ENV_TEMPLATE).toMatch(/bcrypt digest[^]*?\$\$/)
    expect(ENV_TEMPLATE).toContain("OPENCHAT_PASSWORD_HASH=")
  })
})


describe("runbook", () => {
  it("states the interpolation rule, the validation output and the API boundary", () => {
    expect(DOC).toContain("Dollar signs in `.env`")
    expect(DOC).toContain("$2b$12")
    expect(DOC).toContain("Valid configuration")
    expect(DOC).toContain("no HTTP auth")
    expect(DOC).toMatch(/network isolation/i)
  })

  it("matches the files it describes: BFF cap, memory sums, disks and the gate", () => {
    expect(DOC).toContain("The BFF keeps 512 MiB")
    expect(DOC).not.toContain("The BFF is not shrunk")
    expect(DOC).toContain("**3456 MiB**")
    expect(DOC).toContain("**4992 MiB**")
    expect(DOC).toContain("**6144 MiB**")
    expect(DOC).toContain("10 GiB reserve")
    expect(DOC).toContain("disks-ready")
    expect(DOC).toContain("1000:1000")
  })
})
