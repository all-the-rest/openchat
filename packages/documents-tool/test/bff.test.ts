import type { DocumentsInternalRequest } from "@openchat/contracts"
import { checkInternalPrincipal } from "@openchat/contracts/internal-principal"
import { describe, expect, it } from "vitest"
import { documentsUrl, postDocuments, statusError } from "../src/bff"
import type { FetchLike } from "../src/bff"

const TOKEN = "bff-documents-token-0123456789"
const FILL: DocumentsInternalRequest = {
  op: "fill",
  templatePath: "session-1/files/template.docx",
  values: { customer: "Ada" },
  name: "letter",
}
const RECEIPT = {
  ok: true,
  artifactID: "a".repeat(64),
  title: "letter",
  filename: "letter.docx",
  mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  bytes: 42,
  fileBytes: 24,
  files: ["letter.docx", "letter.pdf"],
}

function client(response: Response | Error): { fetch: FetchLike; calls: Array<[string, RequestInit]> } {
  const calls: Array<[string, RequestInit]> = []
  const fetch: FetchLike = async (input, init) => {
    calls.push([input, init])
    if (response instanceof Error) throw response
    return response
  }
  return { fetch, calls }
}

function options(fetch: FetchLike) {
  return { bffUrl: "http://bff:8787/", token: TOKEN, fetch }
}

describe("documents BFF URL", () => {
  it("joins the base without a double slash", () => {
    expect(documentsUrl("http://bff:8787/")).toBe("http://bff:8787/internal/documents")
    expect(documentsUrl("https://chat.example.com/bff")).toBe(
      "https://chat.example.com/bff/internal/documents",
    )
  })
})

describe("postDocuments request shape", () => {
  it("sends the exact URL, headers and body with no credentials followed", async () => {
    const { fetch, calls } = client(new Response(JSON.stringify(RECEIPT), { status: 200 }))
    const result = await postDocuments(options(fetch), FILL)
    expect(result).toEqual({ ok: true, result: RECEIPT })
    expect(calls).toHaveLength(1)

    const [url, init] = calls[0] as [string, RequestInit]
    expect(url).toBe("http://bff:8787/internal/documents")
    expect(init.method).toBe("POST")
    expect(init.redirect).toBe("manual")
    expect(init.credentials).toBe("omit")
    expect(init.headers).toEqual({
      "content-type": "application/json",
      accept: "application/json",
      authorization: `Bearer ${TOKEN}`,
    })
    expect(init.body).toBe(JSON.stringify(FILL))
    // Neither service nor workspace credentials are part of this call.
    expect(JSON.stringify(init)).not.toContain("DOCUMENTS_TOKEN")
    expect(JSON.stringify(init)).not.toContain("WORKSPACE_DIR")
  })

  it("adds the signed principal envelope for the documents scope", async () => {
    const { fetch, calls } = client(new Response(JSON.stringify(RECEIPT), { status: 200 }))
    await postDocuments({ ...options(fetch), principal: { user: "u_alice" } }, FILL)
    const headers = new Headers((calls[0] as [string, RequestInit])[1].headers)
    expect(
      checkInternalPrincipal({
        secret: TOKEN,
        scope: "documents",
        header: (name) => headers.get(name) ?? undefined,
      }),
    ).toEqual({ ok: true, principal: { user: "u_alice" } })
  })

  it("passes a domain refusal through as a compact result", async () => {
    const refusal = { ok: false, error: "templatePath: could not be read safely" }
    const { fetch } = client(new Response(JSON.stringify(refusal), { status: 200 }))
    expect(await postDocuments(options(fetch), FILL)).toEqual({ ok: true, result: refusal })
  })
})

describe("postDocuments status mapping", () => {
  it.each([
    [400, "input: the BFF rejected the documents operation"],
    [401, "internal: the BFF rejected DOCUMENTS_INTERNAL_TOKEN; the tool and the BFF must share the same value"],
    [403, "internal: the BFF rejected DOCUMENTS_INTERNAL_TOKEN; the tool and the BFF must share the same value"],
    [413, "size: the documents operation exceeds the BFF body limit"],
    [415, "internal: the BFF refused the request media type"],
    [429, "busy: the documents operation budget is exhausted; retry in a minute"],
    [503, "unavailable: the BFF has no documents service configured"],
    [500, "internal: the BFF answered 500"],
  ])("maps status %i to one fixed line", async (status, error) => {
    const { fetch } = client(new Response("oops", { status }))
    expect(await postDocuments(options(fetch), FILL)).toEqual({ ok: false, error })
    expect(statusError(status)).toBe(error)
  })

  it("refuses a redirect instead of following the token", async () => {
    const { fetch } = client(
      new Response("", { status: 302, headers: { location: "http://elsewhere.test/" } }),
    )
    expect(await postDocuments(options(fetch), FILL)).toEqual({
      ok: false,
      error: "internal: the BFF redirected the documents call",
    })
  })

  it("maps transport failures and non-JSON bodies without echoing them", async () => {
    const { fetch: failing } = client(new Error(`ECONNREFUSED ${TOKEN} to 10.0.0.5`))
    const transport = await postDocuments(options(failing), FILL)
    expect(transport).toEqual({
      ok: false,
      error: "unreachable: the BFF did not answer; check OPENCHAT_BFF_URL",
    })
    expect(JSON.stringify(transport)).not.toContain(TOKEN)

    const html = "<html><body>502 Bad Gateway secret</body></html>"
    const { fetch: htmlFetch } = client(new Response(html, { status: 200 }))
    const body = await postDocuments(options(htmlFetch), FILL)
    expect(body).toEqual({ ok: false, error: "internal: the BFF answered an unexpected body" })
    expect(JSON.stringify(body)).not.toContain("Bad Gateway")
  })
})


it("does not mistake an HTML PDF principal refusal for an invalid bearer token", async () => {
  const { fetch } = client(new Response("private details", { status: 403 }))
  expect(await postDocuments(options(fetch), {
    op: "html_pdf", sessionID: "session-1", html: "<p>Hello</p>",
  })).toEqual({ ok: false, error: "sessionID: HTML PDF requires an authenticated current chat that exists and belongs to the caller" })
})
