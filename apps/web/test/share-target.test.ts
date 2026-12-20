import { describe, expect, it } from "vitest"
import { protectedFrom } from "../src/App"
import { safeRedirectPath } from "../src/pages/LoginPage"
import {
  SHARE_TEXT_LIMIT,
  SHARE_TITLE_LIMIT,
  SHARE_TOTAL_LIMIT,
  SHARE_TRUNCATION_MARKER,
  SHARE_URL_LIMIT,
  capByCodePoints,
  composeSharedText,
  parseShareTarget,
  shareErrorFromSearch,
  shareStashToken,
  sharedDraftFromState,
  sharedErrorFromState,
  sharedFilesFromState,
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
    // The total bound is hard and includes the truncation marker.
    expect(points(composed)).toBe(SHARE_TOTAL_LIMIT)
    expect(composed.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
    // Title (capped) and its separator survive; the cut lands in the text.
    expect(composed.startsWith(`${"t".repeat(SHARE_TITLE_LIMIT)}\n\n`)).toBe(true)

    // A field-only composition cut by its field cap ends with the single
    // marker at field-cap + 1 code points (the NotFoundPage echo style).
    const cappedText = composeSharedText({ text })
    expect(points(cappedText)).toBe(SHARE_TEXT_LIMIT + 1)
    expect(cappedText.endsWith(`x${SHARE_TRUNCATION_MARKER}`)).toBe(true)
    const cappedUrl = composeSharedText({ url })
    expect(points(cappedUrl)).toBe(SHARE_URL_LIMIT + 1)
    expect(cappedUrl.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
    const cappedTitle = composeSharedText({ title })
    expect(points(cappedTitle)).toBe(SHARE_TITLE_LIMIT + 1)
    expect(cappedTitle.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
  })

  it("marks truncation once at the total end, never per field, and leaves exact-fit fields unmarked", () => {
    // Every field over its cap: exactly one marker, at the very end.
    const title = "t".repeat(SHARE_TITLE_LIMIT + 1)
    const text = "x".repeat(SHARE_TEXT_LIMIT + 1)
    const url = `https://example.com/${"u".repeat(SHARE_URL_LIMIT)}`
    const composed = composeSharedText({ title, text, url })
    expect(composed.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
    expect(composed.split(SHARE_TRUNCATION_MARKER)).toHaveLength(2)
    // The truncated title segment itself carries no marker mid-draft.
    expect(composed.split("\n\n")[0]).toBe("t".repeat(SHARE_TITLE_LIMIT))

    // Fields exactly at their caps are not truncated: no marker.
    expect(composeSharedText({ text: "x".repeat(SHARE_TEXT_LIMIT) })).toBe(
      "x".repeat(SHARE_TEXT_LIMIT),
    )
    expect(composeSharedText({ title: "t".repeat(SHARE_TITLE_LIMIT) })).toBe(
      "t".repeat(SHARE_TITLE_LIMIT),
    )

    // Total-only truncation (no field over its cap) is marked too.
    const totalOnly = composeSharedText({
      title: "t".repeat(SHARE_TITLE_LIMIT),
      text: "x".repeat(SHARE_TEXT_LIMIT),
      url: `https://example.com/${"u".repeat(2000)}`,
    })
    expect(points(totalOnly)).toBe(SHARE_TOTAL_LIMIT)
    expect(totalOnly.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
  })

  it("drops a url still contained in the capped text, so no duplicate or marker is resurrected", () => {
    // The url exceeds its own cap but sits wholly inside the capped
    // text: dedup on the capped parts drops it, and the dropped field
    // does not count as a truncation — no marker, no duplicate.
    const url = `https://example.com/${"u".repeat(SHARE_URL_LIMIT + 100)}`
    const text = `read ${url} later`
    expect(composeSharedText({ text, url })).toBe(text)

    // A title identical to the text is dropped: the kept text alone
    // is untruncated here, so no marker despite the title length.
    const same = "s".repeat(SHARE_TITLE_LIMIT + 100)
    expect(composeSharedText({ title: same, text: same })).toBe(same)
  })

  it("keeps a url that only sat beyond the capped text, as its own block", () => {
    // Reviewer probe: text longer than its cap with the url in the
    // truncated tail. Dedup on the uncapped text used to drop the
    // url silently; decided on the capped text it is appended.
    const url = "https://example.com/story"
    const text = `${"x".repeat(SHARE_TEXT_LIMIT + 10)}${url}`
    const composed = composeSharedText({ text, url })
    expect(composed).toBe(
      `${"x".repeat(SHARE_TEXT_LIMIT)}\n\n${url}${SHARE_TRUNCATION_MARKER}`,
    )
    expect(composed).toContain(url)
  })

  it("appends a url straddling the text cap instead of losing its tail", () => {
    const url = "https://example.com/story"
    const text = `${"x".repeat(SHARE_TEXT_LIMIT - 5)}${url}`
    const composed = composeSharedText({ text, url })
    // Only the url's first 5 points survive in the capped text; the
    // full url still lands as its own block (bounded repetition of
    // that prefix, never loss), with the end marker after it.
    expect(composed).toBe(
      `${"x".repeat(SHARE_TEXT_LIMIT - 5)}${url.slice(0, 5)}\n\n${url}${SHARE_TRUNCATION_MARKER}`,
    )
  })

  it("keeps a url that only sat beyond the capped title, and dedups one inside it", () => {
    const url = "https://example.com/story"
    const title = `${"t".repeat(SHARE_TITLE_LIMIT + 10)}${url}`
    expect(composeSharedText({ title, url })).toBe(
      `${"t".repeat(SHARE_TITLE_LIMIT)}\n\n${url}${SHARE_TRUNCATION_MARKER}`,
    )
    // Within the capped title the dedup is unchanged.
    expect(composeSharedText({ title: `See ${url}`, url })).toBe(`See ${url}`)
  })

  it("truncates by code point, so a surrogate pair at the boundary is never split", () => {
    const emoji = "😀" // one code point, two UTF-16 units
    const text = `${"a".repeat(SHARE_TEXT_LIMIT - 1)}${emoji}tail`
    const composed = composeSharedText({ text })
    // The emoji survives whole at the cut; only the marker follows it.
    expect(points(composed)).toBe(SHARE_TEXT_LIMIT + 1)
    expect(composed.endsWith(`${emoji}${SHARE_TRUNCATION_MARKER}`)).toBe(true)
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

describe("malformed share query input (#86)", () => {
  // WHATWG URLSearchParams decoding never throws: a bad percent
  // escape stays literal, invalid UTF-8 bytes become U+FFFD. The
  // caps then apply to the decoded string as usual (doc49 limits).
  it.each([
    ["a non-hex percent escape", "?text=%ZZ", "%ZZ"],
    ["a non-hex percent escape inside text", "?text=a%ZZb", "a%ZZb"],
    ["an invalid UTF-8 byte", "?text=%FF", "�"],
    ["a truncated UTF-8 sequence", "?text=%C3%28", "�("],
    ["the UTF-8 encoding of a lone surrogate", "?text=%ED%A0%80", "���"],
  ])("does not throw on %s and composes the decoded form", (_label, search, expected) => {
    expect(() => sharedTextFromSearch(search)).not.toThrow()
    expect(sharedTextFromSearch(search)).toBe(expected)
  })

  it("holds the caps on a long run of invalid bytes", () => {
    const search = `?text=${"%FF".repeat(SHARE_TEXT_LIMIT + 100)}`
    expect(() => sharedTextFromSearch(search)).not.toThrow()
    const composed = sharedTextFromSearch(search)
    expect(points(composed)).toBe(SHARE_TEXT_LIMIT + 1)
    expect(composed.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
    expect([...composed.slice(0, -1)].every((point) => point === "�")).toBe(true)
  })

  it("does not throw on a lone surrogate in the decoded input", () => {
    expect(composeSharedText({ text: "\uD800tail" })).toBe("\uD800tail")
  })
})

describe("share draft router state (#86)", () => {
  it("accepts a non-empty string draft and trims/bounds it", () => {
    expect(sharedDraftFromState({ sharedDraft: "  hello  " })).toBe("hello")
    const long = sharedDraftFromState({ sharedDraft: "x".repeat(SHARE_TOTAL_LIMIT + 100) })
    expect(long).not.toBeNull()
    expect(points(long ?? "")).toBe(SHARE_TOTAL_LIMIT)
    // The defensive re-cap keeps the single trailing marker in-bound.
    expect(long?.endsWith(SHARE_TRUNCATION_MARKER)).toBe(true)
    // A legitimately composed (already bounded) draft passes through as-is.
    const composed = composeSharedText({ text: "x".repeat(SHARE_TEXT_LIMIT + 10) })
    expect(sharedDraftFromState({ sharedDraft: composed })).toBe(composed)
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

describe("POST share handoff (#105)", () => {
  it("accepts only opaque stash tokens from the URL", () => {
    const token = "A".repeat(43)
    expect(shareStashToken(`?stash=${token}`)).toBe(token)
    expect(shareStashToken("")).toBeNull()
    expect(shareStashToken("?stash=short")).toBeNull()
    expect(shareStashToken("?stash=../../etc/passwd")).toBeNull()
    expect(shareStashToken(`?stash=${"A".repeat(129)}`)).toBeNull()
    expect(shareStashToken(`?stash=${"A b".repeat(20)}`)).toBeNull()
  })

  it("maps only the BFF's known error codes", () => {
    expect(shareErrorFromSearch("?shareError=too_large")).toBe("too_large")
    expect(shareErrorFromSearch("?shareError=too_many")).toBe("too_many")
    expect(shareErrorFromSearch("?shareError=busy")).toBe("busy")
    expect(shareErrorFromSearch("?shareError=invalid")).toBe("invalid")
    expect(shareErrorFromSearch("?shareError=<script>")).toBeNull()
    expect(shareErrorFromSearch("")).toBeNull()
  })

  it("reads files and errors from router state defensively", () => {
    const file = new File(["x"], "a.txt")
    expect(sharedFilesFromState({ sharedFiles: [file, "nope", 1] })).toEqual([file])
    expect(sharedFilesFromState({ sharedFiles: "nope" })).toEqual([])
    expect(sharedFilesFromState(null)).toEqual([])
    expect(sharedErrorFromState({ sharedError: "expired" })).toBe("expired")
    expect(sharedErrorFromState({ sharedError: "failed" })).toBe("failed")
    expect(sharedErrorFromState({ sharedError: "nope" })).toBeNull()
    expect(sharedErrorFromState(undefined)).toBeNull()
  })
})
