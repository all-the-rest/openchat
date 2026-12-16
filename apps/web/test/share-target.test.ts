import { describe, expect, it } from "vitest"
import { protectedFrom } from "../src/App"
import { safeRedirectPath } from "../src/pages/LoginPage"
import {
  SHARE_TEXT_LIMIT,
  SHARE_TITLE_LIMIT,
  SHARE_TOTAL_LIMIT,
  SHARE_URL_LIMIT,
  capByCodePoints,
  composeSharedText,
  parseShareTarget,
  sharedDraftFromState,
  sharedTextFromSearch,
} from "../src/pwa/share"

const points = (value: string) => [...value].length

describe("share composition (#86)", () => {
  it.each([
    ["all three parts in title/text/url order", { title: "T", text: "Body", url: "https://example.com/a" }, "T\n\nBody\n\nhttps://example.com/a"],
    ["title only", { title: "Just a title" }, "Just a title"],
    ["text only", { text: "Just text" }, "Just text"],
    ["url only", { url: "https://example.com/only" }, "https://example.com/only"],
    ["title and url, no text", { title: "T", url: "https://example.com/u" }, "T\n\nhttps://example.com/u"],
    ["text and url, no title", { text: "Body", url: "https://example.com/u" }, "Body\n\nhttps://example.com/u"],
    ["outer whitespace trimmed, inner kept", { title: "  T  ", text: "\n Body\nmore \n" }, "T\n\nBody\nmore"],
  ])("composes %s", (_label, input, expected) => {
    expect(composeSharedText(input)).toBe(expected)
  })

  it("dedupes a url already contained in the text or the title", () => {
    const url = "https://example.com/story"
    expect(composeSharedText({ text: `Read this ${url} later`, url })).toBe(
      `Read this ${url} later`,
    )
    expect(composeSharedText({ title: url, url })).toBe(url)
    // A different url is not deduped away.
    expect(composeSharedText({ text: "see https://example.com/a", url: "https://example.com/b" })).toBe(
      "see https://example.com/a\n\nhttps://example.com/b",
    )
  })

  it("dedupes a title identical to the text, but keeps a title merely contained in it", () => {
    expect(composeSharedText({ title: "Same", text: "Same" })).toBe("Same")
    expect(composeSharedText({ title: "Same", text: "Same but longer" })).toBe(
      "Same\n\nSame but longer",
    )
  })

  it("composes empty and whitespace-only shares to an empty string", () => {
    expect(composeSharedText({})).toBe("")
    expect(composeSharedText({ title: " ", text: "\n\t", url: null })).toBe("")
    expect(sharedTextFromSearch("")).toBe("")
    expect(sharedTextFromSearch("?title=%20&text=&url=")).toBe("")
    expect(sharedTextFromSearch("?other=ignored")).toBe("")
  })

  it("treats the shared url as opaque draft text, never a navigation target", () => {
    // A javascript: or malformed "url" is still just text for the textarea.
    expect(composeSharedText({ url: "javascript:alert(1)" })).toBe("javascript:alert(1)")
    expect(composeSharedText({ text: "hi", url: "not a url" })).toBe("hi\n\nnot a url")
  })

  it("caps each field by code points and the whole draft at the total bound", () => {
    const title = "t".repeat(SHARE_TITLE_LIMIT + 50)
    const text = "x".repeat(SHARE_TEXT_LIMIT + 500)
    const url = `https://example.com/${"u".repeat(SHARE_URL_LIMIT)}`
    const composed = composeSharedText({ title, text, url })
    expect(points(composed)).toBe(SHARE_TOTAL_LIMIT)
    // Title (capped) and its separator survive; the cut lands in the text.
    expect(composed.startsWith(`${"t".repeat(SHARE_TITLE_LIMIT)}\n\n`)).toBe(true)

    expect(points(composeSharedText({ text }))).toBe(SHARE_TEXT_LIMIT)
    expect(points(composeSharedText({ url }))).toBe(SHARE_URL_LIMIT)
    expect(points(composeSharedText({ title }))).toBe(SHARE_TITLE_LIMIT)
  })

  it("truncates by code point, so a surrogate pair at the boundary is never split", () => {
    const emoji = "😀" // one code point, two UTF-16 units
    const text = `${"a".repeat(SHARE_TEXT_LIMIT - 1)}${emoji}tail`
    const composed = composeSharedText({ text })
    expect(points(composed)).toBe(SHARE_TEXT_LIMIT)
    expect(composed.endsWith(emoji)).toBe(true)
    expect(capByCodePoints(`ab${emoji}cd`, 3)).toBe(`ab${emoji}`)
  })
})

