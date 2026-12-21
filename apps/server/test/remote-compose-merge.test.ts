import { execFileSync } from "node:child_process"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The three-file Hans render the deploy actually ships: `compose.yaml` (base),
 * `compose.hans.yaml` (Hans backend + sidecars) and `deploy/remote/compose.yaml`
 * (production disks/networks), under `--profile hans`. `docker compose config`
 * emits every service including profiled-off ones, so the active Hans set and
 * the parked predecessor set are asserted separately.
 *
 * `docker compose config` needs the CLI only, not a daemon. `--no-interpolate`
 * leaves `${…}` as text (no env file, no secret), which is what the image and
 * credential assertions want.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")

interface Mount {
  type: string
  source?: string
  target: string
  read_only?: boolean
}

interface Service {
  image?: string
  build?: { args?: Record<string, string> }
  mem_limit?: string
  volumes?: Mount[]
  networks?: Record<string, unknown>
  ports?: unknown[]
  profiles?: string[]
  /**
   * `docker compose config` emits a map for an environment defined in one file
   * and a `KEY=value` list once files merge the same service, so both shapes
   * are read through `environmentOf`.
   */
  environment?: Record<string, string> | string[]
}

function environmentOf(name: string): Record<string, string> {
  const raw = SERVICES[name]?.environment
  if (raw === undefined) return {}
  if (!Array.isArray(raw)) return raw
  const out: Record<string, string> = {}
  for (const entry of raw) {
    const at = entry.indexOf("=")
    if (at === -1) {
      out[entry] = ""
      continue
    }
    out[entry.slice(0, at)] = entry.slice(at + 1)
  }
  return out
}

const MERGED = JSON.parse(
  execFileSync(
    "docker",
    [
      "compose",
      "--profile",
      "hans",
      "--file",
      "compose.yaml",
      "--file",
      "compose.hans.yaml",
      "--file",
      "deploy/remote/compose.yaml",
      "config",
      "--format",
      "json",
      "--no-interpolate",
    ],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  ),
) as { services: Record<string, Service> }

const SERVICES = MERGED.services

/** Services that start under `--profile hans` (the first-deploy set). */
const ACTIVE = [
  "artifact-host",
  "artifact-tool",
  "bff",
  "disks-ready",
  "documents",
  "documents-tool",
  "hans",
  "memory-tool",
  "stt",
]
/** Predecessor services parked in `compose.yaml` for the Code surface/rollback (#67 keeps). */
const PARKED = ["code-host", "dind", "opencode", "toolbox"]
/** Optional Google service: rendered but started only with `--profile google` (#106). */
const GOOGLE_OPTIONAL = ["google-service"]
/** Optional email sidecar: rendered but started only with `--profile email` (#161). */
const EMAIL_OPTIONAL = ["email-mcp"]

/** Targets whose active storage must come from a loopback ext4 image. */
const DISK_TARGETS = ["/artifacts", "/workspace", "/workspace/.memory", "/data"]

/** Images that may stay external: the stock gate, dind and the predecessor
 * OpenCode image. Everything else, including the derived Hans image, is built
 * here. */
const UPSTREAM = new Set(["dind", "disks-ready", "opencode"])

