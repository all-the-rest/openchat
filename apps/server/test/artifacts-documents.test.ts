import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ARTIFACT_MAX_BYTES, DOCUMENT_REASONS } from "@openchat/contracts"
import type { DocumentConflictResponse, DocumentVersionResponse } from "@openchat/contracts"
import { ARTIFACT_BODY_MAX_BYTES } from "../src/limits"
import { FixedWindowThrottle } from "../src/throttle"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

const HOST = "http://artifacts.example:4100"
const KEY = "test-artifact-signing-key-0123456789"
const NOW = Date.UTC(2026, 10, 18, 12, 0, 0)
const PATH = "/api/artifacts/documents"
const UNKNOWN_VERSION = "123e4567-e89b-12d3-a456-426614174000"
const dirs: string[] = []

async function documentDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-documents-route-"))
  dirs.push(dir)
  return dir
}

function env(dir: string, overrides: Record<string, string | undefined> = {}) {
  return {
    ARTIFACT_HOST_URL: HOST,
    ARTIFACT_SIGNING_KEY: KEY,
    ARTIFACTS_DIR: dir,
    ...overrides,
  }
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function post(
  server: TestServer,
  cookie: string,
  body: unknown,
  raw = false,
): Promise<Response> {
  return server.app.request(PATH, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: raw ? (body as string) : JSON.stringify(body),
  })
}

function draft(overrides: Record<string, unknown> = {}) {
  return { title: "Report", kind: "markdown", content: "# hello", ...overrides }
}

async function ready(overrides: Record<string, string | undefined> = {}) {
  const dir = await documentDir()
  const server = makeServer({ env: env(dir, overrides), artifactsNow: () => NOW })
  const cookie = await login(server)
  return { dir, server, cookie }
}

describe("document route guards", () => {
  it("requires a session for every document route", async () => {
    const server = makeServer({ env: env(await documentDir()) })
    for (const [path, method, headers] of [
      [PATH, "GET", {}],
      [PATH, "POST", { "content-type": "application/json" }],
      [`${PATH}/${"a".repeat(36)}/versions`, "GET", {}],
    ] as const) {
      expect((await server.app.request(path, { method, headers })).status).toBe(401)
    }
  })

  it("rejects a non-JSON body with 415", async () => {
    const { server, cookie } = await ready()
    const response = await server.app.request(PATH, {
      method: "POST",
      headers: { cookie, "content-type": "text/plain" },
      body: "hello",
    })
    expect(response.status).toBe(415)
    expect((await json<{ error: { code: string } }>(response)).error.code)
      .toBe("unsupported_media_type")
  })

  it("rejects an oversized envelope with 413", async () => {
    const { server, cookie } = await ready()
    const response = await post(server, cookie, "x".repeat(ARTIFACT_BODY_MAX_BYTES + 1), true)
    expect(response.status).toBe(413)
    expect((await json<{ error: { code: string } }>(response)).error.code)
      .toBe("payload_too_large")
  })

  it("rejects malformed JSON with a fixed 400", async () => {
    const { server, cookie, dir } = await ready()
    const response = await post(server, cookie, "{", true)
    expect(response.status).toBe(400)
    expect(await json(response)).toEqual({
      error: { code: "artifacts_invalid", message: "body must be a JSON object" },
    })
    expect(await readdir(dir)).toEqual([])
  })

  it("answers 503 while the artifact surface is unconfigured", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const response = await post(server, cookie, draft())
    expect(response.status).toBe(503)
    expect(await json(response)).toEqual({
      error: {
        code: "artifacts_unavailable",
        message: "Artifact storage is not configured",
      },
    })
    expect(await json(await server.app.request(PATH, { headers: { cookie } }))).toEqual([])
  })

  it("marks every document response no-store", async () => {
    const { server, cookie } = await ready()
    for (const response of [
      await server.app.request(PATH, { headers: { cookie } }),
      await post(server, cookie, draft()),
    ]) {
      expect(response.headers.get("cache-control")).toBe("no-store")
    }
  })
})

