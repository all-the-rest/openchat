import { describe, expect, it } from "vitest"
import { ARTIFACT_MAX_BYTES } from "@openchat/contracts"
import type { ArtifactMeta } from "@openchat/contracts"
import {
  DOCUMENT_KINDS,
  DOCUMENT_REASONS,
  isDocumentID,
  isDocumentKind,
  isVersionID,
  validateDocumentContent,
} from "@openchat/contracts/artifacts/document"

const HTML_DOC = "<!doctype html><html><body>hello</body></html>"

describe("document kind guards", () => {
  it("exposes exactly the three accepted kinds", () => {
    expect(DOCUMENT_KINDS).toEqual(["html-email", "markdown", "text"])
    for (const kind of DOCUMENT_KINDS) expect(isDocumentKind(kind)).toBe(true)
  })

  it.each([
    ["empty", ""],
    ["uppercase", "MARKDOWN"],
    ["unknown", "html-MARKDOWN"],
    ["object", {}],
    ["number", 7],
  ])("rejects an unknown kind (%s)", (_label, kind) => {
    expect(isDocumentKind(kind)).toBe(false)
    expect(validateDocumentContent(kind, "hello")).toEqual({
      ok: false,
      reason: DOCUMENT_REASONS.kind,
    })
  })

  it("accepts UUID-shaped opaque ids and rejects hostile shapes", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000"
    expect(isDocumentID(id)).toBe(true)
    expect(isVersionID(id)).toBe(true)
    for (const bad of ["", "../".repeat(20), `${id}/../x`, "A".repeat(64), 42]) {
      expect(isDocumentID(bad)).toBe(false)
      expect(isVersionID(bad)).toBe(false)
    }
  })
})

describe("shared document validation", () => {
  it.each([
    ["text", "hello"],
    ["markdown", "# heading\n\nbody"],
    ["html-email", HTML_DOC],
  ])("accepts a small %s document", (kind, content) => {
    expect(validateDocumentContent(kind, content)).toEqual({ ok: true })
  })

  it.each([
    ["empty", ""],
    ["whitespace", "  \n\t "],
    ["non-string", 42],
    ["null", null],
  ])("rejects %s content for every kind", (_label, content) => {
    for (const kind of DOCUMENT_KINDS) {
      const result = validateDocumentContent(kind, content)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe(
          typeof content === "string"
            ? DOCUMENT_REASONS.empty
            : DOCUMENT_REASONS.content,
        )
      }
    }
  })

  it("requires a full document for html-email", () => {
    expect(validateDocumentContent("html-email", "<div>hello</div>")).toEqual({
      ok: false,
      reason: DOCUMENT_REASONS.htmlStart,
    })
    expect(validateDocumentContent("html-email", `<!DOCTYPE HTML>${HTML_DOC}`).ok).toBe(true)
  })

  it("allows tabs and line breaks but rejects NUL and control characters", () => {
    expect(validateDocumentContent("text", "a\nb\tc\rd")).toEqual({ ok: true })
    for (const kind of DOCUMENT_KINDS) {
      for (const character of ["\u0000", "\u0007", "\u007f"]) {
        const result = validateDocumentContent(kind, `a${character}b`)
        expect(result).toEqual({ ok: false, reason: DOCUMENT_REASONS.control })
      }
    }
  })
})

