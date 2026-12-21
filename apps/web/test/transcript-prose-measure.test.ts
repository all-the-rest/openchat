import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/**
 * Issue #210: assistant prose is capped at the 72-character measure from
 * spec 08, while wide objects (tables, code, images, artifacts) keep the
 * thread width and scroll inside themselves. jsdom does not evaluate the
 * stylesheet, so the declarations are pinned here; the real layout is
 * measured by the mobile E2E suite.
 */

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..")
// Comments are stripped so prose words in the rationale never count as
// selectors ("tables, code, images ... keep the thread width").
const css = readFileSync(join(WEB_DIR, "src/styles/transcript.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
)

/** The selector of the rule that declares `max-width: 72ch`. */
function measureSelector(): string {
  const rule = /([^{}]+)\{[^}]*max-width:\s*72ch[^}]*\}/.exec(css)
  return rule?.[1] ?? ""
}

describe("assistant prose measure", () => {
  it("caps paragraphs, lists and blockquotes at 72ch", () => {
    const selector = measureSelector()
    expect(selector).toContain("p")
    expect(selector).toContain("ul")
    expect(selector).toContain("ol")
    expect(selector).toContain("blockquote")
  })

  it("leaves wide objects uncapped", () => {
    const selector = measureSelector()
    expect(selector).not.toMatch(/\btable\b/)
    expect(selector).not.toMatch(/\bpre\b/)
    expect(selector).not.toMatch(/\bimg\b/)
    expect(selector).not.toMatch(/\bcode\b/)
  })

  it("makes a wide table scroll inside itself", () => {
    const rule = /([^{}]*\btable\b[^{}]*)\{([^}]*)\}/.exec(css)
    expect(rule?.[1]).toContain('[data-testid^="message-"]')
    expect(rule?.[2]).toMatch(/overflow-x:\s*auto/)
    expect(rule?.[2]).toMatch(/max-width:\s*100%/)
  })
})