describe("document creation", () => {
  it("returns a signed URL and the immutable version record", async () => {
    const { server, cookie } = await ready()
    const response = await post(server, cookie, draft({ title: "  Report  " }))
    expect(response.status).toBe(201)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const body = await json<DocumentVersionResponse>(response)
    expect(body.title).toBe("Report")
    expect(body.kind).toBe("markdown")
    expect(body.version).toBe(1)
    expect(body.bytes).toBe(Buffer.byteLength("# hello", "utf8"))
    expect(body.parentVersionID).toBeUndefined()
    expect(body.documentID).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.versionID).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.url).toMatch(/^http:\/\/artifacts\.example:4100\/a\/[0-9a-f]{64}\?exp=/)
    expect(body.expiresAt).toBe(new Date((NOW / 1000 + 900) * 1000).toISOString())
  })

  it("rejects invalid content with a fixed phrase and writes nothing", async () => {
    const { server, cookie, dir } = await ready()
    const marker = "ECHO_MARKER_96"
    for (const body of [
      draft({ content: `<SCRIPT>alert("${marker}")</SCRIPT>` }),
      draft({ kind: `unknown-${marker}`, content: "# hello" }),
      draft({ content: "" }),
      draft({ content: `${"#".repeat(ARTIFACT_MAX_BYTES + 1)}` }),
    ]) {
      const response = await post(server, cookie, body)
      expect(response.status).toBe(400)
      const parsed = await json<{ error: { code: string; message: string } }>(response)
      expect(parsed.error.code).toBe("artifacts_invalid")
      expect(Object.values(DOCUMENT_REASONS)).toContain(parsed.error.message)
      expect(JSON.stringify(parsed)).not.toContain(marker)
    }
    expect(await readdir(dir)).toEqual([])
  })

  it("conflicts on a stale parent, then accepts a retry with the head", async () => {
    const { server, cookie } = await ready()
    const first = await json<DocumentVersionResponse>(await post(server, cookie, draft()))
    const staleResponse = await post(server, cookie, draft({
      content: "# stale",
      documentID: first.documentID,
      parentVersionID: UNKNOWN_VERSION,
    }))
    expect(staleResponse.status).toBe(409)
    const conflict = await json<DocumentConflictResponse>(staleResponse)
    expect(conflict.error).toEqual({
      code: "artifact_conflict",
      message: DOCUMENT_REASONS.conflict,
    })
    expect(conflict.current?.versionID).toBe(first.versionID)
    expect(conflict.parent).toBeNull()
    expect(conflict.parentVersionID).toBe(UNKNOWN_VERSION)

    const retry = await post(server, cookie, draft({
      content: "# second",
      documentID: first.documentID,
      parentVersionID: first.versionID,
    }))
    expect(retry.status).toBe(201)
    const second = await json<DocumentVersionResponse>(retry)
    expect(second.version).toBe(2)
    expect(second.parentVersionID).toBe(first.versionID)

    const restale = await post(server, cookie, draft({
      content: "# restale",
      documentID: first.documentID,
      parentVersionID: first.versionID,
    }))
    expect(restale.status).toBe(409)
    expect((await json<DocumentConflictResponse>(restale)).current?.versionID)
      .toBe(second.versionID)
  })

  it("only charges the throttle for accepted writes", async () => {
    const throttle = new FixedWindowThrottle({ limit: 2, windowMs: 60_000, now: () => NOW })
    const dir = await documentDir()
    const server = makeServer({
      env: env(dir),
      artifactsNow: () => NOW,
      artifactsThrottle: throttle,
    })
    const cookie = await login(server)
    expect((await post(server, cookie, draft({ content: "" }))).status).toBe(400)
    expect((await post(server, cookie, draft({ content: "" }))).status).toBe(400)
    expect((await post(server, cookie, draft({ content: "" }))).status).toBe(400)
    expect((await post(server, cookie, draft({ content: "# one" }))).status).toBe(201)
    expect((await post(server, cookie, draft({ content: "# two" }))).status).toBe(201)

    const limited = await post(server, cookie, draft({ content: "# three" }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toBe("60")
    expect((await json<{ error: { code: string } }>(limited)).error.code)
      .toBe("too_many_requests")
  })
})