describe("per-kind restrictions", () => {
  it("keeps markdown and text source-only (no HTML marker required)", () => {
    expect(validateDocumentContent("markdown", "# Title\n\n<img src='x'>").ok).toBe(true)
    expect(validateDocumentContent("text", "<div>literal</div>").ok).toBe(true)
    // Text is inert source: URLs and scheme names in prose are not references.
    expect(validateDocumentContent("text", "See http://example.com for details").ok).toBe(true)
    expect(validateDocumentContent("text", "the javascript: scheme is discussed here").ok).toBe(true)
  })

  it.each([
    ["script", "<SCRIPT>alert(1)</SCRIPT>", DOCUMENT_REASONS.script],
    ["handler", '<a onClick="run()">x</a>', DOCUMENT_REASONS.handler],
    ["javascript", '<a href="javascript:alert(1)">x</a>', DOCUMENT_REASONS.javascript],
    ["iframe", '<iframe src="about:blank"></iframe>', DOCUMENT_REASONS.embed],
    ["object", '<object data="x"></object>', DOCUMENT_REASONS.embed],
    ["remote", "![img](https://evil.example/a.png)", DOCUMENT_REASONS.remote],
    ["protocol relative", '<img src="//evil.example/a.png">', DOCUMENT_REASONS.remote],
  ])("rejects markdown %s with a fixed reason", (_label, content, reason) => {
    expect(validateDocumentContent("markdown", content)).toEqual({ ok: false, reason })
  })

  it("allows inline style, a style block and data images for html-email", () => {
    const content =
      '<!doctype html><html><head><style>body{color:red;background:url(data:image/png;base64,AAAA)}</style></head>' +
      '<body style="margin:0"><img src="data:image/png;base64,AAAA"><p>Hi</p></body></html>'
    expect(validateDocumentContent("html-email", content)).toEqual({ ok: true })
  })

  it.each([
    ["SCRIPT", "<!doctype html><html><SCRIPT>alert(1)</SCRIPT></html>", DOCUMENT_REASONS.script],
    ["handler", '<!doctype html><html><div onClick="x()">hi</div></html>', DOCUMENT_REASONS.handler],
    ["javascript", '<!doctype html><html><a href="javascript:x()">hi</a></html>', DOCUMENT_REASONS.javascript],
    ["form", '<!doctype html><html><form><input></form></html>', DOCUMENT_REASONS.form],
    ["link", '<!doctype html><html><link rel="stylesheet" href="x.css"></html>', DOCUMENT_REASONS.link],
    ["iframe", '<!doctype html><html><iframe src="x"></iframe></html>', DOCUMENT_REASONS.embed],
    ["embed", '<!doctype html><html><embed src="x"></html>', DOCUMENT_REASONS.embed],
    ["remote url()", "<!doctype html><html><style>body{background:url(https://evil.example/x.png)}</style></html>", DOCUMENT_REASONS.remote],
    ["protocol relative", '<!doctype html><html><img src="//evil.example/x.png"></html>', DOCUMENT_REASONS.remote],
    ["encoded remote", '<!doctype html><html><img src="http&#58;//evil.example/x.png"></html>', DOCUMENT_REASONS.remote],
    ["encoded slashes", '<!doctype html><html><img src="https&#x3a;&#x2f;&#x2f;evil.example/x.png"></html>', DOCUMENT_REASONS.remote],
    ["encoded javascript", '<!doctype html><html><a href="javascript&#58;x()">hi</a></html>', DOCUMENT_REASONS.javascript],
    ["encoded scheme", '<!doctype html><html><a href="jav&#97;script:x()">hi</a></html>', DOCUMENT_REASONS.javascript],
    ["encoded remote scheme", '<!doctype html><html><img src="http&#115;://evil.example/x.png"></html>', DOCUMENT_REASONS.remote],
    ["encoded refresh", '<!doctype html><html><head><meta http-equiv="ref&#114;esh" content="0"></head></html>', DOCUMENT_REASONS.refresh],
    ["@import", '<!doctype html><html><style>@import "theme.css";</style></html>', DOCUMENT_REASONS.import],
    ["refresh meta", '<!doctype html><html><head><meta http-equiv="refresh" content="0"></head></html>', DOCUMENT_REASONS.refresh],
  ])("rejects html-email %s with a fixed reason", (_label, content, reason) => {
    expect(validateDocumentContent("html-email", content)).toEqual({ ok: false, reason })
  })
})

describe("the shared 1 MiB cap", () => {
  it("accepts exactly ARTIFACT_MAX_BYTES of UTF-8 for each kind", () => {
    const prefix = "<!doctype html><html><body>"
    const suffix = "</body></html>"
    for (const kind of DOCUMENT_KINDS) {
      const filler = kind === "html-email"
        ? prefix + "a".repeat(ARTIFACT_MAX_BYTES - prefix.length - suffix.length) + suffix
        : "a".repeat(ARTIFACT_MAX_BYTES)
      expect(new TextEncoder().encode(filler).byteLength).toBe(ARTIFACT_MAX_BYTES)
      expect(validateDocumentContent(kind, filler)).toEqual({ ok: true })
    }
  })

  it("accepts a multi-byte document ending exactly at the cap", () => {
    const emoji = "🙂".repeat(ARTIFACT_MAX_BYTES / 4)
    expect(new TextEncoder().encode(emoji).byteLength).toBe(ARTIFACT_MAX_BYTES)
    expect(validateDocumentContent("text", emoji)).toEqual({ ok: true })
  })

  it("rejects one byte above the cap, including an emoji boundary", () => {
    const tooBig = `${"🙂".repeat(ARTIFACT_MAX_BYTES / 4)}a`
    expect(validateDocumentContent("text", tooBig)).toEqual({
      ok: false,
      reason: DOCUMENT_REASONS.size,
    })
    expect(validateDocumentContent("markdown", `${"a".repeat(ARTIFACT_MAX_BYTES)}!`)).toEqual({
      ok: false,
      reason: DOCUMENT_REASONS.size,
    })
  })
})

describe("fixed error phrases", () => {
  it("never echoes a hostile fragment or the rejected kind", () => {
    const marker = "UNIQUE_ECHO_MARKER"
    const fragments = [
      validateDocumentContent(`kind-${marker}`, "hello"),
      validateDocumentContent("markdown", `<script>alert("${marker}")</script>`),
      validateDocumentContent("markdown", `https://evil.example/${marker}`),
      validateDocumentContent("html-email", `<!doctype html><html><div onClick="${marker}">x</div></html>`),
    ]
    for (const result of fragments) {
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.reason).not.toContain(marker)
    }
  })

  it("keeps a legacy ArtifactMeta literal valid without a document field", () => {
    const legacy: ArtifactMeta = {
      id: "a".repeat(64),
      title: "Legacy",
      bytes: 12,
      createdAt: "2026-01-01T00:00:00.000Z",
    }
    expect(legacy.document).toBeUndefined()
  })
})
