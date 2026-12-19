import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import { ARTIFACT_MAX_BYTES, EVENT } from "@openchat/contracts"
import type { ArtifactDocumentWriteReceipt, EventEnvelope } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { registerArtifactDocumentsInternalRoute } from "../src/artifacts-documents-internal"
import { ARTIFACT_BODY_MAX_BYTES } from "../src/limits"
import { makeConfig } from "./helpers"
import { FixedWindowThrottle } from "../src/throttle"

const HOST = "http://artifacts.example:4100"
const KEY = "test-artifact-signing-key-0123456789"
const TOKEN = "test-internal-document-token-0123456789"
const PATH = "/internal/artifacts/documents"
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0)
const SESSION = "ses_1"
const MESSAGE = "msg_1"
const dirs: string[] = []

async function documentDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-internal-documents-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function draft(overrides: Record<string, unknown> = {}) {
  return {
    title: "Quarterly mail",
    kind: "markdown",
    content: "# hello",
    sessionID: SESSION,
    messageID: MESSAGE,
    ...overrides,
  }
}

function harness(dir: string, options: {
  emitted?: EventEnvelope[]
  throttle?: FixedWindowThrottle
  env?: Record<string, string | undefined>
} = {}) {
  const config = makeConfig({
    ARTIFACT_HOST_URL: HOST,
    ARTIFACT_SIGNING_KEY: KEY,
    ARTIFACT_INTERNAL_TOKEN: TOKEN,
    ARTIFACTS_DIR: dir,
    ...options.env,
  })
  const app = new Hono<AppEnv>()
  registerArtifactDocumentsInternalRoute(app, {
    config,
    now: () => NOW,
    throttle: options.throttle ?? new FixedWindowThrottle({ limit: 20, windowMs: 60_000 }),
    events: options.emitted
      ? { emitForSession: (event) => options.emitted?.push(event) }
      : undefined,
  })
  return app
}

async function post(app: Hono<AppEnv>, body: unknown, options: {
  auth?: string | null
  contentType?: string
} = {}): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": options.contentType ?? "application/json",
  }
  const auth = options.auth === undefined ? `Bearer ${TOKEN}` : options.auth
  if (auth !== null) headers.authorization = auth
  return app.request(PATH, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
}

function get(
  app: Hono<AppEnv>,
  path: string,
  auth: string | null = `Bearer ${TOKEN}`,
): Promise<Response> {
  const headers: Record<string, string> = auth === null ? {} : { authorization: auth }
  return Promise.resolve(app.request(path, { headers }))
}

