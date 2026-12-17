import { describe, expect, it, vi } from "vitest"
import { documentStatusError, postDocumentVersion } from "../src/bff"
import { writeDocument } from "../src/document"

const deps = { bffUrl: "http://127.0.0.1:8787/", token: "test-internal-token-0123456789" }
const receipt = {
  artifactID: "a".repeat(64),
  title: "Report",
  bytes: 7,
  document: {
    documentID: "123e4567-e89b-12d3-a456-426614174000",
    versionID: "123e4567-e89b-12d3-a456-426614174001",
    version: 1,
    kind: "markdown",
  },
}
const input = {
  title: "Report",
  kind: "markdown",
  content: "# hello",
  sessionID: "ses_1",
  messageID: "msg_1",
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

describe("document authoring tool", () => {
  it("posts to the document route with the bearer token and returns a URL-free receipt", async () => {
    const fetch = fetchMock(jsonResponse(201, receipt))
    const result = await writeDocument(input, { ...deps, fetch })
    expect(result).toEqual({ ok: true, value: receipt })
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("http://127.0.0.1:8787/internal/artifacts/documents")
    expect(init.method).toBe("POST")
    expect(init.redirect).toBe("manual")
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${deps.token}`)
    expect(JSON.stringify(result)).not.toContain("http")
    expect(JSON.stringify(init.body)).toContain("# hello")
  })

  it("validates with the contract validator before any network call", async () => {
    const fetch = fetchMock(jsonResponse(201, receipt))
    for (const [candidate, reason] of [
      [{ ...input, content: "<script>x</script>" }, "scripts are not allowed"],
      [{ ...input, kind: "html" }, "kind must be html-email, markdown or text"],
      [{ ...input, content: "   " }, "content must not be empty"],
      [{ ...input, title: "   " }, "title must be a string"],
      [{ ...input, documentID: "not-a-uuid" }, "documentID must be a valid id"],
      [{ ...input, sessionID: 42 }, "sessionID must be a string"],
      [{ ...input, messageID: "" }, "messageID must be a string"],
      [{ ...input, documentID: 42 }, "documentID must be a valid id"],
      [{ ...input, parentVersionID: 42 }, "parentVersionID must be a valid id"],
      [{ ...input, parentVersionID: receipt.document.versionID }, "documentID must be a valid id"],
      [{ ...input, documentID: receipt.document.documentID }, "parentVersionID must be a valid id"],
    ] as const) {
      const result = await writeDocument(candidate, { ...deps, fetch })
      expect(result).toEqual({ ok: false, error: reason })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it("forwards lineage and provenance fields", async () => {
    const fetch = fetchMock(jsonResponse(201, receipt))
    await writeDocument({
      ...input,
      documentID: receipt.document.documentID,
      parentVersionID: receipt.document.versionID,
    }, { ...deps, fetch })
    const [, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toMatchObject({
      documentID: receipt.document.documentID,
      parentVersionID: receipt.document.versionID,
      sessionID: "ses_1",
      messageID: "msg_1",
    })
  })

  it("allows a silent write without provenance", async () => {
    const fetch = fetchMock(jsonResponse(201, receipt))
    const result = await writeDocument({
      title: "Report", kind: "text", content: "hello",
    }, { ...deps, fetch })
    expect(result.ok).toBe(true)
    const [, init] = fetch.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(String(init.body))).not.toHaveProperty("sessionID")
  })

  it("maps fixed statuses without echoing the BFF body or the token", async () => {
    for (const [status, message] of [
      [401, "internal: the BFF rejected ARTIFACT_INTERNAL_TOKEN"],
      [409, "conflict: the base version is stale"],
      [429, "busy: the artifact write budget is exhausted"],
      [503, "unavailable: the BFF has no artifact storage configured"],
    ] as const) {
      const fetch = fetchMock({
        status,
        json: async () => ({ error: { message: `secret ${deps.token}` } }),
      } as Response)
      const result = await writeDocument(input, { ...deps, fetch })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toContain(message)
        expect(result.error).not.toContain(deps.token)
        expect(result.error).not.toContain("secret")
      }
    }
    expect(documentStatusError(400)).toContain("validation")
  })

  it("reports the current head on a conflict without echoing document content", async () => {
    const fetch = fetchMock(jsonResponse(409, {
      error: { code: "artifact_conflict", message: "secret phrase" },
      current: {
        versionID: receipt.document.versionID,
        title: "secret title",
        content: "# secret source",
      },
      parent: null,
      parentVersionID: "stale parent",
    }))
    const result = await writeDocument({
      ...input,
      documentID: receipt.document.documentID,
      parentVersionID: receipt.document.versionID,
    }, { ...deps, fetch })
    expect(result).toEqual({
      ok: false,
      error:
        "conflict: the base version is stale; read the current version and retry at most twice; " +
        `current version is ${receipt.document.versionID}`,
    })
    expect(JSON.stringify(result)).not.toContain("secret")
    expect(JSON.stringify(result)).not.toContain(deps.token)
  })

  it("refuses a redirect and a malformed receipt", async () => {
    const redirect = fetchMock({ status: 302 } as Response)
    expect(await postDocumentVersion({ ...deps, fetch: redirect }, {
      ...input, kind: "markdown" as const,
    })).toEqual({
      ok: false,
      error: "internal: the BFF redirected the write",
    })
    const malformed = fetchMock(jsonResponse(201, { artifactID: "a".repeat(64) }))
    const result = await writeDocument(input, { ...deps, fetch: malformed })
    expect(result).toEqual({ ok: false, error: "internal: the BFF answered an unexpected body" })
  })

  it("reports an unreachable BFF without a token leak", async () => {
    const fetch = vi.fn(async () => { throw new Error(deps.token) })
    const result = await writeDocument(input, { ...deps, fetch })
    expect(result).toEqual({
      ok: false,
      error: "unreachable: the BFF did not answer; check OPENCHAT_BFF_URL",
    })
  })
})
