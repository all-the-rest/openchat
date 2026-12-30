import { existsSync, readFileSync } from "node:fs"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import { internalPrincipalHeaders } from "@openchat/contracts/internal-principal"
import type { AppEnv } from "../src/app"
import { registerArtifactInternalRoute } from "../src/artifacts-internal"
import { registerArtifactDocumentsInternalRoute } from "../src/artifacts-documents-internal"
import { registerDocumentsInternalRoute } from "../src/documents-internal"
import { registerMemoryInternalRoute } from "../src/memory-route"
import {
  createOwnedArtifactDocumentStore,
  createOwnedArtifactStore,
  createOwnedMemoryStore,
  ownerStoreDir,
} from "../src/owner-stores"
import { ChatFilesStore } from "../src/chat-files-store"
import { SessionOwners } from "../src/session-owners"
import { makeConfig } from "./helpers"

/**
 * Two-account isolation over the BFF's `/internal/*` MCP routes (#97): with a
 * correctly signed principal A, a write lands in A's store and cannot touch
 * B's session or B's data. The owner keeps the legacy directory, so the
 * single-user path is unchanged. Refusals live in `internal-principal-auth`.
 */

const MEMORY = `memory----${"a".repeat(32)}`
const ARTIFACT = `artifact--${"b".repeat(32)}`
const DOCUMENTS = `documents-${"c".repeat(32)}`
const SERVICE = `service---${"d".repeat(32)}`
const SSO = "X-OpenChat-User"
const ADMIN = "u_admin0000001"
const MEMBER = "u_member000002"
const SESSION_A = "ses_admin_chat_1"
const SESSION_B = "ses_member_chat"

const DOCX = Buffer.from("PK\x03\x04filled-docx")
const PDF = Buffer.from("%PDF-1.7filled-pdf")

const dirs: string[] = []

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const accounts = {
  findById: (id: string) =>
    id === ADMIN || id === MEMBER ? { disabledAt: undefined } : undefined,
}

function envelope(token: string, scope: string, user: string, session?: string) {
  return internalPrincipalHeaders(token, scope, { user, ...(session ? { session } : {}) })
}

interface Stack {
  app: Hono<AppEnv>
  memoryRoot: string
  artifactsRoot: string
  workspace: string
  owners: SessionOwners
}

async function stack(options: { afterRender?: () => void } = {}): Promise<Stack & { disable: (user: string) => void }> {
  const disabled = new Set<string>()
  const localAccounts = {
    findById: (user: string) => disabled.has(user) ? { disabledAt: new Date().toISOString() } : accounts.findById(user),
  }
  const memoryRoot = await temp("openchat-iso-memory-")
  const artifactsRoot = await temp("openchat-iso-artifacts-")
  const workspace = await temp("openchat-iso-workspace-")
  for (const session of [SESSION_A, SESSION_B]) {
    await mkdir(join(workspace, "chats", session, "files"), { recursive: true })
    await writeFile(join(workspace, "chats", session, "files", "t.docx"), Buffer.from("PK\x03\x04template"))
  }
  const config = makeConfig({
    HANS_SSO_HEADER: SSO,
    MEMORY_DATA_DIR: memoryRoot,
    MEMORY_INTERNAL_TOKEN: MEMORY,
    ARTIFACTS_DIR: artifactsRoot,
    ARTIFACT_INTERNAL_TOKEN: ARTIFACT,
    ARTIFACT_HOST_URL: "http://artifacts.example:4100",
    ARTIFACT_SIGNING_KEY: "test-artifact-signing-key-0123456789",
    DOCUMENTS_INTERNAL_TOKEN: DOCUMENTS,
    DOCUMENTS_TOKEN: SERVICE,
    DOCUMENTS_URL: "http://documents.example:8099",
    WORKSPACE_DIR: workspace,
  })
  const owners = new SessionOwners()
  owners.record(SESSION_A, ADMIN)
  owners.record(SESSION_B, MEMBER)
  const artifactStore = createOwnedArtifactStore({ rootDir: artifactsRoot, ownerPrincipal: ADMIN })
  const documents: DocumentsClient = {
    fill: async () => ({
      ok: true,
      value: {
        docx: new Uint8Array(DOCX),
        pdf: new Uint8Array(PDF),
        docxName: "t-filled.docx",
        pdfName: "t-filled.pdf",
      },
    }),
    convert: async () => ({ ok: true, value: { pdf: new Uint8Array(PDF), pdfName: "t.pdf" } }),
    htmlPdf: async ({name}) => {
      options.afterRender?.()
      return { ok: true, value: { pdf: new Uint8Array(PDF), pdfName: `${name}.pdf` } }
    },
  }
  const app = new Hono<AppEnv>()
  registerMemoryInternalRoute(app, {
    config,
    store: createOwnedMemoryStore({ rootDir: memoryRoot, ownerPrincipal: ADMIN }),
    accounts: localAccounts,
  })
  registerArtifactInternalRoute(app, {
    config,
    store: artifactStore,
    accounts: localAccounts,
    // This suite tests principal isolation, not capacity: pin the threshold so
    // a nearly full dev disk cannot turn a valid write into a 507. The full
    // behavior is covered deterministically in artifacts-internal.test.ts.
    fullThreshold: 1,
  })
  registerArtifactDocumentsInternalRoute(app, {
    config,
    store: artifactStore,
    documentStore: createOwnedArtifactDocumentStore({
      rootDir: artifactsRoot,
      ownerPrincipal: ADMIN,
      artifacts: artifactStore,
    }),
    accounts: localAccounts,
    sessionOwners: owners,
  })
  registerDocumentsInternalRoute(app, {
    config,
    store: artifactStore,
    documents,
    accounts: localAccounts,
    sessionOwners: owners,
    chatFilesStore: new ChatFilesStore({
      workspaceDir: workspace, quotaPerChatBytes: 1024, quotaTotalBytes: 2048, maxFileBytes: 1024,
    }),
    sessionExists: async (id) => id === SESSION_A || id === SESSION_B,
  })
  return { app, memoryRoot, artifactsRoot, workspace, owners, disable: user => { disabled.add(user) } }
}

