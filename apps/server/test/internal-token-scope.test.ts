import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { makeServer } from "./helpers"
import type { TestServer } from "./helpers"

/**
 * Cross-route token denial for the BFF `/internal/*` surfaces (issue #97):
 * the artifact, memory and documents sidecar tokens are separate secrets and
 * each one opens exactly its own route. A shared server with all three
 * configured proves it without relying on each route's own happy-path test.
 */

// Equal lengths on purpose: a prefix/substring comparison must not pass by
// accident when a shorter token is a prefix of a longer one.
const ARTIFACT = `artifact-${"a".repeat(32)}`
const MEMORY = `memory---${"b".repeat(32)}`
const DOCUMENTS = `documents${"c".repeat(32)}`
const SERVICE = `service--${"d".repeat(32)}`

const ARTIFACT_BODY = { title: "App", html: "<!doctype html><html><body>x</body></html>" }
const MEMORY_BODY = { op: "stats" }
const DOCUMENTS_BODY = { op: "fill", templatePath: "session-1/files/template.docx", values: {} }

const dirs: string[] = []

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function server(): Promise<TestServer> {
  return makeServer({
    env: {
      ARTIFACT_HOST_URL: "http://artifacts.example:4100",
      ARTIFACT_SIGNING_KEY: "test-artifact-signing-key-0123456789",
      ARTIFACT_INTERNAL_TOKEN: ARTIFACT,
      ARTIFACTS_DIR: await temp("openchat-token-scope-artifacts-"),
      MEMORY_DATA_DIR: await temp("openchat-token-scope-memory-"),
      MEMORY_INTERNAL_TOKEN: MEMORY,
      DOCUMENTS_URL: "http://documents.example:8099",
      DOCUMENTS_TOKEN: SERVICE,
      DOCUMENTS_INTERNAL_TOKEN: DOCUMENTS,
    },
  })
}

async function post(server: TestServer, path: string, token: string, body: unknown): Promise<Response> {
  return server.app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

describe("internal route tokens are scoped to their own route", () => {
  it("uses four distinct secrets", () => {
    expect(new Set([ARTIFACT, MEMORY, DOCUMENTS, SERVICE]).size).toBe(4)
  })

  it.each([
    ["memory token", "/internal/artifacts", MEMORY, ARTIFACT_BODY],
    ["documents token", "/internal/artifacts", DOCUMENTS, ARTIFACT_BODY],
    ["service token", "/internal/artifacts", SERVICE, ARTIFACT_BODY],
    ["artifact token", "/internal/memory", ARTIFACT, MEMORY_BODY],
    ["documents token", "/internal/memory", DOCUMENTS, MEMORY_BODY],
    ["service token", "/internal/memory", SERVICE, MEMORY_BODY],
    ["artifact token", "/internal/documents", ARTIFACT, DOCUMENTS_BODY],
    ["memory token", "/internal/documents", MEMORY, DOCUMENTS_BODY],
    ["service token", "/internal/documents", SERVICE, DOCUMENTS_BODY],
  ])("refuses the %s on %s", async (_label, path, token, body) => {
    const response = await post(await server(), path, token, body)
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } })
  })

  it("still accepts the artifact and memory tokens on their own routes", async () => {
    const instance = await server()
    expect((await post(instance, "/internal/artifacts", ARTIFACT, ARTIFACT_BODY)).status).toBe(201)
    expect((await post(instance, "/internal/memory", MEMORY, MEMORY_BODY)).status).toBe(200)
  })
})
