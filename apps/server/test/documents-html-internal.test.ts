import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { internalPrincipalHeaders } from "@openchat/contracts/internal-principal"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ArtifactStore } from "../src/artifacts-store"
import { createSession, login, makeServer } from "./helpers"

const PDF = Buffer.from(
  "JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggNDQgPj4Kc3RyZWFtCkJUIC9GMSAxMiBUZiA3MiA3MjAgVGQgKE9wZW5DaGF0IFBERikgVGogRVQKZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTE1IDAwMDAwIG4gCjAwMDAwMDAyNDEgMDAwMDAgbiAKMDAwMDAwMDMxMSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDYgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjQwNAolJUVPRgo=",
  "base64",
)
const TOKEN = "documents-token-0123456789abcdef0123456789"
const SERVICE_TOKEN = "service-token-0123456789abcdef0123456789"
const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function fixture(env: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), "openchat-html-pdf-"))
  dirs.push(root)
  const workspace = join(root, "workspace")
  const artifacts = new ArtifactStore({ dir: join(root, "artifacts") })
  const htmlPdf = vi.fn<NonNullable<DocumentsClient["htmlPdf"]>>().mockImplementation(
    async ({ name }) => ({ ok: true, value: { pdf: new Uint8Array(PDF), pdfName: `${name}.pdf` } }),
  )
  const documentsClient: DocumentsClient = {
    fill: async () => ({ ok: false, error: "unused" }),
    convert: async () => ({ ok: false, error: "unused" }),
    htmlPdf,
  }
  const server = makeServer({ env: {
    WORKSPACE_DIR: workspace, DOCUMENTS_INTERNAL_TOKEN: TOKEN,
    DOCUMENTS_TOKEN: SERVICE_TOKEN, ...env,
  }, artifactsNow: () => Date.now(), documentsClient, artifactStore: artifacts })
  const cookie = await login(server)
  const session = await createSession(server, cookie)
  const request = { op: "html_pdf", sessionID: session.id, name: "report", html: "<h1>Test</h1>" }
  function invoke(body: Record<string, unknown> = request, signed: string | null = session.id) {
    return server.app.request("/internal/documents", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}`,
        ...(signed === null ? {} : internalPrincipalHeaders(TOKEN, "documents", { user: "legacy-hans-user", ...(signed === "" ? {} : { session: signed }) })) },
      body: JSON.stringify(body),
    })
  }
  const path = `/api/sessions/${session.id}/files`
  return {
    server, cookie, session, workspace, artifacts, htmlPdf, request, invoke,
    list: () => server.app.request(path, { headers: { cookie } }),
    download: (name: string) => server.app.request(`${path}/${name}`, { headers: { cookie } }),
  }
}

describe("documents_html_to_pdf via real BFF chat file routes", () => {
  it("creates an indexed, downloadable file for a new empty chat and suffixes collisions", async () => {
    const f = await fixture()
    expect(existsSync(join(f.workspace, "chats", f.session.id, "files"))).toBe(false)
    for (const name of ["report.pdf", "report-1.pdf"]) {
      const response = await f.invoke()
      expect(response.status).toBe(200)
      const result = await response.json()
      expect(result).toMatchObject({ ok: true, filename: name, files: [name], mediaType: "application/pdf" })
      expect(JSON.stringify(result)).not.toContain(f.request.html)
      expect(JSON.stringify(result)).not.toContain(PDF.toString("base64"))
      const downloaded = await f.download(name)
      expect(downloaded.status).toBe(200)
      expect(downloaded.headers.get("content-type")).toBe("application/pdf")
      expect(downloaded.headers.get("content-disposition")).toContain("attachment")
      expect(downloaded.headers.get("x-content-type-options")).toBe("nosniff")
      expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(PDF)
    }
    const listing = await (await f.list()).json() as { files: Array<{ name: string; origin: string; sha256: string }>; quota: { usedBytes: number } }
    expect(listing.files.map((file) => file.name).sort()).toEqual(["report-1.pdf", "report.pdf"])
    for (const file of listing.files) {
      expect(file.origin).toBe("agent")
      expect(file.sha256).toBe(createHash("sha256").update(PDF).digest("hex"))
    }
    expect(listing.quota.usedBytes).toBe(PDF.length * 2)
  })
  it.each([
    [{ WORKSPACE_MAX_FILE_BYTES: String(PDF.length - 1) }, "configured file limit"],
    [{ WORKSPACE_QUOTA_PER_CHAT_BYTES: String(PDF.length - 1) }, "chat's file quota"],
    [{ WORKSPACE_QUOTA_PER_CHAT_BYTES: String(PDF.length - 1), WORKSPACE_QUOTA_TOTAL_BYTES: String(PDF.length - 1) }, "chat's file quota"],
  ])("enforces configured quotas %j", async (env, expected) => {
    const f = await fixture(env)
    const result = await (await f.invoke()).json()
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining(expected) })
    expect((await (await f.list()).json() as {files: unknown[]}).files).toEqual([])
    expect(existsSync(join(f.workspace, "chats", f.session.id, "files"))).toBe(false)
  })
  it("enforces total quota across chats and refuses a repeated name after quota is full", async () => {
    const f = await fixture({ WORKSPACE_QUOTA_PER_CHAT_BYTES: String(PDF.length), WORKSPACE_QUOTA_TOTAL_BYTES: String(PDF.length) })
    expect(await (await f.invoke()).json()).toMatchObject({ ok: true })
    expect(await (await f.invoke()).json()).toMatchObject({ ok: false, error: expect.stringContaining("chat's file quota") })
    const other = await createSession(f.server, f.cookie)
    const result = await (await f.invoke({ ...f.request, sessionID: other.id }, other.id)).json()
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("workspace file quota") })
  })
  it("rolls back both indexed bytes and physical output on artifact refusal, then reuses the name", async () => {
    const f = await fixture()
    vi.spyOn(f.artifacts, "create").mockResolvedValueOnce({ ok: false, reason: "simulated refusal" })
    expect(await (await f.invoke()).json()).toMatchObject({ ok: false })
    expect(await (await f.list()).json()).toMatchObject({ files: [], quota: { usedBytes: 0 } })
    expect(await readdir(join(f.workspace, "chats", f.session.id, "files"))).toEqual([])
    expect((await f.download("report.pdf")).status).toBe(404)
    expect(await (await f.invoke()).json()).toMatchObject({ ok: true, filename: "report.pdf" })
  })
  it("does not recreate a chat deleted while the renderer was running", async () => {
    const f = await fixture()
    f.htmlPdf.mockImplementationOnce(async ({ name }) => {
      await f.server.backend.deleteSession(f.session.id)
      return { ok: true, value: { pdf: new Uint8Array(PDF), pdfName: `${name}.pdf` } }
    })
    expect(await (await f.invoke()).json()).toMatchObject({ ok: false, error: "sessionID: unknown chat" })
    expect(existsSync(join(f.workspace, "chats", f.session.id, "files"))).toBe(false)
  })
  it("rolls back before the next concurrent same-name write", async () => {
    const f = await fixture({ WORKSPACE_QUOTA_PER_CHAT_BYTES: String(PDF.length) })
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const pending = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(f.artifacts, "create").mockImplementationOnce(async () => {
      enter()
      await pending
      return { ok: false, reason: "simulated refusal" }
    })
    const first = f.invoke()
    await entered
    const second = f.invoke()
    release()
    expect(await (await first).json()).toMatchObject({ ok: false })
    expect(await (await second).json()).toMatchObject({ ok: true, filename: "report.pdf" })
    expect(await (await f.list()).json()).toMatchObject({ files: [{ name: "report.pdf" }], quota: { usedBytes: PDF.length } })
  })
  it("rechecks existence under the store lock if the session disappears while queued", async () => {
    const f = await fixture()
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const pending = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(f.artifacts, "create").mockImplementationOnce(async () => {
      enter()
      await pending
      return { ok: false, reason: "simulated refusal" }
    })
    const first = f.invoke()
    await entered
    let rendered!: () => void
    const secondRendered = new Promise<void>((resolve) => { rendered = resolve })
    f.htmlPdf.mockImplementationOnce(async ({ name }) => {
      rendered()
      return { ok: true, value: { pdf: new Uint8Array(PDF), pdfName: `${name}.pdf` } }
    })
    const second = f.invoke()
    await secondRendered
    // Allow the operation to reach the blocked write queue before deletion.
    await new Promise<void>((resolve) => setImmediate(resolve))
    await f.server.backend.deleteSession(f.session.id)
    release()
    expect(await (await first).json()).toMatchObject({ ok: false })
    expect(await (await second).json()).toMatchObject({ ok: false, error: "sessionID: unknown chat" })
    expect(await readdir(join(f.workspace, "chats", f.session.id, "files"))).toEqual([])
  })
  it("requires an authentic signed current session which exists in the backend, even in single-owner mode", async () => {
    const f = await fixture()
    const another = await createSession(f.server, f.cookie)
    for (const signed of [null, "", another.id]) {
      expect((await f.invoke(f.request, signed)).status).toBe(403)
    }
    expect((await f.invoke({ ...f.request, sessionID: "unknown-session" }, "unknown-session")).status).toBe(403)
    expect(f.htmlPdf).not.toHaveBeenCalled()
  })
  it.each([{sessionID:"../escape"},{name:"../escape"},{html:"ä".repeat(100001)},{url:"http://example.test"}])("rejects invalid input %s", async (change) => {
    const f = await fixture()
    const result = await (await f.invoke({ ...f.request, ...change })).json()
    expect(result).toMatchObject({ ok: false })
    expect(f.htmlPdf).not.toHaveBeenCalled()
  })
})
