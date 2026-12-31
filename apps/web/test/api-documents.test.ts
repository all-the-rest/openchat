import { describe, expect, it, vi } from "vitest"
import { documentEndpoints } from "../src/api/documents"

const version = {
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  contentID: "a".repeat(64),
  version: 1,
  kind: "text",
  createdAt: "2026-12-17T12:00:00.000Z",
  sessionID: "ses_1",
  messageID: "msg_1",
  title: "Report",
  bytes: 7,
  url: "https://example.test/a",
  expiresAt: "2099-01-01T00:00:00.000Z",
}

function fetcher(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    json: async () => body,
  })) as unknown as typeof fetch
}

describe("durable document API", () => {
  it("reads session-scoped versions with a same-origin request", async () => {
    const fetchImpl = fetcher([version])
    const result = await documentEndpoints(fetchImpl).listVersions("ses 1")
    expect(result).toEqual([version])
    const [url, init] = (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } })
      .mock.calls[0] as [string, RequestInit]
    expect(url).toBe("/api/artifacts/documents?sessionID=ses+1")
    expect(init.credentials).toBe("same-origin")
  })

  it("treats a refused, malformed or failed read as no versions", async () => {
    expect(await documentEndpoints(fetcher({ error: "no" }, 401)).listVersions("ses_1")).toEqual([])
    expect(await documentEndpoints(fetcher({ versions: [version] })).listVersions("ses_1")).toEqual([])
    const failing = vi.fn(async () => { throw new Error("offline") }) as unknown as typeof fetch
    expect(await documentEndpoints(failing).listVersions("ses_1")).toEqual([])
  })
})

const DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174000"
const HEAD_ID = "123e4567-e89b-12d3-a456-426614174001"
const CURRENT_ID = "123e4567-e89b-12d3-a456-426614174002"

const draft = {
  title: "Report",
  kind: "markdown" as const,
  content: "# edited",
  documentID: DOCUMENT_ID,
  parentVersionID: HEAD_ID,
  sessionID: "ses_1",
}

function responder(status: number, body: unknown, fail = false): typeof fetch {
  return vi.fn(async () => {
    if (fail) throw new Error("offline")
    return { status, ok: status >= 200 && status < 300, json: async () => body }
  }) as unknown as typeof fetch
}

function call(fetchImpl: typeof fetch): [string, RequestInit] {
  return (fetchImpl as unknown as { mock: { calls: Array<[string, RequestInit]> } }).mock.calls[0] as [
    string,
    RequestInit,
  ]
}

describe("document save-back", () => {
  it("posts the draft and returns the created version", async () => {
    const fetchImpl = responder(201, version)
    const result = await documentEndpoints(fetchImpl).saveVersion(draft)
    expect(result).toEqual({ ok: true, version })
    const [url, init] = call(fetchImpl)
    expect(url).toBe("/api/artifacts/documents")
    expect(init.method).toBe("POST")
    expect(init.credentials).toBe("same-origin")
    expect(JSON.parse(String(init.body))).toEqual(draft)
  })

  it("keeps the structured 409 instead of discarding it", async () => {
    const record = {
      versionID: CURRENT_ID,
      documentID: DOCUMENT_ID,
      contentID: "b".repeat(64),
      version: 2,
      kind: "markdown",
      createdAt: "2026-12-17T12:00:00.000Z",
    }
    const body = {
      error: { code: "artifact_conflict", message: "Document version is stale" },
      current: record,
      parent: { ...record, versionID: HEAD_ID, version: 1 },
      parentVersionID: HEAD_ID,
    }
    const result = await documentEndpoints(responder(409, body)).saveVersion(draft)
    expect(result).toEqual({
      ok: false,
      reason: "conflict",
      conflict: {
        error: { code: "artifact_conflict", message: "Document version is stale" },
        current: record,
        parent: { ...record, versionID: HEAD_ID, version: 1 },
        parentVersionID: HEAD_ID,
      },
    })
  })

  it("maps a 400 to invalid and everything else to failed", async () => {
    expect(await documentEndpoints(responder(400, { error: {} })).saveVersion(draft)).toEqual({
      ok: false,
      reason: "invalid",
    })
    expect(await documentEndpoints(responder(503, {})).saveVersion(draft)).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(await documentEndpoints(responder(500, {}, true)).saveVersion(draft)).toEqual({
      ok: false,
      reason: "failed",
    })
    expect(await documentEndpoints(responder(409, { error: { code: "other" } })).saveVersion(draft)).toEqual({
      ok: false,
      reason: "failed",
    })
  })

  it("reads one lineage by document id and treats failure as empty", async () => {
    const fetchImpl = fetcher([version])
    expect(await documentEndpoints(fetchImpl).listDocumentVersions(DOCUMENT_ID)).toEqual([version])
    const [url] = call(fetchImpl)
    expect(url).toBe(`/api/artifacts/documents/${DOCUMENT_ID}/versions`)
    expect(await documentEndpoints(fetcher({ error: "no" }, 400)).listDocumentVersions(DOCUMENT_ID)).toEqual([])
  })
})