describe("internal document route", () => {
  it("rejects a missing or wrong bearer token without writing", async () => {
    const dir = await documentDir()
    const app = harness(dir)
    for (const auth of [null, "Bearer wrong", `Basic ${TOKEN}`, `Bearer ${TOKEN}x`]) {
      const response = await post(app, draft(), { auth })
      expect(response.status).toBe(401)
      expect((await response.json()).error.code).toBe("unauthorized")
    }
    expect(await readdir(dir)).toEqual([])
  })

  it("answers 503 when the surface or the token is unconfigured", async () => {
    const dir = await documentDir()
    for (const env of [
      { ARTIFACT_HOST_URL: undefined },
      { ARTIFACT_SIGNING_KEY: undefined },
    ]) {
      const app = harness(await documentDir(), { env })
      const response = await post(app, draft())
      expect(response.status).toBe(503)
      expect((await response.json()).error.code).toBe("artifacts_unavailable")
    }
    expect(await readdir(dir)).toEqual([])
  })

  it("requires a JSON content type and a bounded envelope", async () => {
    const app = harness(await documentDir())
    const wrongType = await post(app, draft(), { contentType: "text/plain" })
    expect(wrongType.status).toBe(415)
    const tooLarge = await post(app, "x".repeat(ARTIFACT_BODY_MAX_BYTES + 1))
    expect(tooLarge.status).toBe(413)
    const malformed = await post(app, "{")
    expect(malformed.status).toBe(400)
    expect((await malformed.json()).error.message).toBe("body must be a JSON object")
  })

  it("returns a receipt with the lineage summary and no signed URL", async () => {
    const app = harness(await documentDir())
    const response = await post(app, draft())
    expect(response.status).toBe(201)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const receipt = (await response.json()) as ArtifactDocumentWriteReceipt
    expect(receipt.artifactID).toMatch(/^[0-9a-f]{64}$/)
    expect(receipt.title).toBe("Quarterly mail")
    expect(receipt.bytes).toBeGreaterThan(0)
    expect(receipt.document).toEqual({
      documentID: expect.any(String),
      versionID: expect.any(String),
      version: 1,
      kind: "markdown",
    })
    expect(JSON.stringify(receipt)).not.toMatch(/url|expiresAt|signature/)
  })

  it("publishes exactly one artifact part event for a successful write", async () => {
    const emitted: EventEnvelope[] = []
    const app = harness(await documentDir(), { emitted })
    const response = await post(app, draft())
    expect(response.status).toBe(201)
    expect(emitted).toHaveLength(1)
    const [event] = emitted
    const receipt = (await response.json()) as ArtifactDocumentWriteReceipt
    expect(event?.type).toBe(EVENT.artifact)
    expect(event?.data).toMatchObject({
      sessionID: SESSION,
      messageID: MESSAGE,
      artifactID: receipt.artifactID,
      title: "Quarterly mail",
      document: { version: 1, kind: "markdown" },
    })
    expect(event?.data.partID).toBe(`artifact-${receipt.document.versionID}`)
    expect(JSON.stringify(event?.data)).not.toMatch(/https?:\/\//)
  })

  it("emits no event when provenance is missing", async () => {
    const emitted: EventEnvelope[] = []
    const app = harness(await documentDir(), { emitted })
    const response = await post(app, draft({ sessionID: undefined, messageID: undefined }))
    expect(response.status).toBe(201)
    expect(emitted).toEqual([])
  })

  it("rejects an invalid document with a fixed reason and no echo", async () => {
    const emitted: EventEnvelope[] = []
    const dir = await documentDir()
    const app = harness(dir, { emitted })
    const secret = "# SECRET-DOCUMENT-BODY<script>alert(1)</script>"
    const response = await post(app, draft({ content: secret }))
    expect(response.status).toBe(400)
    const body = await response.text()
    expect(body).not.toContain("SECRET-DOCUMENT-BODY")
    expect(body).not.toContain(TOKEN)
    expect(body).toContain("scripts are not allowed")
    expect(emitted).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })

  it("returns a conflict for a stale parent and emits nothing", async () => {
    const emitted: EventEnvelope[] = []
    const app = harness(await documentDir(), { emitted })
    const first = (await (await post(app, draft())).json()) as ArtifactDocumentWriteReceipt
    const stale = await post(app, draft({
      content: "# second",
      documentID: first.document.documentID,
      parentVersionID: "123e4567-e89b-12d3-a456-426614174000",
    }))
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({
      error: { code: "artifact_conflict" },
      current: { versionID: first.document.versionID, version: 1 },
      parent: null,
      parentVersionID: "123e4567-e89b-12d3-a456-426614174000",
    })
    expect(emitted).toHaveLength(1) // only the first, successful write

    const retry = (await (await post(app, draft({
      content: "# second",
      documentID: first.document.documentID,
      parentVersionID: first.document.versionID,
    }))).json()) as ArtifactDocumentWriteReceipt
    expect(retry.document.version).toBe(2)
    expect(retry.document.versionID).not.toBe(first.document.versionID)
    expect(emitted).toHaveLength(2)
    expect(emitted[1]?.data.document).toMatchObject({ version: 2 })
  })

  it("keeps a separate budget and consumes it only for accepted writes", async () => {
    const emitted: EventEnvelope[] = []
    const throttle = new FixedWindowThrottle({ limit: 1, windowMs: 60_000, now: () => NOW })
    const app = harness(await documentDir(), { emitted, throttle })
    expect((await post(app, draft({ content: "# bad<script>x</script>" }))).status).toBe(400)
    expect((await post(app, draft())).status).toBe(201)
    const limited = await post(app, draft({ content: "# third" }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toBeTruthy()
    expect(emitted).toHaveLength(1)
  })

  it("does not authenticate through the browser session cookie", async () => {
    const app = harness(await documentDir())
    const response = await post(app, draft(), { auth: null, contentType: "application/json" })
    expect(response.status).toBe(401)
  })
})

describe("internal document read route", () => {
  it("reads the head by default and a named version on request", async () => {
    const app = harness(await documentDir())
    const first = (await (await post(app, draft())).json()) as ArtifactDocumentWriteReceipt
    const second = (await (await post(app, draft({
      content: "# second",
      documentID: first.document.documentID,
      parentVersionID: first.document.versionID,
    }))).json()) as ArtifactDocumentWriteReceipt
    const path = `${PATH}/${first.document.documentID}`

    const head = await get(app, path)
    expect(head.status).toBe(200)
    expect(head.headers.get("cache-control")).toBe("no-store")
    expect(await head.json()).toMatchObject({
      documentID: first.document.documentID,
      versionID: second.document.versionID,
      version: 2,
      parentVersionID: first.document.versionID,
      kind: "markdown",
      title: "Quarterly mail",
      content: "# second",
      head: { versionID: second.document.versionID, version: 2 },
    })

    const named = await get(app, `${path}?version=1`)
    expect(named.status).toBe(200)
    expect(await named.json()).toMatchObject({
      versionID: first.document.versionID,
      version: 1,
      content: "# hello",
      head: { versionID: second.document.versionID, version: 2 },
    })
  })

  it("answers fixed 404 errors for an unknown document or version", async () => {
    const app = harness(await documentDir())
    const written = (await (await post(app, draft())).json()) as ArtifactDocumentWriteReceipt

    const unknownDocument = await get(app, `${PATH}/123e4567-e89b-12d3-a456-426614174000`)
    expect(unknownDocument.status).toBe(404)
    expect(await unknownDocument.json()).toEqual({
      error: { code: "document_unknown", message: "Document not found" },
    })

    const malformedDocument = await get(app, `${PATH}/not-a-document`)
    expect(malformedDocument.status).toBe(404)
    expect((await malformedDocument.json()).error.code).toBe("document_unknown")

    const unknownVersion = await get(app, `${PATH}/${written.document.documentID}?version=7`)
    expect(unknownVersion.status).toBe(404)
    expect(await unknownVersion.json()).toEqual({
      error: { code: "version_unknown", message: "Version not found" },
    })
  })

  it("rejects an invalid version query, a bad token and an unconfigured surface", async () => {
    const app = harness(await documentDir())
    const written = (await (await post(app, draft())).json()) as ArtifactDocumentWriteReceipt
    const path = `${PATH}/${written.document.documentID}`
    for (const query of ["0", "-1", "abc", "1.5"]) {
      expect((await get(app, `${path}?version=${query}`)).status).toBe(400)
    }
    expect((await get(app, path, `Bearer wrong`)).status).toBe(401)
    expect((await get(app, path, null)).status).toBe(401)

    const unconfigured = harness(await documentDir(), {
      env: { ARTIFACT_SIGNING_KEY: undefined },
    })
    expect((await get(unconfigured, path)).status).toBe(503)
  })

  it("refuses a stored blob above the content cap", async () => {
    const dir = await documentDir()
    const app = harness(dir)
    const bytes = Buffer.from("x".repeat(ARTIFACT_MAX_BYTES + 1))
    const contentID = createHash("sha256").update(bytes).digest("hex")
    const documentID = "123e4567-e89b-12d3-a456-426614174000"
    await mkdir(join(dir, contentID), { recursive: true })
    await writeFile(join(dir, contentID, "artifact.bin"), bytes)
    await writeFile(join(dir, contentID, "meta.json"), JSON.stringify({
      title: "Huge",
      bytes: bytes.byteLength,
      createdAt: new Date(NOW).toISOString(),
      mime: "text/plain; charset=utf-8",
    }))
    await writeFile(join(dir, contentID, "document.json"), JSON.stringify([
      {
        versionID: "123e4567-e89b-12d3-a456-426614174001",
        documentID,
        contentID,
        version: 1,
        kind: "text",
        createdAt: new Date(NOW).toISOString(),
      },
    ]))

    const response = await get(app, `${PATH}/${documentID}`)
    expect(response.status).toBe(413)
    expect((await response.json()).error.code).toBe("payload_too_large")
  })
})