describe("merged three-file Hans render", () => {
  it("renders the expected active set and parks the predecessor services", () => {
    expect(Object.keys(SERVICES).sort()).toEqual([...ACTIVE, ...PARKED, ...GOOGLE_OPTIONAL, ...EMAIL_OPTIONAL].sort())
    // No parked service carries the `hans` profile, so `up` never starts them.
    for (const name of PARKED) {
      expect(SERVICES[name]?.profiles, `${name} must stay parked`).not.toContain("hans")
    }
    // The Google service needs real credentials, so `hans` alone never starts it.
    expect(SERVICES["google-service"]?.profiles).toEqual(["google"])
    // Same for the email sidecar: it needs a mailbox store and a bearer.
    expect(SERVICES["email-mcp"]?.profiles).toEqual(["email"])
    // The sidecars and stt are profile-gated; hans mode cannot start without
    // the profile (the BFF's depends_on would fail closed).
    for (const name of ["artifact-tool", "memory-tool", "documents-tool", "stt", "hans"]) {
      expect(SERVICES[name]?.profiles).toContain("hans")
    }
  })

  it("publishes only the BFF and artifact origins on loopback, never Hans/sidecars", () => {
    const published = Object.entries(SERVICES)
      .filter(([, service]) => (service.ports?.length ?? 0) > 0)
      .map(([name]) => name)
      .sort()
    expect(published).toEqual(["artifact-host", "bff"])
    for (const [name, service] of Object.entries(SERVICES)) {
      for (const port of service.ports ?? []) {
        expect(`${name} ${String(port)}`).toMatch(/^[^ ]+ 127\.0\.0\.1:/)
      }
    }
    for (const name of ["hans", "artifact-tool", "memory-tool", "documents-tool", "stt", "google-service", "email-mcp"]) {
      expect(SERVICES[name]?.ports, `${name} must not publish a port`).toBeUndefined()
    }
  })

  it("unions the internal networks onto the BFF and keeps Hans off sttnet", () => {
    const nets = (name: string) => Object.keys(SERVICES[name]?.networks ?? {}).sort()
    expect(nets("bff")).toEqual(["artifacts", "backend", "edge", "googlenet", "hansedge", "sidecars", "sttnet"])
    expect(nets("hans")).toEqual(["backend", "googlenet", "hansedge", "sidecars"])
    expect(nets("documents")).toEqual(["backend"])
    for (const name of ["artifact-tool", "memory-tool", "documents-tool"]) {
      expect(nets(name)).toEqual(["sidecars"])
    }
    expect(nets("stt")).toEqual(["sttnet"])
    // Each egress-capable network has exactly its one owner: Google HTTPS for
    // the Google service, IMAP/SMTP for the email sidecar.
    expect(nets("google-service")).toEqual(["google-egress", "googlenet"])
    expect(nets("email-mcp")).toEqual(["email-egress", "sidecars"])
  })

  it("limits every service, including one added to the base file later", () => {
    const unlimited = Object.entries(SERVICES)
      .filter(([, service]) => service.mem_limit === undefined)
      .map(([name]) => name)
    expect(unlimited).toEqual([])
  })

  it("mounts the size-capped disks as binds in the active set, never as named volumes", () => {
    const wrong: string[] = []
    const seen = new Set<string>()
    for (const name of ACTIVE) {
      for (const mount of SERVICES[name]?.volumes ?? []) {
        if (!DISK_TARGETS.includes(mount.target)) continue
        seen.add(mount.target)
        if (mount.type !== "bind" || !mount.source?.startsWith("/opt/stacks/openchat/disks/")) {
          wrong.push(`${name}:${mount.target} is ${mount.type} ${mount.source ?? ""}`)
        }
      }
    }
    expect(wrong).toEqual([])
    expect([...seen].sort()).toEqual([...DISK_TARGETS].sort())
    // The marker gate reads all four disks read-only, including hans-data.
    const gateTargets = (SERVICES["disks-ready"]?.volumes ?? []).map((m) => m.target).sort()
    expect(gateTargets).toEqual([
      "/disks/artifacts",
      "/disks/hans-data",
      "/disks/memory",
      "/disks/workspace",
    ])
  })

  it("mounts the memory store from its own disk into the BFF alone, read-write", () => {
    const mounters = Object.entries(SERVICES)
      .filter(([, service]) => service.volumes?.some((m) => m.target === "/workspace/.memory"))
      .map(([name]) => name)
    expect(mounters).toEqual(["bff"])
    const mount = SERVICES.bff?.volumes?.find((m) => m.target === "/workspace/.memory")
    expect(mount?.type).toBe("bind")
    expect(mount?.source).toBe("/opt/stacks/openchat/disks/memory")
    expect(mount?.read_only).not.toBe(true)
  })

  it("hands chat files to the BFF and Hans at the SAME path on the workspace disk", () => {
    const chatMounters: string[] = []
    for (const name of ACTIVE) {
      const mount = SERVICES[name]?.volumes?.find((m) => m.target === "/workspace/chats")
      if (mount === undefined) continue
      chatMounters.push(name)
      expect(mount.type).toBe("bind")
      expect(mount.source).toBe("/opt/stacks/openchat/disks/workspace/chats")
      expect(mount.read_only, `${name} writes chat files`).not.toBe(true)
    }
    expect(chatMounters.sort()).toEqual(["bff", "hans"])
    // Hans state itself is on the capped hans-data disk, not a named volume.
    const hansData = SERVICES.hans?.volumes?.find((m) => m.target === "/data")
    expect(hansData?.type).toBe("bind")
    expect(hansData?.source).toBe("/opt/stacks/openchat/disks/hans-data")
  })

  it("keeps the documents service internal, capped and token-authenticated", () => {
    const documents = SERVICES.documents
    expect(documents).toBeDefined()
    expect(documents?.mem_limit).toBe("1024m")
    expect(documents?.ports).toBeUndefined()
    expect(Object.keys(documents?.networks ?? {})).toEqual(["backend"])
    expect(environmentOf("documents").DOCUMENTS_TOKEN).toMatch(/^\$\{DOCUMENTS_TOKEN:\?/)
  })

  it("forwards the memory and fallback knobs the template documents to the BFF", () => {
    const env = environmentOf("bff")
    expect(env.MEMORY_MAX_FACTS_BYTES).toBe("${MEMORY_MAX_FACTS_BYTES:-8388608}")
    expect(env.CHAT_CONTEXT_SOFT_CAP).toBe("${CHAT_CONTEXT_SOFT_CAP:-200000}")
    expect(env.FALLBACK_CHAIN_JSON).toBe("${FALLBACK_CHAIN_JSON:-}")
    expect(env.FALLBACK_PAID_DAILY_TURNS).toBe("${FALLBACK_PAID_DAILY_TURNS:-}")
    expect(env.FALLBACK_PAID_DAILY_CAP).toBe("${FALLBACK_PAID_DAILY_CAP:-}")
    expect(env.FALLBACK_USAGE_DIR).toBe("${FALLBACK_USAGE_DIR:-/workspace/chats/.usage}")
    // Hans mode and its service user are wired, with no secret value inlined.
    expect(env.BACKEND_MODE).toBe("hans")
    expect(env.HANS_PASSWORD).toBe("${HANS_PASSWORD:-}")
  })

  it("keeps every credential in the merged environment a reference, never a value", () => {
    const credential = /(SECRET|TOKEN|PASSWORD|SIGNING_KEY|API_KEY)$/
    for (const name of Object.keys(SERVICES)) {
      for (const [key, value] of Object.entries(environmentOf(name))) {
        if (!credential.test(key)) continue
        expect(value, `${name}.${key} must come from .env`).toMatch(/^\$\{[A-Z_]+:/)
      }
    }
  })

  it("builds application images here and keeps gate/dind/upstream external", () => {
    const fromTree = /^openchat-[a-z-]+:\$\{OPENCHAT_TAG(:-local)?\}$/
    for (const [name, service] of Object.entries(SERVICES)) {
      if (UPSTREAM.has(name)) {
        expect(service.image, `${name} must not be replaced by a local build`).not.toMatch(fromTree)
        continue
      }
      expect(service.image, `${name} must come from the local build`).toMatch(fromTree)
    }
    // The derived Hans image is built from the pinned release, never pulled
    // as the service image: the pin is a build arg of the local build.
    expect(SERVICES.hans?.image).toBe("openchat-hans:${OPENCHAT_TAG:-local}")
    expect(SERVICES.hans?.build?.args?.HANS_BASE_IMAGE).toBe(
      "${HANS_IMAGE:-ghcr.io/all-the-rest/hans:0.16.0@sha256:d895e44f96a7eeb1b0fafae629722444cdcd5d476894749fcc027ec4b1ba2ce9}",
    )
  })
})
