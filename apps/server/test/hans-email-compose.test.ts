import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { HANS_COMPOSE, ROOT, service } from "./hans-compose-fixtures"

/**
 * Static invariants of the email MCP sidecar (issue #161): the pinned upstream
 * package over Streamable HTTP, the BFF as the only owner of the encryption key
 * and the encrypted store, the rendered config on the shared volume, and the
 * one egress network for IMAP/SMTP. Text-level like `hans-compose.test.ts`; it
 * cannot prove a container starts or that a mail server is reachable.
 */

const ENTRYPOINT = readFileSync(join(ROOT, "deploy/email-mcp/entrypoint.mjs"), "utf8")
const DOCKERFILE = readFileSync(join(ROOT, "deploy/Dockerfile.email-mcp"), "utf8")
const ENV_TEMPLATE = readFileSync(join(ROOT, "deploy/env.example"), "utf8")
const ROOT_ENV_TEMPLATE = readFileSync(join(ROOT, ".env.example"), "utf8")

describe("email MCP sidecar shape (issue #161)", () => {
  it("serves the pinned upstream package over HTTP, unpublished and profile-gated", () => {
    const email = service("email-mcp")
    expect(email).toMatch(/^ {4}profiles:\n {6}- email$/m)
    expect(email).toContain("dockerfile: deploy/Dockerfile.email-mcp")
    expect(email).toContain("image: openchat-email-mcp:${OPENCHAT_TAG:-local}")
    expect(email).toContain("EMAIL_MCP_TRANSPORT: http")
    expect(email).toContain("EMAIL_MCP_HTTP_HOST: 0.0.0.0")
    expect(email).toContain("EMAIL_MCP_HTTP_PORT: ${EMAIL_MCP_PORT:-8807}")
    expect(email).toContain("EMAIL_MCP_HTTP_PATH: /mcp")
    // Defaulted, never `:?`: a required key would break `--profile hans config`.
    expect(email).toContain("EMAIL_MCP_HTTP_TOKEN: ${EMAIL_MCP_TOKEN:-}")
    expect(email).not.toMatch(/\$\{EMAIL_[A-Z_]+:\?/)
    expect(email).toMatch(/^ {4}expose:\n {6}- "8807"$/m)
    expect(email).not.toMatch(/^ {4}ports:/m)
    // Read-only rootfs, bounded tmpfs and resources (the hardening suite also
    // derives this service, this is the local shape check).
    expect(email).toMatch(/^ {4}read_only: true$/m)
    expect(email).toMatch(/^ {4}cap_drop:\n {6}- ALL$/m)
    expect(email).toMatch(/^ {4}mem_limit: 256m$/m)
    expect(email).toMatch(/^ {4}pids_limit: 128$/m)
  })

  it("reaches Hans on the internal sidecars network and mail servers on one egress network", () => {
    expect(service("email-mcp")).toMatch(/^ {4}networks:\n {6}- sidecars\n {6}- email-egress$/m)
    expect(HANS_COMPOSE).toMatch(/^ {2}email-egress: \{\}$/m)
    // The sidecar is not on `backend`, where Hans keeps provider egress.
    expect(service("email-mcp")).not.toMatch(/^ {6}- backend$/m)
  })

  it("keeps the encryption key and the raw store in the BFF only", () => {
    const bff = service("bff")
    expect(bff).toContain("EMAIL_SECRET_KEY: ${EMAIL_SECRET_KEY:-}")
    expect(bff).toContain("EMAIL_DATA_DIR: /data/email")
    expect(bff).toContain("EMAIL_MCP_DIR: /data/email/mcp")
    expect(bff).toMatch(/^ {6}- email-data:\/data\/email$/m)
    expect(bff).toMatch(/^ {6}- email-mcp-data:\/data\/email\/mcp$/m)
    expect(bff).toMatch(/^ {6}- email-mcp-status:\/data\/email\/mcp-status:ro$/m)
    // The sidecar reads the rendered files; it never gets the store key or
    // the raw store. Its own bearer (EMAIL_MCP_TOKEN) is the one credential
    // it does carry, from its environment.
    const email = service("email-mcp")
    expect(email).toContain("EMAIL_MCP_CONFIG_DIR: /data")
    expect(email).toContain("EMAIL_MCP_HTTP_TOKEN: ${EMAIL_MCP_TOKEN:-}")
    expect(email).not.toContain("EMAIL_SECRET_KEY")
    expect(email).not.toContain("accounts.json")
    expect(email).toMatch(/^ {6}- email-mcp-data:\/data\/mcp:ro$/m)
    expect(email).toMatch(/^ {6}- email-mcp-status:\/data\/status$/m)
    expect(email).not.toContain("email-data")
    // Hans, its sandbox and the other sidecars never mount the mailbox volumes.
    for (const name of ["hans", "artifact-tool", "memory-tool", "documents-tool"]) {
      expect(service(name), name).not.toContain("email-data")
      expect(service(name), name).not.toContain("email-mcp-data")
      expect(service(name), name).not.toContain("email-mcp-status")
    }
    expect(HANS_COMPOSE).toMatch(/^ {2}email-data:$/m)
    expect(HANS_COMPOSE).toMatch(/^ {2}email-mcp-data:$/m)
    expect(HANS_COMPOSE).toMatch(/^ {2}email-mcp-status: \{\}$/m)
  })

  it("pins the upstream version in both compose and the Dockerfile", () => {
    expect(service("email-mcp")).toContain("EMAIL_MCP_VERSION: ${EMAIL_MCP_VERSION:-0.4.1}")
    expect(DOCKERFILE).toMatch(/^ARG EMAIL_MCP_VERSION=0\.4\.1$/m)
    expect(DOCKERFILE).toContain('npm install --global "@all-the.rest/email-mcp@${EMAIL_MCP_VERSION}"')
    expect(DOCKERFILE).toContain("deploy/email-mcp/entrypoint.mjs")
    expect(DOCKERFILE).toMatch(/^ENTRYPOINT \["node", "\/usr\/local\/bin\/openchat-email-entrypoint\.mjs"\]$/m)
  })

  it("has a supervisor that injects secrets as env and never logs a value", () => {
    expect(ENTRYPOINT).toContain("EMAIL_MCP_CONFIG: configPath")
    expect(ENTRYPOINT).toContain("env[key] = value")
    expect(ENTRYPOINT).toContain("watchFile")
    // It never prints the config or a secret: only fixed log lines.
    expect(ENTRYPOINT).not.toMatch(/console\.(log|error)\(.*(?:secret|config)/i)
    expect(ENTRYPOINT).not.toMatch(/process\.(?:stdout|stderr)\.write\([^`][^)]*value/)
    expect(ENTRYPOINT).not.toContain("JSON.stringify(secrets")
  })

  it("documents every key as an empty reference in both templates", () => {
    for (const key of [
      "EMAIL_SECRET_KEY",
      "EMAIL_DATA_DIR",
      "EMAIL_MCP_DIR",
      "EMAIL_MCP_STATUS_DIR",
      "EMAIL_MCP_TOKEN",
      "EMAIL_MCP_PORT",
      "EMAIL_MCP_VERSION",
    ]) {
      expect(ENV_TEMPLATE, `deploy template ${key}`).toMatch(new RegExp(`^${key}=$`, "m"))
      expect(ROOT_ENV_TEMPLATE, `root template ${key}`).toMatch(new RegExp(`^${key}=$`, "m"))
    }
  })
})