describe("document reads and legacy routes", () => {
  it("lists one lineage newest first on both document read routes", async () => {
    const { server, cookie } = await ready()
    const first = await json<DocumentVersionResponse>(await post(server, cookie, draft()))
    const second = await json<DocumentVersionResponse>(await post(server, cookie, draft({
      content: "# second",
      documentID: first.documentID,
      parentVersionID: first.versionID,
    })))
    const third = await json<DocumentVersionResponse>(await post(server, cookie, draft({
      content: "# third",
      documentID: first.documentID,
      parentVersionID: second.versionID,
    })))

    const lineage = await server.app.request(`${PATH}/${first.documentID}/versions`, {
      headers: { cookie },
    })
    expect(lineage.headers.get("cache-control")).toBe("no-store")
    const versions = await json<DocumentVersionResponse[]>(lineage)
    expect(versions.map((version) => version.version)).toEqual([3, 2, 1])
    expect(versions.map((version) => version.versionID))
      .toEqual([third.versionID, second.versionID, first.versionID])

    const all = await json<DocumentVersionResponse[]>(
      await server.app.request(PATH, { headers: { cookie } }),
    )
    expect(all.map((version) => version.version)).toEqual([3, 2, 1])
  })

  it("filters the durable list by sessionID without changing the full list", async () => {
    const { server, cookie } = await ready()
    const first = await json<DocumentVersionResponse>(await post(server, cookie, draft({
      sessionID: "ses_1",
    })))
    const other = await json<DocumentVersionResponse>(await post(server, cookie, draft({
      content: "# other session",
      sessionID: "ses_2",
    })))
    const mine = await json<DocumentVersionResponse[]>(
      await server.app.request(`${PATH}?sessionID=ses_1`, { headers: { cookie } }),
    )
    expect(mine.map((version) => version.versionID)).toEqual([first.versionID])
    const all = await json<DocumentVersionResponse[]>(
      await server.app.request(PATH, { headers: { cookie } }),
    )
    expect(all.map((version) => version.versionID).sort())
      .toEqual([first.versionID, other.versionID].sort())
    const none = await json<DocumentVersionResponse[]>(
      await server.app.request(`${PATH}?sessionID=ses_3`, { headers: { cookie } }),
    )
    expect(none).toEqual([])
  })

  it("returns an empty lineage for an unknown id and 400 for a hostile one", async () => {
    const { server, cookie } = await ready()
    const unknown = await server.app.request(
      `${PATH}/${"123e4567-e89b-12d3-a456-426614174000"}/versions`,
      { headers: { cookie } },
    )
    expect(unknown.status).toBe(200)
    expect(await json(unknown)).toEqual([])
    const hostile = await server.app.request(`${PATH}/..%2F..%2Fetc/versions`, {
      headers: { cookie },
    })
    expect(hostile.status).toBe(400)
  })

  it("keeps the legacy list, get and download routes unchanged", async () => {
    const { server, cookie } = await ready()
    const version = await json<DocumentVersionResponse>(await post(server, cookie, draft()))

    const list = await json<Array<{ id: string; document?: unknown }>>(
      await server.app.request("/api/artifacts", { headers: { cookie } }),
    )
    expect(list).toHaveLength(1)
    expect(list[0]?.id).toBe(version.contentID)
    expect(list[0]?.document).toEqual({
      documentID: version.documentID,
      versionID: version.versionID,
      version: 1,
      kind: "markdown",
    })

    const single = await server.app.request(`/api/artifacts/${version.contentID}`, {
      headers: { cookie },
    })
    expect(single.status).toBe(200)
    expect((await json<{ id: string; url: string }>(single)).id).toBe(version.contentID)

    const download = await server.app.request(`/api/artifacts/${version.contentID}/download`, {
      headers: { cookie },
    })
    expect(download.status).toBe(200)
    expect(await download.text()).toBe("# hello")
    expect((await server.app.request("/api/artifacts/documents", { headers: { cookie } })).status)
      .toBe(200)
  })
})
