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