function post(
  app: Hono<AppEnv>,
  path: string,
  token: string,
  body: unknown,
  headers: Record<string, string>,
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

function memoryWrite(text: string) {
  return {
    op: "write",
    inputs: [{ kind: "preference", text, topic: "isolation", trust: "explicit" }],
    actor: "test",
  }
}

function facts(dir: string): string {
  const file = join(dir, "facts.jsonl")
  return existsSync(file) ? readFileSync(file, "utf8") : ""
}

describe("two-user isolation (#97): the internal principal selects the store", () => {
  it("memory: A writes A's store, never the owner's", async () => {
    const { app, memoryRoot } = await stack()
    const write = await post(app, "/internal/memory", MEMORY, memoryWrite("member-secret"), envelope(MEMORY, "memory", MEMBER))
    expect(write.status).toBe(200)
    expect(facts(ownerStoreDir(memoryRoot, MEMBER))).toContain("member-secret")
    expect(facts(memoryRoot)).not.toContain("member-secret")

    // The owner still uses the legacy directory.
    const owner = await post(app, "/internal/memory", MEMORY, memoryWrite("admin-secret"), envelope(MEMORY, "memory", ADMIN))
    expect(owner.status).toBe(200)
    expect(facts(memoryRoot)).toContain("admin-secret")
    expect(facts(ownerStoreDir(memoryRoot, MEMBER))).not.toContain("admin-secret")
  })

  it("artifacts: A's artifact is unreadable to B even with B's valid token", async () => {
    const { app } = await stack()
    const written = await post(app, "/internal/artifacts", ARTIFACT, { title: "A app", html: "<html>A</html>" }, envelope(ARTIFACT, "artifacts", MEMBER))
    expect(written.status).toBe(201)
    const { artifactID } = (await written.json()) as { artifactID: string }
    const read = (user: string): Promise<Response> =>
      Promise.resolve(
        app.request(`/internal/artifacts/${artifactID}`, {
          headers: { authorization: `Bearer ${ARTIFACT}`, ...envelope(ARTIFACT, "artifacts", user) },
        }),
      )
    expect((await read(MEMBER)).status).toBe(200)
    expect((await read(ADMIN)).status).toBe(404)
  })

  it("documents: a foreign session is refused before any template byte is read", async () => {
    const { app } = await stack()
    const response = await post(
      app,
      "/internal/documents",
      DOCUMENTS,
      { op: "fill", templatePath: `${SESSION_A}/files/t.docx`, values: {} },
      envelope(DOCUMENTS, "documents", MEMBER, SESSION_B),
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: "principal_mismatch" } })
  })

  it("documents: each principal fills into its own chat folder", async () => {
    const { app, artifactsRoot } = await stack()
    const own = await post(
      app,
      "/internal/documents",
      DOCUMENTS,
      { op: "fill", templatePath: `${SESSION_B}/files/t.docx`, values: {} },
      envelope(DOCUMENTS, "documents", MEMBER, SESSION_B),
    )
    expect(own.status).toBe(200)
    const owner = await post(
      app,
      "/internal/documents",
      DOCUMENTS,
      { op: "fill", templatePath: `${SESSION_A}/files/t.docx`, values: {} },
      envelope(DOCUMENTS, "documents", ADMIN, SESSION_A),
    )
    expect(owner.status).toBe(200)
    // The member's card went below owners/<hash>, the owner's to the root.
    expect(existsSync(ownerStoreDir(artifactsRoot, MEMBER))).toBe(true)
    expect(existsSync(join(artifactsRoot, "owners"))).toBe(true)
  })

  it("artifact documents: A cannot write into B's session or read B's lineage", async () => {
    const { app } = await stack()
    const document = {
      title: "note",
      kind: "text",
      content: "hello",
      sessionID: SESSION_B,
      messageID: "msg_1",
    }
    const foreign = await post(app, "/internal/artifacts/documents", ARTIFACT, document, envelope(ARTIFACT, "artifacts", MEMBER, SESSION_B))
    // MEMBER owns SESSION_B, so the same call is accepted...
    expect(foreign.status).toBe(201)
    const { document: saved } = (await foreign.json()) as { document: { documentID: string } }

    const crossSession = await post(
      app,
      "/internal/artifacts/documents",
      ARTIFACT,
      { ...document, sessionID: SESSION_A },
      envelope(ARTIFACT, "artifacts", MEMBER, SESSION_B),
    )
    expect(crossSession.status).toBe(403)

    // ...but the stored lineage is only visible inside MEMBER's store.
    const read = (user: string): Promise<Response> =>
      Promise.resolve(
        app.request(`/internal/artifacts/documents/${saved.documentID}`, {
          headers: { authorization: `Bearer ${ARTIFACT}`, ...envelope(ARTIFACT, "artifacts", user) },
        }),
      )
    expect((await read(MEMBER)).status).toBe(200)
    expect((await read(ADMIN)).status).toBe(404)
  })

  it("artifact documents: an unknown session is not provably the principal's", async () => {
    const { app } = await stack()
    const response = await post(
      app,
      "/internal/artifacts/documents",
      ARTIFACT,
      { title: "note", kind: "text", content: "hello", sessionID: "ses_unknown", messageID: "msg_1" },
      envelope(ARTIFACT, "artifacts", MEMBER, SESSION_B),
    )
    expect(response.status).toBe(403)
  })
})


