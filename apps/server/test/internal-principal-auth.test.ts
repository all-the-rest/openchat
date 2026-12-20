import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import { internalPrincipalHeaders } from "@openchat/contracts/internal-principal"
import type { AppEnv } from "../src/app"
import { registerArtifactInternalRoute } from "../src/artifacts-internal"
import { registerDocumentsInternalRoute } from "../src/documents-internal"
import { registerMemoryInternalRoute } from "../src/memory-route"
import {
  createOwnedArtifactStore,
  createOwnedMemoryStore,
} from "../src/owner-stores"
import { makeConfig } from "./helpers"

/**
 * The sidecar principal envelope on every BFF `/internal/*` MCP route (#97):
 * a missing, forged, stale, foreign-scope or unknown-account principal is
 * refused once header SSO (the multi-user identity) is configured, and the
 * bearer token alone is never enough. The happy path and the two-user store
 * split live in `internal-principal-isolation.test.ts`.
 */

const MEMORY = `memory----${"a".repeat(32)}`
const ARTIFACT = `artifact--${"b".repeat(32)}`
const DOCUMENTS = `documents-${"c".repeat(32)}`
const SERVICE = `service---${"d".repeat(32)}`
const SSO = "X-OpenChat-User"
const ADMIN = "u_admin0000001"
const MEMBER = "u_member000002"

const dirs: string[] = []

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

interface Fixture {
  app: Hono<AppEnv>
}

async function fixture(
  options: {
    sso?: string
    accounts?: { findById(id: string): { disabledAt?: string } | undefined }
    withoutAccounts?: boolean
  } = {},
): Promise<Fixture> {
  const memory = await temp("openchat-principal-memory-")
  const artifacts = await temp("openchat-principal-artifacts-")
  const workspace = await temp("openchat-principal-workspace-")
  const config = makeConfig({
    HANS_SSO_HEADER: options.sso ?? SSO,
    MEMORY_DATA_DIR: memory,
    MEMORY_INTERNAL_TOKEN: MEMORY,
    ARTIFACTS_DIR: artifacts,
    ARTIFACT_INTERNAL_TOKEN: ARTIFACT,
    ARTIFACT_HOST_URL: "http://artifacts.example:4100",
    ARTIFACT_SIGNING_KEY: "test-artifact-signing-key-0123456789",
    DOCUMENTS_INTERNAL_TOKEN: DOCUMENTS,
    DOCUMENTS_TOKEN: SERVICE,
    DOCUMENTS_URL: "http://documents.example:8099",
    WORKSPACE_DIR: workspace,
  })
  const accounts = options.withoutAccounts
    ? undefined
    : options.accounts ??
      ({
        findById: (id: string) => (id === ADMIN || id === MEMBER ? { id } : undefined),
      } as { findById(id: string): { disabledAt?: string } | undefined })
  const app = new Hono<AppEnv>()
  registerMemoryInternalRoute(app, {
    config,
    store: createOwnedMemoryStore({ rootDir: memory, ownerPrincipal: ADMIN }),
    accounts,
  })
  registerArtifactInternalRoute(app, {
    config,
    store: createOwnedArtifactStore({ rootDir: artifacts, ownerPrincipal: ADMIN }),
    accounts,
  })
  registerDocumentsInternalRoute(app, {
    config,
    store: createOwnedArtifactStore({ rootDir: artifacts, ownerPrincipal: ADMIN }),
    accounts,
    documents: {
      fill: async () => ({ ok: false, error: "not reached" }),
      convert: async () => ({ ok: false, error: "not reached" }),
    },
  })
  return { app }
}

function request(
  app: Hono<AppEnv>,
  path: string,
  token: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  )
}

function envelope(token: string, scope: string, user: string): Record<string, string> {
  return internalPrincipalHeaders(token, scope, { user })
}

