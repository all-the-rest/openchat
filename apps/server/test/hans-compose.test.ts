import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  HANS_COMPOSE,
  ROOT,
  SERVICES,
  networksOf,
  service,
  serviceBlocks,
} from "./hans-compose-fixtures"

/**
 * Static invariants of the Hans compose overlay (`compose.hans.yaml`): the
 * derived `openchat-hans` build over the pinned release, the internal
 * `sidecars` network that keeps the MCP sidecars off `backend` while Hans
 * keeps provider egress there, and the documents/Google/STT service shapes.
 * Text-level like `deployment.test.ts`; it cannot prove a container starts.
 */

const ENV_TEMPLATE = readFileSync(join(ROOT, "deploy/env.example"), "utf8")
const ROOT_ENV_TEMPLATE = readFileSync(join(ROOT, ".env.example"), "utf8")
const BASE_COMPOSE = readFileSync(join(ROOT, "compose.dev.yaml"), "utf8")
const STT_DOCKERFILE = readFileSync(join(ROOT, "deploy/Dockerfile.stt"), "utf8")
const GOOGLE_DOCKERFILE = readFileSync(
  join(ROOT, "deploy/Dockerfile.google-service"),
  "utf8",
)
const DICTATION_DOC = readFileSync(
  join(ROOT, "docs/implementation/03-dictation.md"),
  "utf8",
)

const BASE_SERVICES = serviceBlocks(BASE_COMPOSE)

function baseService(name: string): string {
  const block = BASE_SERVICES.get(name)
  if (block === undefined) throw new Error(`compose.dev.yaml has no service ${name}`)
  return block
}