it("HTML PDF cannot write into another account's chat", async () => {
  const f = await stack()
  const request = { op: "html_pdf", sessionID: SESSION_A, name: "my-report", html: "<p>Example</p>" }
  const headers = envelope(DOCUMENTS, "documents", MEMBER, SESSION_B)
  const forbidden = await post(f.app, "/internal/documents", DOCUMENTS, request, headers)
  expect(forbidden.status).toBe(403)
  expect(existsSync(join(f.workspace, "chats", SESSION_A, "files", "my-report.pdf"))).toBe(false)
  const own = await post(f.app, "/internal/documents", DOCUMENTS, { ...request, sessionID: SESSION_B }, headers)
  expect(await own.json()).toMatchObject({ ok: true, files: ["my-report.pdf"] })
  expect(readFileSync(join(f.workspace, "chats", SESSION_B, "files", "my-report.pdf"))).toEqual(PDF)
})

it("document assets are current-session and owner scoped, even for an authenticated other owner", async () => {
  const f = await stack()
  const store = new ChatFilesStore({ workspaceDir: f.workspace, quotaPerChatBytes: 1024, quotaTotalBytes: 2048, maxFileBytes: 1024 })
  const bytes = Buffer.from("synthetic private report")
  const written = await store.write(SESSION_A, { name: "private.pdf", mime: "application/pdf", origin: "upload", bytes })
  expect(written.ok).toBe(true)
  if (!written.ok) throw Error("fixture failed")
  const list = (sessionID: string, user: string, signed: string) => post(f.app, "/internal/documents", DOCUMENTS,
    { op: "list_assets", sessionID }, envelope(DOCUMENTS, "documents", user, signed))
  expect((await list(SESSION_A, MEMBER, SESSION_A)).status).toBe(403)
  expect((await list(SESSION_A, ADMIN, SESSION_B)).status).toBe(403)
  expect(await (await list(SESSION_B, MEMBER, SESSION_B)).json()).toEqual({ ok: true, assets: [], truncated: false })
  expect(await (await list(SESSION_A, ADMIN, SESSION_A)).json()).toEqual({
    ok: true, assets: [{ name: "private.pdf", mime: "application/pdf", size: bytes.length, sha256: written.file.sha256 }], truncated: false,
  })
})

it("account disabled while rendering cannot publish a derived PDF", async () => {
  const f = await stack({ afterRender: () => f.disable(ADMIN) })
  const store = new ChatFilesStore({ workspaceDir: f.workspace, quotaPerChatBytes: 1024, quotaTotalBytes: 2048, maxFileBytes: 1024 })
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZsAAAAASUVORK5CYII=", "base64")
  const written = await store.write(SESSION_A, { name: "photo.png", mime: "image/png", origin: "upload", bytes: png })
  if (!written.ok) throw Error("fixture failed")
  const { name, mime, size, sha256 } = written.file
  const result = await post(f.app, "/internal/documents", DOCUMENTS, {
    op: "html_pdf", sessionID: SESSION_A, name: "private-report",
    html: '<img src="bloodpdf://asset-image">', assets: [{ key: "image", name, mime, size, sha256 }],
  }, envelope(DOCUMENTS, "documents", ADMIN, SESSION_A))
  expect(await result.json()).toMatchObject({ ok: false })
  expect(existsSync(join(f.workspace, "chats", SESSION_A, "files", "private-report.pdf"))).toBe(false)
  expect(await store.list(SESSION_A)).toEqual([written.file])
})