const BODIES: Array<[string, string, string, unknown]> = [
  ["memory", "/internal/memory", MEMORY, { op: "stats" }],
  ["artifacts", "/internal/artifacts", ARTIFACT, { title: "App", html: "<html></html>" }],
  [
    "documents",
    "/internal/documents",
    DOCUMENTS,
    { op: "fill", templatePath: "session-1/files/t.docx", values: {} },
  ],
]

describe("internal routes require an authenticated principal under header SSO", () => {
  it.each(BODIES)("%s: refuses a missing principal", async (_name, path, token, body) => {
    const { app } = await fixture()
    const response = await request(app, path, token, body)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: "principal_invalid" } })
  })

  it.each(BODIES)("%s: refuses a forged user field", async (_name, path, token, body) => {
    const { app } = await fixture()
    // Signed for MEMBER, then the user header is swapped to ADMIN.
    const headers = { ...envelope(token, _name, MEMBER), "x-openchat-principal": ADMIN }
    const response = await request(app, path, token, body, headers)
    expect(response.status).toBe(403)
  })

  it.each(BODIES)("%s: refuses another route's scope", async (_name, path, token, body) => {
    const { app } = await fixture()
    const response = await request(app, path, token, body, envelope(token, "wrong-scope", MEMBER))
    expect(response.status).toBe(403)
  })

  it.each(BODIES)("%s: refuses a stale timestamp", async (_name, path, token, body) => {
    const { app } = await fixture()
    const stale = Math.floor(Date.now() / 1000) - 3600
    const headers = internalPrincipalHeaders(token, _name, { user: MEMBER }, stale)
    const response = await request(app, path, token, body, headers)
    expect(response.status).toBe(403)
  })

  it.each(BODIES)("%s: refuses an unknown account", async (_name, path, token, body) => {
    const { app } = await fixture()
    const response = await request(app, path, token, body, envelope(token, _name, "u_ghost00000001"))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: "principal_unknown" } })
  })

  it.each(BODIES)("%s: refuses a disabled account", async (_name, path, token, body) => {
    const { app } = await fixture({
      accounts: {
        findById: (id: string) =>
          id === MEMBER ? { disabledAt: "2026-12-01T00:00:00.000Z" } : { id },
      },
    })
    const response = await request(app, path, token, body, envelope(token, _name, MEMBER))
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: "principal_unknown" } })
  })

  it.each(BODIES)("%s: still refuses a wrong bearer token first", async (_name, path, _token, body) => {
    const { app } = await fixture()
    const response = await request(app, path, `wrong-${"z".repeat(32)}`, body, envelope(MEMORY, _name, MEMBER))
    expect(response.status).toBe(401)
  })

  it("fails closed when the account registry is missing under header SSO", async () => {
    const { app } = await fixture({ withoutAccounts: true })
    const response = await request(
      app,
      "/internal/memory",
      MEMORY,
      { op: "stats" },
      envelope(MEMORY, "memory", MEMBER),
    )
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: { code: "principal_unavailable" } })
  })

  it("keeps the owner path when header SSO is off (single-user legacy)", async () => {
    const { app } = await fixture({ sso: "" })
    const response = await request(app, "/internal/memory", MEMORY, { op: "stats" })
    expect(response.status).toBe(200)
  })

  it("verifies but does not apply a principal when header SSO is off", async () => {
    // Basic-auth Hans signs for its service user, which is not a BFF account:
    // the single-owner deployment must keep working on the owner directory.
    const { app } = await fixture({ sso: "" })
    const signed = await request(
      app,
      "/internal/memory",
      MEMORY,
      { op: "stats" },
      envelope(MEMORY, "memory", "hans"),
    )
    expect(signed.status).toBe(200)
    // A forged one is still refused: single-user never means trust-anything.
    const forged = await request(
      app,
      "/internal/memory",
      MEMORY,
      { op: "stats" },
      { ...envelope(MEMORY, "memory", "hans"), "x-openchat-principal": ADMIN },
    )
    expect(forged.status).toBe(403)
  })
})