describe("share query parsing (#86)", () => {
  it("reads title/text/url, decoding %XX and + like a GET form", () => {
    expect(
      sharedTextFromSearch("?title=Hello%20there&text=one+two&url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1"),
    ).toBe("Hello there\n\none two\n\nhttps://example.com/a?b=1")
  })

  it("keeps markup-looking shared text as inert text values", () => {
    const parsed = parseShareTarget("?text=%3Cscript%3Ealert(1)%3C%2Fscript%3E")
    expect(parsed.text).toBe("<script>alert(1)</script>")
    expect(sharedTextFromSearch("?text=%3Cb%3Ebold%3C%2Fb%3E")).toBe("<b>bold</b>")
  })

  it("first occurrence of a repeated param wins", () => {
    expect(parseShareTarget("?text=first&text=second").text).toBe("first")
  })

  it("accepts a search string without the leading ?", () => {
    expect(sharedTextFromSearch("text=plain")).toBe("plain")
  })
})

describe("share draft router state (#86)", () => {
  it("accepts a non-empty string draft and trims/bounds it", () => {
    expect(sharedDraftFromState({ sharedDraft: "  hello  " })).toBe("hello")
    const long = sharedDraftFromState({ sharedDraft: "x".repeat(SHARE_TOTAL_LIMIT + 100) })
    expect(long).not.toBeNull()
    expect(points(long ?? "")).toBe(SHARE_TOTAL_LIMIT)
  })

  it.each([
    ["null state", null],
    ["non-object state", "draft"],
    ["missing key", {}],
    ["non-string draft", { sharedDraft: 42 }],
    ["empty draft", { sharedDraft: "   " }],
  ])("ignores %s", (_label, state) => {
    expect(sharedDraftFromState(state)).toBeNull()
  })
})

describe("unauthenticated share round trip (#86)", () => {
  it("protectedFrom + safeRedirectPath preserve the encoded share query byte for byte", () => {
    const search =
      "?title=Hello%20there&text=one+two+%3Cb%3Ex%3C%2Fb%3E&url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c%3D2"
    const from = protectedFrom("/share", search, "")
    expect(from).toBe(`/share${search}`)
    // The encoded value map is untouched by the login validation: no
    // literal space/control/backslash survives URL encoding.
    expect(safeRedirectPath({ from })).toBe(from)
    // …and the preserved query composes to the intended draft.
    expect(sharedTextFromSearch(new URL(`http://x${from}`).search)).toBe(
      "Hello there\n\none two <b>x</b>\n\nhttps://example.com/a?b=1&c=2",
    )
  })

  it("preserves percent-encoded unicode through the same round trip", () => {
    const text = "Grüße 😀 — ünïcödë"
    const search = `?text=${encodeURIComponent(text)}`
    const from = protectedFrom("/share", search, "")
    expect(safeRedirectPath({ from })).toBe(from)
    expect(sharedTextFromSearch(search)).toBe(text)
  })

  it("preserves a hash through the same round trip", () => {
    const from = protectedFrom("/share", "?text=hi", "#frag")
    expect(safeRedirectPath({ from })).toBe("/share?text=hi#frag")
  })
})
