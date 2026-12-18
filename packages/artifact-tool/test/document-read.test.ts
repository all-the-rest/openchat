import { describe, expect, it, vi } from "vitest"
import { ARTIFACT_MAX_BYTES } from "@openchat/contracts"
import { documentReadUrl, getDocumentVersion } from "../src/bff"
import { readDocument } from "../src/document"

const deps = { bffUrl: "http://127.0.0.1:8787/", token: "test-internal-token-0123456789" }
const DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174000"
const VERSION_ID = "123e4567-e89b-12d3-a456-426614174001"
const HEAD_ID = "123e4567-e89b-12d3-a456-426614174002"
const CONTENT_ID = "a".repeat(64)

const source = {
  documentID: DOCUMENT_ID,
  versionID: VERSION_ID,
  version: 1,
  kind: "markdown",
  title: "Quarterly notes",
  contentID: CONTENT_ID,
  bytes: 7,
  mime: "text/markdown; charset=utf-8",
  content: "# hello",
  head: { versionID: HEAD_ID, version: 2 },
}

interface MockFetch {
  (input: string, init: RequestInit): Promise<Response>
  mock: { calls: Array<[string, RequestInit]> }
}

function fetchMock(response: Partial<Response> & { status: number }): MockFetch {
  return vi.fn(async () => response as Response) as unknown as MockFetch
}

function jsonResponse(status: number, body: unknown): Response {
  return { status, json: async () => body } as Response
}

describe("document read tool", () => {
  it("reads the head by default with the bearer token", async () => {
    const fetch = fetchMock(jsonResponse(200, source))
    const result = await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch })
    expect(result).toEqual({ ok: true, value: source })
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`http://127.0.0.1:8787/internal/artifacts/documents/${DOCUMENT_ID}`)
    expect(init.method).toBe("GET")
    expect(init.redirect).toBe("manual")
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${deps.token}`)
    expect(JSON.stringify(result)).not.toContain(deps.token)
  })

  it("names one version in the query", async () => {
    expect(documentReadUrl(deps.bffUrl, DOCUMENT_ID, 3)).toBe(
      `http://127.0.0.1:8787/internal/artifacts/documents/${DOCUMENT_ID}?version=3`,
    )
    const fetch = fetchMock(jsonResponse(200, { ...source, version: 3 }))
    const result = await readDocument({ documentID: DOCUMENT_ID, version: 3 }, { ...deps, fetch })
    expect(result.ok).toBe(true)
    const [url] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain("?version=3")
  })

  it("validates the input before any network call", async () => {
    const fetch = fetchMock(jsonResponse(200, source))
    for (const [input, reason] of [
      [null, "input: expected a JSON object"],
      [{}, "documentID must be a valid id"],
      [{ documentID: "not-a-uuid" }, "documentID must be a valid id"],
      [{ documentID: DOCUMENT_ID, version: 0 }, "version must be a positive integer"],
      [{ documentID: DOCUMENT_ID, version: 1.5 }, "version must be a positive integer"],
      [{ documentID: DOCUMENT_ID, version: "2" }, "version must be a positive integer"],
    ] as const) {
      expect(await readDocument(input, { ...deps, fetch })).toEqual({ ok: false, error: reason })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it("maps unknown document and version to fixed phrases", async () => {
    for (const [code, message] of [
      ["document_unknown", "not_found: the document does not exist"],
      ["version_unknown", "not_found: the version does not exist"],
    ] as const) {
      const fetch = fetchMock(jsonResponse(404, { error: { code, message: "secret source" } }))
      const result = await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch })
      expect(result).toEqual({ ok: false, error: message })
      expect(JSON.stringify(result)).not.toContain("secret")
    }
    const bare = fetchMock({ status: 404, json: async () => { throw new Error("no body") } } as unknown as Response)
    expect(await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch: bare })).toEqual({
      ok: false,
      error: "not_found: the document does not exist",
    })
  })

  it("maps the remaining statuses without echoing the BFF body", async () => {
    for (const [status, message] of [
      [401, "internal: the BFF rejected ARTIFACT_INTERNAL_TOKEN"],
      [413, "size: the stored document exceeds the BFF body limit"],
      [503, "unavailable: the BFF has no artifact storage configured"],
    ] as const) {
      const fetch = fetchMock({
        status,
        json: async () => ({ error: { message: `secret ${deps.token}` } }),
      } as Response)
      const result = await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toContain(message)
        expect(result.error).not.toContain(deps.token)
        expect(result.error).not.toContain("secret")
      }
    }
  })

  it("refuses a redirect and a malformed source body", async () => {
    const redirect = fetchMock({ status: 302 } as Response)
    expect(await getDocumentVersion({ ...deps, fetch: redirect }, DOCUMENT_ID)).toEqual({
      ok: false,
      error: "internal: the BFF redirected the read",
    })
    for (const body of [
      { ...source, head: null },
      { ...source, versionID: "not-a-version" },
      { ...source, content: 42 },
      { ...source, kind: "pdf" },
    ]) {
      const fetch = fetchMock(jsonResponse(200, body))
      expect(await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch })).toEqual({
        ok: false,
        error: "internal: the BFF answered an unexpected body",
      })
    }
  })

  it("refuses content above the shared cap", async () => {
    const fetch = fetchMock(jsonResponse(200, { ...source, content: "x".repeat(ARTIFACT_MAX_BYTES + 1) }))
    const result = await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch })
    expect(result).toEqual({
      ok: false,
      error: `size: the document exceeds ${ARTIFACT_MAX_BYTES} bytes`,
    })
  })

  it("reports an unreachable BFF without a token leak", async () => {
    const fetch = vi.fn(async () => { throw new Error(deps.token) })
    expect(await readDocument({ documentID: DOCUMENT_ID }, { ...deps, fetch })).toEqual({
      ok: false,
      error: "unreachable: the BFF did not answer; check OPENCHAT_BFF_URL",
    })
  })
})