describe("Hans overlay shape", () => {
  it("builds the derived openchat-hans image over the pinned Hans release", () => {
    const hans = service("hans")
    expect(hans).toMatch(
      /^ {4}build:\n {6}context: \.\n {6}dockerfile: deploy\/hans\/Dockerfile$/m,
    )
    expect(hans).toContain(
      "HANS_BASE_IMAGE: ${HANS_IMAGE:-ghcr.io/all-the-rest/hans:0.21.1-backend@sha256:478421b9619f1c553e4fa2cee41557cee1143d2215dc834140a615947cf1c40a}",
    )
    expect(hans).toContain("image: openchat-hans:${OPENCHAT_TAG:-local}")
    // Never pull the locally built tag (a squatted registry name), always
    // build; the base image is pulled by the build itself.
    expect(hans).toMatch(/^ {4}pull_policy: build$/m)
    expect(hans).not.toMatch(/HANS_BUILD_CONTEXT/)
    expect(ENV_TEMPLATE).not.toMatch(/HANS_BUILD_CONTEXT/)
    expect(ROOT_ENV_TEMPLATE).not.toMatch(/HANS_BUILD_CONTEXT/)
  })

  it("keeps Hans unpublished and profile-gated", () => {
    const hans = service("hans")
    expect(hans).toMatch(/^ {4}profiles:\n {6}- hans$/m)
    expect(hans).not.toMatch(/^ {4}ports:/m)
  })

  it("puts only the sidecars on the internal network, with Hans egress on backend", () => {
    expect(HANS_COMPOSE).toMatch(/^ {2}sidecars:\n {4}internal: true$/m)
    for (const name of ["artifact-tool", "memory-tool", "documents-tool"]) {
      const block = service(name)
      expect(block, `${name} must join the internal sidecars network`).toMatch(
        /networks:\n(?: {6}#.*\n)* {6}- sidecars$/m,
      )
      expect(block, `${name} must not sit on backend`).not.toMatch(/^\s*- backend$/m)
      expect(block, `${name} must not publish a port`).not.toMatch(/^ {4}ports:/m)
    }
    const hans = service("hans")
    expect(hans).toMatch(/^ {6}backend:$/m)
    expect(hans).toMatch(/^ {6}sidecars:$/m)
    // The overlay unions this with the base BFF networks (edge/backend/artifacts).
    expect(service("bff")).toMatch(/^ {6}sidecars:$/m)
  })

  it("gives the BFF a static address on a dedicated internal hansedge segment", () => {
    // Issue #99: Hans trusts the forwarded-user header only from the BFF's
    // exact peer address, so the BFF<->Hans segment is private and the BFF
    // address is fixed while Hans stays unpublished.
    expect(HANS_COMPOSE).toMatch(
      /^ {2}hansedge:\n {4}internal: true\n {4}ipam:\n {6}config:\n {8}- subnet: \$\{HANS_EDGE_SUBNET:-172\.31\.0\.0\/24\}$/m,
    )
    expect(service("bff")).toMatch(
      /^ {6}hansedge:\n {8}ipv4_address: \$\{HANS_BFF_IP:-172\.31\.0\.3\}$/m,
    )
    // The BFF reaches Hans through the hansedge-scoped alias, never through
    // the multi-network container name: only that route has the trusted source.
    expect(service("bff")).toMatch(/^ {6}HANS_URL: http:\/\/hans-sso:8787$/m)
    expect(service("bff")).toMatch(/^ {6}HANS_SSO_HEADER: \$\{HANS_SSO_HEADER:-\}$/m)
    expect(service("bff")).toMatch(/^ {6}HANS_PASSWORD: \$\{HANS_PASSWORD:-\}$/m)
    expect(service("hans")).toMatch(/^ {6}hansedge:\n {8}aliases:\n {10}- hans-sso$/m)
    expect(service("hans")).not.toMatch(/^ {4}ports:/m)
    // Only the BFF and Hans join the trusted segment.
    const members = [...SERVICES.keys()].filter((name) => service(name).includes("hansedge"))
    expect(members).toEqual(["bff", "hans"])
    // The documented trusted-proxy value pairs with the static address; the
    // deploy reads it from .env, so enabling stays an explicit operator step.
    expect(ENV_TEMPLATE).toContain("HANS_SSO_TRUSTED_PROXY=172.31.0.3/32")
    expect(
      readFileSync(join(ROOT, "deploy/remote/deploy.sh"), "utf8"),
    ).toContain("HANS_SSO_TRUSTED_PROXY=\\$(sed -n")
    // A declared network override must reach the remote seed check too.
    expect(
      readFileSync(join(ROOT, "deploy/remote/deploy.sh"), "utf8"),
    ).toContain("HANS_ALLOW_NETWORK=\\$(sed -n")
  })
})

describe("documents MCP sidecar shape (issue #107)", () => {
  it("runs unpublished, profile-gated, on the sidecars network only, with no volumes", () => {
    const documents = service("documents-tool")
    expect(documents).toMatch(/^ {4}profiles:\n {6}- hans$/m)
    expect(documents).toContain("dockerfile: deploy/Dockerfile.documents-tool")
    expect(documents).toContain("image: openchat-documents-tool:${OPENCHAT_TAG:-local}")
    expect(documents).not.toMatch(/^ {4}ports:/m)
    // No workspace access of any kind: the BFF owns all chat-file bytes.
    expect(documents).not.toMatch(/^ {4}volumes:/m)
    expect(documents).not.toContain("/workspace")
    expect(documents).not.toContain("chat-files:")
    expect(documents).not.toContain("workspace:")
    expect(documents).not.toContain("DOCUMENTS_TOKEN:")
    expect(documents).not.toContain("DOCUMENTS_URL:")
    expect(documents).not.toContain("WORKSPACE_DIR:")

    expect(networksOf("documents-tool")).toEqual(["sidecars"])
    expect(HANS_COMPOSE).toMatch(/^ {2}sidecars:\n {4}internal: true$/m)
  })

  it("is hardened like the sibling sidecars and exposes only the MCP port", () => {
    const documents = service("documents-tool")
    expect(documents).toMatch(/^ {4}read_only: true$/m)
    expect(documents).toMatch(/^ {6}- \/tmp:size=16m,mode=1777$/m)
    expect(documents).toMatch(/^ {4}security_opt:\n {6}- no-new-privileges:true$/m)
    expect(documents).toMatch(/^ {4}mem_limit: 256m$/m)
    expect(documents).toMatch(/^ {4}mem_reservation: 64m$/m)
    expect(documents).toMatch(/^ {4}cpus: 0\.5$/m)
    expect(documents).toMatch(/^ {4}pids_limit: 128$/m)
    expect(documents).toMatch(/^ {4}expose:\n {6}- "8803"$/m)
    expect(documents).toMatch(/http:\/\/127\.0\.0\.1:8803\/healthz/)
  })

  it("uses distinct BFF and Hans tokens while the BFF keeps the service token", () => {
    const documents = service("documents-tool")
    expect(documents).toContain("OPENCHAT_BFF_URL: http://bff:8787")
    expect(documents).toContain(
      "DOCUMENTS_INTERNAL_TOKEN: ${DOCUMENTS_INTERNAL_TOKEN:?set 32+ random characters in .env}",
    )
    expect(documents).toContain(
      "OPENCHAT_MCP_HTTP_TOKEN: ${DOCUMENTS_MCP_TOKEN:?set 32+ random characters in .env}",
    )
    const bff = service("bff")
    expect(bff).toContain("DOCUMENTS_URL: ${DOCUMENTS_URL:-http://documents:8099}")
    expect(bff).toContain("DOCUMENTS_TOKEN: ${DOCUMENTS_TOKEN:?set 32+ random characters in .env}")
    expect(baseService("documents")).toMatch(/^\s*- backend$/m)
    expect(baseService("documents")).toMatch(/^ {4}expose:\n {6}- "8099"$/m)
    // The stale "no MCP entry reaches documents" claim is gone.
    expect(HANS_COMPOSE).not.toContain("no MCP entry reaches it on Hans")
  })
})

describe("Google service shape (issue #106)", () => {
  it("runs profile-gated and unpublished on googlenet plus the egress-only google-egress", () => {
    const google = service("google-service")
    expect(google).toMatch(/^ {4}profiles:\n {6}- google$/m)
    expect(google).not.toMatch(/^ {4}ports:/m)
    // Exact network set, parsed from the block (not just named exclusions).
    expect(networksOf("google-service")).toEqual(["google-egress", "googlenet"])
    expect(HANS_COMPOSE).toMatch(/^ {2}googlenet:\n {4}internal: true$/m)
    // Egress is the exception: non-internal, and only the Google service
    // joins it. No other service may reach the internet through it.
    expect(HANS_COMPOSE).not.toMatch(/^ {2}google-egress:\n {4}internal: true$/m)
    const egressMembers = [...SERVICES]
      .filter(([, block]) => /^\s*- google-egress$/m.test(block))
      .map(([name]) => name)
    expect(egressMembers).toEqual(["google-service"])
    const internalMembers = [...SERVICES]
      .filter(([, block]) => /^\s*(?:- googlenet|googlenet:)$/m.test(block))
      .map(([name]) => name)
      .sort()
    expect(internalMembers).toEqual(["bff", "google-service", "hans"])
  })

  it("is the only mounter of the dedicated google-data volume", () => {
    expect(service("google-service")).toMatch(/^\s*- google-data:\/data$/m)
    const mounters = [...SERVICES]
      .filter(([, block]) => /^\s*- google-data:/m.test(block))
      .map(([name]) => name)
    expect(mounters).toEqual(["google-service"])
    expect(HANS_COMPOSE).toMatch(/^ {2}google-data:\s*$/m)
    expect(service("bff")).not.toContain("google-data")
    expect(service("hans")).not.toContain("google-data")
  })

  it("is hardened like its siblings and exposes only the internal API port", () => {
    const google = service("google-service")
    expect(google).toMatch(/^ {4}read_only: true$/m)
    expect(google).toMatch(/^ {6}- \/tmp:size=16m,mode=1777$/m)
    expect(google).toMatch(/^ {4}security_opt:\n {6}- no-new-privileges:true$/m)
    expect(google).toMatch(/^ {4}mem_limit: 256m$/m)
    expect(google).toMatch(/^ {4}mem_reservation: 64m$/m)
    expect(google).toMatch(/^ {4}cpus: 0\.5$/m)
    expect(google).toMatch(/^ {4}pids_limit: 128$/m)
    expect(google).toMatch(/^ {4}expose:\n {6}- "8805"\n {6}- "8806"$/m)
    expect(google).toMatch(/http:\/\/127\.0\.0\.1:8805\/healthz/)
    // Non-root: the image ends as the unprivileged node user.
    expect(GOOGLE_DOCKERFILE).toMatch(/^USER node$/m)
    expect(HANS_COMPOSE).toContain("dockerfile: deploy/Dockerfile.google-service")
  })

  it("takes every Google secret from the environment, never a literal", () => {
    const google = service("google-service")
    for (const key of [
      "GOOGLE_INTERNAL_TOKEN",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "GOOGLE_TOKEN_KEY",
      "GOOGLE_ALLOWED_ORIGINS",
      "GMAIL_MCP_TOKEN",
      "CALENDAR_MCP_TOKEN",
    ]) {
      expect(google, `${key} must be an interpolation`).toContain(`${key}: \${${key}:-}`)
    }
    // Tool switches default to the safe value in the overlay.
    expect(google).toContain("GMAIL_ALLOW_DIRECT_SEND: ${GMAIL_ALLOW_DIRECT_SEND:-false}")
    expect(google).toContain("GOOGLE_DEFAULT_TIMEZONE: ${GOOGLE_DEFAULT_TIMEZONE:-Europe/Vienna}")
    expect(google).toContain('GOOGLE_MCP_PORT: ${GOOGLE_MCP_PORT:-8806}')
    // No `:?` in the block: Compose interpolates every service before profile
    // selection, so a required Google variable would break `--profile hans`
    // (and `--profile "*" stop`). The service fails closed at boot instead.
    expect(google).not.toMatch(/\$\{GOOGLE_[A-Z_]+:\?/)
    expect(google).toMatch(/GOOGLE_TOKEN_KEY: \$\{GOOGLE_TOKEN_KEY:-\}$/m)
    expect(google).not.toMatch(/GOOGLE_TOKEN_KEY: [A-Za-z0-9+/=]{20,}/)
    // The optional client file is forwarded like the pair it replaces.
    expect(google).toContain("GOOGLE_CLIENT_FILE: ${GOOGLE_CLIENT_FILE:-}")
    expect(google).toContain("GOOGLE_TOKEN_KEY_FILE: ${GOOGLE_TOKEN_KEY_FILE:-}")
    // The BFF only routes to the service when both halves are set.
    expect(service("bff")).toContain("GOOGLE_SERVICE_URL: ${GOOGLE_SERVICE_URL:-}")
    expect(service("bff")).toContain("GOOGLE_INTERNAL_TOKEN: ${GOOGLE_INTERNAL_TOKEN:-}")
    // Templates stay empty references.
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_TOKEN_KEY", "GOOGLE_INTERNAL_TOKEN", "GMAIL_MCP_TOKEN", "CALENDAR_MCP_TOKEN"]) {
      expect(ENV_TEMPLATE, `deploy template ${key}`).toMatch(new RegExp(`^${key}=$`, "m"))
      expect(ROOT_ENV_TEMPLATE, `root template ${key}`).toMatch(new RegExp(`^${key}=$`, "m"))
    }
  })
})

describe("STT sidecar shape (issue #88)", () => {
  it("runs the whisper.cpp sidecar unpublished, profile-gated, on the internal sttnet only", () => {
    const stt = service("stt")
    expect(stt).toMatch(/^ {4}profiles:\n {6}- hans$/m)
    expect(stt).toContain("dockerfile: deploy/Dockerfile.stt")
    expect(stt).toContain("image: openchat-stt:${OPENCHAT_TAG:-local}")
    expect(stt).not.toMatch(/^ {4}ports:/m)
    // Dedicated internal network (issue #88 security fix): members are
    // exactly bff + stt. NOT `backend` (Hans egress + agent shell namespace)
    // and NOT `sidecars` (Hans is a member there too).
    expect(HANS_COMPOSE).toMatch(/^ {2}sttnet:\n {4}internal: true$/m)
    expect(stt).toMatch(/networks:\n(?: {6}#.*\n)* {6}- sttnet$/m)
    expect(stt).not.toMatch(/^\s*- (backend|sidecars|edge|artifacts)$/m)
    // Exact set, parsed from the stt block's networks list — guards against
    // any future network joining by accretion, not just today's named
    // exclusions above.
    expect(networksOf("stt")).toEqual(["sttnet"])
    expect(service("bff")).toMatch(/^ {6}sttnet:$/m)
    expect(service("hans")).not.toMatch(/^\s*- sttnet$/m)
    // Throwing lookup: a renamed/absent documents block fails here instead
    // of passing vacuously on an empty string.
    expect(baseService("documents")).not.toContain("sttnet")
    // read_only rootfs pairs with the /tmp tmpfs asserted below (the
    // --convert working dir is the only writable path).
    expect(stt).toMatch(/^ {4}read_only: true$/m)
    expect(stt).toMatch(/^ {4}mem_limit: 1g$/m)
    expect(stt).toMatch(/^ {4}mem_reservation: 512m$/m)
    expect(stt).toContain('cpus: "${STT_CPUS:-3.0}"')
    expect(stt).toMatch(/^ {4}pids_limit: 128$/m)
    expect(stt).toContain("- /tmp:size=128m,mode=1777")
    expect(stt).toMatch(/http:\/\/127\.0\.0\.1:8090\/health/)
  })

  it("serves the BFF's /v1/audio/transcriptions shape with a CPU-only config", () => {
    const stt = service("stt")
    expect(stt).toContain("- /v1/audio/transcriptions")
    expect(stt).toContain("- --convert")
    expect(stt).toContain("- -ng")
    expect(stt).toContain("- 0.0.0.0")
    expect(stt).toContain('- "8090"')
    expect(stt).toContain("- /tmp")
    expect(stt).toContain('- "${STT_THREADS:-3}"')
    expect(stt).toContain("- /models/model.bin")
    // Dictation is optional: the BFF must not wait on the sidecar at startup.
    expect(service("bff")).not.toMatch(/^ {6}stt:$/m)
    expect(HANS_COMPOSE).toContain("STT_URL: ${STT_URL-http://stt:8090/v1}")
    // The env template itself stays empty and documents the opt-in.
    expect(ENV_TEMPLATE).toMatch(/^STT_URL=$/m)
    expect(ENV_TEMPLATE).toContain("browser-only")
    expect(ENV_TEMPLATE).toMatch(/^STT_THREADS=3$/m)
    expect(ENV_TEMPLATE).toMatch(/^STT_CPUS=3\.0$/m)
  })

  it("pins the source commit and the model sha256, verified at build time", () => {
    const sha = /STT_MODEL_SHA256=([0-9a-f]{64})/.exec(STT_DOCKERFILE)?.[1]
    expect(sha, "Dockerfile.stt pins a model sha256").toBeDefined()
    expect(DICTATION_DOC).toContain(sha)
    const modelFile = /STT_MODEL_FILE=(\S+)/.exec(STT_DOCKERFILE)?.[1]
    const modelUrl = /STT_MODEL_URL=(\S+)/.exec(STT_DOCKERFILE)?.[1]
    expect(modelUrl?.endsWith(modelFile ?? "\0")).toBe(true)
    if (modelUrl === undefined || modelFile === undefined) {
      throw new Error("Dockerfile.stt pins a model file and URL")
    }
    expect(DICTATION_DOC).toContain(modelUrl)
    expect(DICTATION_DOC).toContain(modelFile)
    const commit = /WHISPER_CPP_COMMIT=([0-9a-f]{40})/.exec(STT_DOCKERFILE)?.[1]
    expect(commit, "Dockerfile.stt pins a whisper.cpp commit").toBeDefined()
    expect(DICTATION_DOC).toContain(commit)
    expect(STT_DOCKERFILE).toContain("archive/${WHISPER_CPP_COMMIT}.tar.gz")
    const tarballSha = /WHISPER_TARBALL_SHA256=([0-9a-f]{64})/.exec(STT_DOCKERFILE)?.[1]
    expect(tarballSha, "Dockerfile.stt pins a tarball sha256").toBeDefined()
    expect(DICTATION_DOC).toContain(tarballSha)
    expect(STT_DOCKERFILE).not.toMatch(/latest/)
    // Verification order is load-bearing: model fetch -> model sha check ->
    // tarball fetch -> tarball sha check -> compile. A stray `sha256sum -c`
    // in a comment must not satisfy this.
    const order = [
      STT_DOCKERFILE.indexOf('curl -fsSL -o "/build/${STT_MODEL_FILE}"'),
      STT_DOCKERFILE.indexOf('"${STT_MODEL_SHA256}  /build/${STT_MODEL_FILE}"'),
      STT_DOCKERFILE.indexOf("curl -fsSL -o /build/whisper.tar.gz"),
      STT_DOCKERFILE.indexOf('"${WHISPER_TARBALL_SHA256}  /build/whisper.tar.gz"'),
      STT_DOCKERFILE.indexOf("cmake -S src"),
    ]
    expect(order.every((n) => n >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // Line-anchored command shape (`^\s*&& echo …` — the RUN continuation
    // lines as written), so a comment mentioning `sha256sum -c` can never
    // satisfy either pin on its own.
    expect(STT_DOCKERFILE).toMatch(
      /^\s*&& echo "\$\{STT_MODEL_SHA256\}[^"\n]*" \| sha256sum -c -/m,
    )
    expect(STT_DOCKERFILE).toMatch(
      /^\s*&& echo "\$\{WHISPER_TARBALL_SHA256\}[^"\n]*" \| sha256sum -c -/m,
    )
  })

  it("pins the runtime-stage contract and the fallback model", () => {
    const runtime = STT_DOCKERFILE.split("AS runtime")[1] ?? ""
    // USER scoped to the runtime stage, not merely present somewhere.
    expect(runtime).toMatch(/^USER stt$/m)
    // Scope to the runtime apt-get install invocation (through its line
    // continuations), so the explanatory comments above it — which also
    // name ffmpeg/curl/libgomp1 — cannot satisfy these on their own.
    const aptLines = runtime.split("\n")
    const aptStart = aptLines.findIndex((l) => l.includes("apt-get install"))
    expect(aptStart, "runtime stage runs apt-get install").toBeGreaterThanOrEqual(0)
    const aptRun: string[] = []
    for (const line of aptLines.slice(aptStart)) {
      aptRun.push(line)
      if (!line.endsWith("\\")) break
    }
    const aptText = aptRun.join("\n")
    for (const pkg of ["ffmpeg", "curl", "libgomp1"]) {
      expect(aptText, `runtime apt installs ${pkg}`).toMatch(
        new RegExp(`^\\s*${pkg}\\s*\\\\$`, "m"),
      )
    }
    const baseDigest =
      /BASE_IMAGE=debian:bookworm-slim@sha256:([0-9a-f]{64})/.exec(STT_DOCKERFILE)?.[1]
    expect(baseDigest, "Dockerfile.stt pins the base-image digest").toBeDefined()
    expect(DICTATION_DOC).toContain(baseDigest)
    // The documented base-q8_0 fallback pin stays present and exact.
    expect(DICTATION_DOC).toContain(
      "c577b9a86e7e048a0b7eada054f4dd79a56bbfa911fbdacf900ac5b567cbb7d9",
    )
  })
})

describe("LLM proxy sidecar shape", () => {
  it("runs an unpublished immediate-header proxy on backend, built here", () => {
    const proxy = service("llm-proxy")
    const script = readFileSync(join(ROOT, "deploy/llm-proxy/proxy.py"), "utf8")
    expect(proxy).toMatch(/^ {4}profiles:\n {6}- hans$/m)
    expect(proxy).toContain("dockerfile: deploy/llm-proxy/Dockerfile")
    expect(proxy).not.toMatch(/^ {4}ports:/m)
    expect(networksOf("llm-proxy")).toEqual(["backend"]) // Hans is there; it needs egress
    expect(proxy).toMatch(/^ {4}read_only: true$/m)
    expect(proxy).toMatch(/^ {4}cap_drop:\n {6}- ALL$/m)
    // The upstream prefix and the immediate answer are the point of the proxy:
    // headers must go out before the upstream is even contacted.
    expect(script).toContain('UPSTREAM_PREFIX = "/inference/go"')
    expect(script.indexOf("def _start_stream")).toBeLessThan(script.indexOf("http.client.HTTPSConnection"))
    expect(script).toContain('self.send_header("Content-Type", "text/event-stream")')
    // No credential is stored or logged by the proxy itself.
    expect(script).not.toMatch(/Authorization.*log|log.*Authorization/)
  })
})
