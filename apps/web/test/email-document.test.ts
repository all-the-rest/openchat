import { validateDocumentContent } from "@openchat/contracts/artifacts/document"
import { describe, expect, it } from "vitest"
import {
  decodeEmailText,
  emailBodyText,
  emailCopyText,
  emailHeaderLines,
  emailMailtoHref,
  escapeEmailText,
  parseEmailDocument,
  rebuildEmailDocument,
  recipientList,
} from "../src/artifacts/emailDocument"

const EMAIL = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Weekly &amp; update</title>
<style>body { font-family: sans-serif }</style>
</head>
<body style="margin:0">
<h1>Hello</h1>
<p>First paragraph.</p>
</body>
</html>
`

const BARE = "<html><head><title>Bare</title></head><body><p>text</p></body></html>"

describe("email document fields", () => {
  it("parses the subject out of the title and the body inner HTML", () => {
    expect(parseEmailDocument(EMAIL)).toEqual({
      subject: "Weekly & update",
      body: "\n<h1>Hello</h1>\n<p>First paragraph.</p>\n",
    })
  })

  it("parses an empty subject when there is no title", () => {
    expect(parseEmailDocument("<!doctype html><html><body><p>x</p></body></html>")).toEqual({
      subject: "",
      body: "<p>x</p>",
    })
  })

  it("refuses a document without a body instead of guessing", () => {
    expect(parseEmailDocument("<!doctype html><html><head><title>x</title></head></html>")).toBeNull()
    expect(parseEmailDocument("<html><body>unclosed</html>")).toBeNull()
  })

  it("keeps a literal closing body tag inside the body text", () => {
    const source = "<html><body>a </body> b</body></html>"
    expect(parseEmailDocument(source)?.body).toBe("a </body> b")
  })

  it("rebuilds the complete document with the head and style shell unchanged", () => {
    const parsed = parseEmailDocument(EMAIL)
    expect(parsed).not.toBeNull()
    const rebuilt = rebuildEmailDocument(EMAIL, { ...parsed!, subject: "New subject", body: "<p>New body</p>" })
    expect(rebuilt).toBe(
      EMAIL.replace("Weekly &amp; update", "New subject").replace(
        "\n<h1>Hello</h1>\n<p>First paragraph.</p>\n",
        "<p>New body</p>",
      ),
    )
    expect(rebuilt.trimStart().startsWith("<!doctype html>")).toBe(true)
    expect(rebuilt).toContain("<style>body { font-family: sans-serif }</style>")
    expect(validateDocumentContent("html-email", rebuilt)).toEqual({ ok: true })
  })

  it("round-trips its own output", () => {
    const parsed = parseEmailDocument(EMAIL)!
    const rebuilt = rebuildEmailDocument(EMAIL, { ...parsed, subject: "A < B & C" })
    expect(parseEmailDocument(rebuilt)).toEqual({ ...parsed, subject: "A < B & C" })
  })

  it("escapes the subject so it cannot inject markup", () => {
    const rebuilt = rebuildEmailDocument(EMAIL, {
      subject: '</title><script>alert(1)</script>',
      body: "<p>x</p>",
    })
    expect(rebuilt).not.toContain("<script>")
    expect(rebuilt).toContain("&lt;/title&gt;")
    expect(parseEmailDocument(rebuilt)?.subject).toBe("</title><script>alert(1)</script>")
  })

  it("adds the missing doctype but keeps the rest of a bare html document", () => {
    const rebuilt = rebuildEmailDocument(BARE, { subject: "Bare", body: "<p>new</p>" })
    expect(rebuilt).toBe(
      "<!doctype html><html><head><title>Bare</title></head><body><p>new</p></body></html>",
    )
  })

  it("inserts a title into a head that has none", () => {
    const rebuilt = rebuildEmailDocument(
      "<!doctype html><html><head><style>b{}</style></head><body>x</body></html>",
      { subject: "Added", body: "y" },
    )
    expect(rebuilt).toContain("<head><title>Added</title><style>b{}</style></head>")
  })

  it("decodes and escapes the common references symmetrically", () => {
    expect(decodeEmailText("&amp; &lt; &gt; &quot; &#39; &apos;")).toBe("& < > \" ' '")
    expect(decodeEmailText(escapeEmailText("& < > \" '"))).toBe("& < > \" '")
  })

  it("ends the title at its first close, not a later one in the body", () => {
    const source =
      '<html><head><title>Sub</title></head><body><svg><title>icon</title></svg><p>x</p></body></html>'
    const fields = parseEmailDocument(source)
    expect(fields?.subject).toBe("Sub")
    expect(fields?.body).toBe("<svg><title>icon</title></svg><p>x</p>")

    const rebuilt = rebuildEmailDocument(source, { subject: "New", body: fields?.body ?? "" })
    expect(rebuilt).toContain("<title>New</title></head>")
    expect(rebuilt).toContain("<svg><title>icon</title></svg>")
    expect(parseEmailDocument(rebuilt)?.subject).toBe("New")
  })

  it("keeps entities it cannot represent instead of double-escaping them", () => {
    expect(decodeEmailText("&#8212; &foo;")).toBe("\u2014 &foo;")
    const source = "<html><head><title>A &foo; B</title></head><body><p>x</p></body></html>"
    const fields = parseEmailDocument(source)
    const rebuilt = rebuildEmailDocument(source, {
      subject: fields?.subject ?? "",
      body: "<p>y</p>",
    })
    expect(rebuilt).toContain("<title>A &foo; B</title>")
    expect(rebuilt).not.toContain("&amp;foo;")
  })
})

describe("email handover actions", () => {
  const recipients = { to: "alice@example.test, bob@example.test", cc: "carol@example.test", bcc: "" }

  it("splits recipient fields on commas and semicolons", () => {
    expect(recipientList(" a@b.test, c@d.test;e@f.test ")).toEqual([
      "a@b.test",
      "c@d.test",
      "e@f.test",
    ])
    expect(recipientList("  ")).toEqual([])
  })

  it("writes only the header lines the owner filled in", () => {
    expect(emailHeaderLines("Hello", recipients)).toEqual([
      "To: alice@example.test, bob@example.test",
      "Cc: carol@example.test",
      "Subject: Hello",
    ])
    expect(emailHeaderLines("", { to: "", cc: "", bcc: "" })).toEqual([])
  })

  it("copies the headers above the complete document", () => {
    const document = "<!doctype html><html><body>x</body></html>"
    expect(emailCopyText(document, "Hello", recipients)).toBe(
      `To: alice@example.test, bob@example.test\nCc: carol@example.test\nSubject: Hello\n\n${document}`,
    )
    expect(emailCopyText(document, "", { to: "", cc: "", bcc: "" })).toBe(document)
  })

  it("builds the mailto target with the recipients, subject and text body", () => {
    const href = emailMailtoHref("Hello & bye", recipients, "<h1>Title</h1><p>Body</p>")
    expect(href).toBe(
      "mailto:alice%40example.test%2Cbob%40example.test" +
        "?cc=carol%40example.test" +
        "&subject=Hello%20%26%20bye" +
        "&body=Title%0ABody",
    )
  })

  it("omits empty query fields from the mailto target", () => {
    expect(emailMailtoHref("", { to: "", cc: "", bcc: "" }, "")).toBe("mailto:")
  })

  it("flattens the body markup into readable text", () => {
    expect(emailBodyText("<h1>Title</h1><p>One &amp; two</p><p>Three</p>")).toBe(
      "Title\nOne & two\nThree",
    )
    expect(emailBodyText("<div>a<br>b</div>")).toBe("a\nb")
  })
})
