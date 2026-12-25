import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { Markdown } from "../src/render/Markdown"
import { ThemeProvider } from "../src/theme/provider"

// Fenced code blocks are the `openchat-code-block` Rune island; jsdom has no
// wasm, so stand in for the host and render its props as DOM text.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
  }: {
    island: string
    props: Record<string, unknown>
  }) => (
    <div data-testid="rune-surface" data-rune-island={island}>
      <span>{String(props.languageText ?? "")}</span>
      <button type="button" aria-label={String(props.copyLabel ?? "")} />
      <pre>
        <code>{String(props.code ?? "")}</code>
      </pre>
    </div>
  ),
}))

function renderMarkdown(text: string) {
  const view = render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <Markdown text={text} />
      </I18nProvider>
    </ThemeProvider>,
  )
  return view
}

const MALFORMED: Array<[string, string]> = [
  ["an unterminated fenced code block", "```ts\nconst answer = 42"],
  ["unclosed inline math", "Inline $x + 1 stays text"],
  ["invalid block math", "$$\n\\frac{1}{2\n$$"],
  ["a table with mismatched columns", "| a | b |\n| --- |\n| 1 | 2 | 3 |"],
  ["an unclosed emphasis and link", "**bold [link](https://example.com"],
  ["deeply nested brackets", `${"[".repeat(200)}x${"]".repeat(200)}`],
  ["a raw script tag", "<script>globalThis.__openchatPwned = true</script>"],
  ["a raw iframe tag", '<iframe src="https://example.com"></iframe>'],
]

describe("malformed model output", () => {
  it.each(MALFORMED)("survives %s", (_label, text) => {
    const { container } = renderMarkdown(text)

    expect(container.textContent?.length ?? 0).toBeGreaterThan(0)
    expect(container.querySelector("script")).toBeNull()
    expect(container.querySelector("iframe")).toBeNull()
    expect((globalThis as { __openchatPwned?: boolean }).__openchatPwned).toBeUndefined()
  })
})

describe("oversized blocks", () => {
  it("renders a very long single line without dropping it", () => {
    const line = "a".repeat(50_000)
    const { container } = renderMarkdown(line)

    expect(container.textContent).toContain(line)
  })

  it("renders a very long fenced block with its language label", () => {
    const code = `const value = "${"x".repeat(100_000)}"`
    renderMarkdown(`\`\`\`ts\n${code}\n\`\`\``)

    expect(screen.getByText("ts")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /copy/i })).toBeInTheDocument()
  })

  // Markdown (KaTeX + highlighting) over 500 blocks is seconds of jsdom work;
  // under a parallel full-suite run it crossed the 5 s default and reported a
  // timeout rather than a failure.
  it("renders an oversized paragraph with many blocks without throwing", { timeout: 30_000 }, () => {
    const text = Array.from({ length: 500 }, (_unused, index) => `paragraph ${index} $${index}$`).join(
      "\n\n",
    )
    const { container } = renderMarkdown(text)

    expect(container.textContent).toContain("paragraph 499")
  })
})
