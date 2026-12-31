import { mkdtemp, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import type { DocumentsInternalResult } from "@openchat/contracts"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import { MAX_FILE_BYTES } from "@openchat/python-tool/limits"
import { afterEach, describe, expect, it } from "vitest"
import { bodyCapForPath } from "../src/body-cap"
import type { AppEnv } from "../src/app"
import { ArtifactStore } from "../src/artifacts-store"
import { DOCUMENTS_BODY_MAX_BYTES, registerDocumentsInternalRoute } from "../src/documents-internal"
import type { DocumentsInternalRouteDeps } from "../src/documents-internal"
import { makeConfig } from "./helpers"
import { FixedWindowThrottle } from "../src/throttle"
import { MAX_BODY_BYTES } from "../src/limits"

/**
 * The BFF half of the documents MCP flow (issue #107): bearer auth, the
 * symlink-safe chat-file guards, fixed service error mapping, artifact-card
 * storage and a compact response with no token or byte payload in it. The
 * service is stubbed; no LibreOffice process or socket is used.
 */

const INTERNAL_TOKEN = "internal-token-0123456789abcdef0123456789"
const SERVICE_TOKEN = "service-token-fedcba9876543210fedcba98765432"
const PATH = "session-1/files/template.docx"
const DOCX = Buffer.from("PK\x03\x04filled-docx")
const PDF = Buffer.from("%PDF-1.7filled-pdf")
const dirs: string[] = []

interface Fixture {
  app: Hono<AppEnv>
  workspace: string
  artifacts: string
  calls: Array<{ kind: string; request: unknown }>
}

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function service(overrides: Partial<DocumentsClient> = {}): DocumentsClient {
  return {
    fill: async (request) => {
      return {
        ok: true,
        value: {
          docx: new Uint8Array(DOCX),
          pdf: new Uint8Array(PDF),
          docxName: "template-filled.docx",
          pdfName: "template-filled.pdf",
        },
      }
    },
    convert: async () => {
      return { ok: true, value: { pdf: new Uint8Array(PDF), pdfName: "template.pdf" } }
    },
    ...overrides,
  }
}

async function fixture(options: {
  env?: Record<string, string | undefined>
  documents?: DocumentsClient
  limit?: number
} = {}): Promise<Fixture> {
  const workspace = await temp("openchat-documents-ws-")
  const artifacts = await temp("openchat-documents-artifacts-")
  await mkdir(join(workspace, "chats", "session-1", "files"), { recursive: true })
  await writeFile(join(workspace, "chats", PATH), Buffer.from("PK\x03\x04template"))
  const calls: Fixture["calls"] = []
  const documents = options.documents ?? service({
    fill: async (request) => {
      calls.push({ kind: "fill", request })
      return {
        ok: true,
        value: {
          docx: new Uint8Array(DOCX),
          pdf: new Uint8Array(PDF),
          docxName: "template-filled.docx",
          pdfName: "template-filled.pdf",
        },
      }
    },
    convert: async (request) => {
      calls.push({ kind: "convert", request })
      return { ok: true, value: { pdf: new Uint8Array(PDF), pdfName: "template.pdf" } }
    },
  })
  const config = makeConfig({
    WORKSPACE_DIR: workspace,
    DOCUMENTS_INTERNAL_TOKEN: INTERNAL_TOKEN,
    DOCUMENTS_TOKEN: SERVICE_TOKEN,
    ...options.env,
  })
  const app = new Hono<AppEnv>()
  const deps: DocumentsInternalRouteDeps = {
    config,
    store: new ArtifactStore({ dir: artifacts }),
    documents,
    throttle: new FixedWindowThrottle({ limit: options.limit ?? 100, windowMs: 60_000 }),
  }
  registerDocumentsInternalRoute(app, deps)
  return { app, workspace, artifacts, calls }
}

async function post(
  f: Fixture,
  body: unknown,
  options: { auth?: string | null; contentType?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": options.contentType ?? "application/json",
  }
  const auth = options.auth === undefined ? `Bearer ${INTERNAL_TOKEN}` : options.auth
  if (auth !== null) headers.authorization = auth
  return f.app.request("/internal/documents", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

const FILL = { op: "fill", templatePath: PATH, values: { customer: "Ada" } }
const CONVERT = { op: "convert", templatePath: PATH }

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe("internal documents route: authentication and envelope", () => {
  it("accepts the configured token without a session", async () => {
    const response = await post(await fixture(), FILL)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const body = (await response.json()) as DocumentsInternalResult
    expect(body.ok).toBe(true)
  })

  it.each([
    ["missing token", null],
    ["wrong token", "Bearer wrong-token"],
    ["basic credential", `Basic ${INTERNAL_TOKEN}`],
    ["empty bearer", "Bearer "],
  ])("refuses %s before doing any work", async (_label, auth) => {
    const f = await fixture()
    const response = await post(f, FILL, { auth })
    expect(response.status).toBe(401)
    expect(f.calls).toHaveLength(0)
  })

  it("refuses a non-JSON media type, invalid JSON and an oversized body", async () => {
    const f = await fixture()
    expect((await post(f, FILL, { contentType: "text/plain" })).status).toBe(415)
    expect((await post(f, "{not json")).status).toBe(400)
    const huge = JSON.stringify({ ...FILL, values: { big: "x".repeat(DOCUMENTS_BODY_MAX_BYTES) } })
    expect((await post(f, huge)).status).toBe(413)
  })

  it("answers 503 when the surface is unconfigured, without leaking the token", async () => {
    const f = await fixture({ env: { DOCUMENTS_INTERNAL_TOKEN: "", DOCUMENTS_TOKEN: "" } })
    const response = await post(f, FILL, { auth: `Bearer ${INTERNAL_TOKEN}` })
    expect(response.status).toBe(503)
    const text = await response.text()
    expect(text).toContain("documents_unavailable")
    expect(text).not.toContain(SERVICE_TOKEN)
    expect(text).not.toContain(INTERNAL_TOKEN)
  })

  it("caps a caller at the configured budget with Retry-After", async () => {
    const f = await fixture({ limit: 2 })
    for (let index = 0; index < 2; index += 1) {
      expect((await post(f, FILL)).status).toBe(200)
    }
    const limited = await post(f, FILL)
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toBe("60")
  })

  it("counts refused requests against the budget too", async () => {
    const f = await fixture({ limit: 2 })
    const refused = { ...FILL, templatePath: "/etc/passwd" }
    for (let index = 0; index < 2; index += 1) {
      const response = await post(f, refused)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ ok: false })
    }
    expect((await post(f, FILL)).status).toBe(429)
  })
})

describe("internal documents route: guards and result", () => {
  it("keeps absolute, traversing and wrong-extension paths out of the service", async () => {
    const f = await fixture()
    const bad = [
      { ...FILL, templatePath: "/etc/passwd" },
      { ...FILL, templatePath: "../secrets/files/a.docx" },
      { ...FILL, templatePath: "session-1/other/a.docx" },
      { ...FILL, templatePath: "session-1/files/a.txt" },
      { ...CONVERT, templatePath: "session-1/files/a.dotx" },
      { ...FILL, templatePath: "session-1/files/missing.docx" },
    ]
    for (const body of bad) {
      const response = await post(f, body)
      // Domain refusals are compact results on 200, not an error envelope:
      // the sidecar turns `ok: false` into an MCP tool error line.
      expect(response.status, JSON.stringify(body)).toBe(200)
      const result = (await response.json()) as DocumentsInternalResult
      expect(result.ok, JSON.stringify(body)).toBe(false)
      if (!result.ok) expect(result.error).toContain("templatePath")
    }
    expect(f.calls).toHaveLength(0)
  })

  it("rejects a chat files directory reached through a symlink", async () => {
    const f = await fixture()
    await rm(join(f.workspace, "chats", "session-1", "files"), { recursive: true })
    await symlink("/etc", join(f.workspace, "chats", "session-1", "files"))
    const response = await post(f, FILL)
    expect(response.status).toBe(200)
    expect((await response.json())).toMatchObject({ ok: false })
    expect(f.calls).toHaveLength(0)
  })

  it("rejects an unknown operation and a non-object body", async () => {
    const f = await fixture()
    expect(await (await post(f, { ...FILL, op: "extract" })).json()).toEqual({
      ok: false,
      error: "op must be fill, convert, html_pdf or list_assets",
    })
    expect(await (await post(f, [FILL])).json()).toEqual({
      ok: false,
      error: "body must be a JSON object",
    })
    expect(f.calls).toHaveLength(0)
  })

  it("writes no file and no card when one output exceeds the card cap", async () => {
    const f = await fixture({
      documents: service({
        fill: async () => ({
          ok: true,
          value: {
            docx: new Uint8Array(DOCX),
            pdf: new Uint8Array(MAX_FILE_BYTES + 1),
            docxName: "template-filled.docx",
            pdfName: "template-filled.pdf",
          },
        }),
      }),
    })
    const response = await post(f, FILL)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      ok: false,
      error: expect.stringContaining("size:"),
    })
    // Both cards are planned before any write: nothing landed on disk.
    expect(await readdir(join(f.workspace, "chats", "session-1", "files"))).toEqual([
      "template.docx",
    ])
    await expect(readdir(f.artifacts)).resolves.toEqual([])
  })

  it("maps a service refusal to one fixed line without service text or token", async () => {
    const f = await fixture({
      documents: service({
        fill: async () => ({ ok: false, error: "unknown_placeholder: values: missing customer" }),
      }),
    })
    const response = await post(f, FILL)
    expect(response.status).toBe(200)
    const body = (await response.json()) as DocumentsInternalResult
    expect(body).toEqual({ ok: false, error: "unknown_placeholder: values: missing customer" })
    const text = JSON.stringify(body)
    expect(text).not.toContain(SERVICE_TOKEN)
    expect(text).not.toContain(INTERNAL_TOKEN)
    expect(await readdir(join(f.workspace, "chats", "session-1", "files"))).toEqual(["template.docx"])
  })

  it("frees the template bytes into the chat folder and stores two artifact cards", async () => {
    const f = await fixture()
    const response = await post(f, {
      ...FILL,
      name: "letter",
      values: { customer: `${SERVICE_TOKEN} should not appear in the result` },
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as DocumentsInternalResult
    expect(body.ok).toBe(true)
    if (!body.ok || !("files" in body)) throw new Error("expected a stored document")
    expect(body.filename).toBe("template-filled.docx")
    expect(body.files).toEqual(["letter.docx", "letter.pdf"])
    expect(body.fileBytes).toBe(DOCX.byteLength)
    expect(body.artifactID).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(body)).not.toContain(SERVICE_TOKEN)
    expect(JSON.stringify(body)).not.toContain(INTERNAL_TOKEN)
    expect(JSON.stringify(body)).not.toContain("base64")

    const files = await readdir(join(f.workspace, "chats", "session-1", "files"))
    expect(files).toEqual(["letter.docx", "letter.pdf", "template.docx"])
    expect(await readFile(join(f.workspace, "chats", "session-1", "files", "letter.pdf"))).toEqual(PDF)
    const cards = await readdir(f.artifacts)
    expect(cards).toHaveLength(2)
    for (const id of cards) {
      const meta = JSON.parse(await readFile(join(f.artifacts, id, "meta.json"), "utf8")) as {
        title: string
      }
      expect(meta.title).toBe("letter")
    }

    const call = f.calls[0]
    expect(call?.kind).toBe("fill")
    expect(call?.request).toMatchObject({
      template: Buffer.from("PK\x03\x04template").toString("base64"),
      name: "letter",
    })
  })

  it("stores only the PDF for a convert and returns the compact receipt", async () => {
    const f = await fixture()
    const response = await post(f, CONVERT)
    expect(response.status).toBe(200)
    const body = (await response.json()) as DocumentsInternalResult
    expect(body.ok).toBe(true)
    if (!body.ok || !("files" in body)) throw new Error("expected a stored document")
    expect(body.files).toEqual(["template.pdf"])
    expect(body.mediaType).toBe("application/pdf")
    expect(await readdir(join(f.workspace, "chats", "session-1", "files"))).toEqual([
      "template.docx",
      "template.pdf",
    ])
    expect(await readdir(f.artifacts)).toHaveLength(1)
    expect(f.calls).toEqual([{ kind: "convert", request: { document: expect.any(String), name: "document" } }])
  })
})

describe("node adapter body caps for internal routes", () => {
  it("keeps documents at the 4 MiB MCP cap and leaves the other caps intact", () => {
    expect(bodyCapForPath("/internal/documents")).toBe(DOCUMENTS_BODY_MAX_BYTES)
    expect(DOCUMENTS_BODY_MAX_BYTES).toBe(4 * 1024 * 1024)
    expect(bodyCapForPath("/api/sessions/s1/files")).toBe(104_857_600)
    expect(bodyCapForPath("/internal/artifacts")).toBeGreaterThan(MAX_BODY_BYTES)
    expect(bodyCapForPath("/internal/memory")).toBeGreaterThan(MAX_BODY_BYTES)
    expect(bodyCapForPath("/api/prompt")).toBe(MAX_BODY_BYTES)
  })

  it("gives raw pet uploads their own ceiling", () => {
    expect(bodyCapForPath("/api/pets")).toBe(64 * 1024 * 1024)
    expect(bodyCapForPath("/api/pets/pet-1/sheet")).toBe(MAX_BODY_BYTES)
    expect(bodyCapForPath("/api/pets/pet-1")).toBe(MAX_BODY_BYTES)
  })
})
