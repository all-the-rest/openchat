import { describe, expect, it } from "vitest"
import { buildDocumentsRequest, callDocumentsTool, TOOL_OPS } from "../src/tool"
import type { BffOptions } from "../src/bff"

const DEPS: BffOptions = { bffUrl: "http://bff:8787", token: "internal-token" }

describe("documents tool dispatch", () => {
  it("exposes exactly the two documents tool names", () => {
    expect(Object.keys(TOOL_OPS).sort()).toEqual(["documents_convert", "documents_fill", "documents_html_to_pdf", "documents_list_assets"])
    expect(TOOL_OPS.documents_fill).toBe("fill")
    expect(TOOL_OPS.documents_convert).toBe("convert")
  })

  it("builds the internal request with op last, so arguments cannot redirect it", () => {
    expect(
      buildDocumentsRequest("documents_fill", {
        templatePath: "session-1/files/a.docx",
        values: { a: 1 },
        name: "x",
        op: "convert",
      }),
    ).toEqual({
      templatePath: "session-1/files/a.docx",
      values: { a: 1 },
      name: "x",
      op: "fill",
    })
    expect(buildDocumentsRequest("documents_convert", { templatePath: "s/files/a.docx" })).toEqual({
      templatePath: "s/files/a.docx",
      op: "convert",
    })
    expect(buildDocumentsRequest("docx_from_text", {})).toBeNull()
    expect(buildDocumentsRequest("archive_list", {})).toBeNull()
    expect(buildDocumentsRequest("unknown", {})).toBeNull()
  })

  it("refuses an unknown tool without calling the BFF", async () => {
    let called = false
    const result = await callDocumentsTool("docx_from_text", {}, {
      ...DEPS,
      fetch: async () => {
        called = true
        throw new Error("must not be called")
      },
    })
    expect(called).toBe(false)
    expect(result).toEqual({ ok: false, error: "internal: unknown documents tool docx_from_text" })
  })

  it("forwards the compact BFF result and its domain refusal", async () => {
    const receipt = { ok: true, artifactID: "a".repeat(64), files: ["out.docx"] }
    const fetch = async () => new Response(JSON.stringify(receipt), { status: 200 })
    expect(await callDocumentsTool("documents_fill", { templatePath: "s/files/a.docx" }, { ...DEPS, fetch })).toEqual({
      ok: true,
      result: receipt,
    })

    const refusal = { ok: false, error: "templatePath: use a path inside WORKSPACE_DIR/chats" }
    const refusalFetch = async () => new Response(JSON.stringify(refusal), { status: 200 })
    expect(await callDocumentsTool("documents_convert", { templatePath: "/etc/passwd" }, { ...DEPS, fetch: refusalFetch })).toEqual({
      ok: true,
      result: refusal,
    })
  })
})


it("HTML PDF writes the fixed internal operation last", () => {
  expect(buildDocumentsRequest("documents_html_to_pdf", {
    sessionID: "s", html: "<h1>Hello</h1>", op: "fill",
  })).toEqual({sessionID:"s", html:"<h1>Hello</h1>", op:"html_pdf"})
})
