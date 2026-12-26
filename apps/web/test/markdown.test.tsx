import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { Markdown } from "../src/render/Markdown"
import { ThemeProvider } from "../src/theme/provider"

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async () => {
      throw new Error("broken diagram")
    }),
  },
}))

const rune = vi.hoisted(() => ({
  seen: [] as Array<{ island: string; props: Record<string, unknown> }>,
  onChange: undefined as ((detail: unknown) => void) | undefined,
}))

// The fenced code block is the `openchat-code-block` Rune island; the Rune
// side owns its rendering (apps/web-rune/src/code_block.rs).
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    onChange,
  }: {
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
  }) => {
    rune.seen.push({ island, props })
    rune.onChange = onChange
    // Minimal stand-in so the mermaid fallback's text stays queryable in jsdom;
    // the island contract itself is asserted from `rune.seen`.
    return (
      <div data-testid="rune-surface" data-rune-island={island}>
        <span>{String(props.languageText ?? "")}</span>
        <button type="button" aria-label={String(props.copyLabel ?? "")} />
        <pre>
          <code>{String(props.code ?? "")}</code>
        </pre>
      </div>
    )
  },
}))

function renderMarkdown(text: string) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <Markdown text={text} />
      </I18nProvider>
    </ThemeProvider>,
  )
}

const RICH = [
  "# Rendering test",
  "",
  "- first item",
  "- second item",
  "",
  "| Name | Value |",
  "| --- | --- |",
  "| alpha | 1 |",
  "",
  "Inline math $E = mc^2$ stays inline.",
  "",
  "```ts",
  "const answer: number = 42",
  "```",
].join("\n")

describe("Markdown renderer", () => {
  it("renders headings, lists and tables as semantic elements", () => {
    renderMarkdown(RICH)

    expect(screen.getByRole("heading", { level: 1, name: "Rendering test" })).toBeInTheDocument()
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(screen.getByRole("table")).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument()
    expect(screen.getByRole("cell", { name: "alpha" })).toBeInTheDocument()
  })

  it("renders math with KaTeX", () => {
    const { container } = renderMarkdown("Inline math $E = mc^2$ stays inline.")

    expect(container.querySelector(".katex")).not.toBeNull()
  })

  it("renders fenced code with a language label and copy action", () => {
    rune.seen.length = 0
    renderMarkdown(RICH)

    const block = rune.seen.find((entry) => entry.island === "openchat-code-block")
    expect(block).toBeDefined()
    expect(block?.props.languageText).toBe("ts")
    expect(block?.props.copyLabel).toBe("Copy code")
    expect(block?.props.wrapLabel).toBe("Toggle line wrapping")
    expect(block?.props.code).toBe("const answer: number = 42\n")
    const tokens = JSON.parse(String(block?.props.tokens)) as Array<{
      text: string
      tone: string
      start: number
      end: number
    }>
    expect(tokens.map((token) => token.text).join("")).toBe(block?.props.code)
    expect(tokens.some((token) => token.tone === "keyword")).toBe(true)
  })

  it("does not execute or inject raw HTML from the model output", () => {
    const { container } = renderMarkdown(
      'Hello <script>window.__pwned = true</script>\n\n<img src="x" onerror="window.__pwned = true" />\n\n<b>bold</b>',
    )

    expect(container.querySelector("script")).toBeNull()
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("b")).toBeNull()
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined()
  })

  it("only embeds data: image URLs and never fetches remote images", () => {
    const { container } = renderMarkdown(
      "![diagram](https://example.invalid/cat.png)\n\n![pixel](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==)",
    )

    const images = container.querySelectorAll("img")
    expect(images).toHaveLength(1)
    expect(images[0]?.getAttribute("src")).toMatch(/^data:image\/png/)
    const link = screen.getByRole("link", { name: "diagram" })
    expect(link.getAttribute("href")).toBe("https://example.invalid/cat.png")
  })

  it("falls back to the source when mermaid refuses to render", async () => {
    renderMarkdown(["```mermaid", "graph TD", "  A-->B", "```"].join("\n"))

    const fallback = await screen.findByTestId("mermaid-fallback")
    expect(fallback.textContent ?? "").toContain("graph TD")
    expect(within(fallback).getByText("mermaid", { exact: true })).toBeInTheDocument()
  })

  it("renders same-origin chat images inline but keeps //host as a link", () => {
    const { container } = renderMarkdown(
      "![shot](/api/sessions/ses_1/files/cat.png)\n\n![sneaky](//evil.test/x.png)",
    )
    const images = container.querySelectorAll("img")
    expect(images).toHaveLength(1)
    expect(images[0]?.getAttribute("src")).toBe("/api/sessions/ses_1/files/cat.png")
    expect(images[0]?.getAttribute("loading")).toBe("lazy")
    expect(images[0]?.getAttribute("decoding")).toBe("async")
    expect(screen.getByRole("link", { name: "sneaky" })).toHaveAttribute(
      "href",
      "//evil.test/x.png",
    )
  })

  it("renders a chat-file SVG as an <img> and never inlines its markup", () => {
    const { container } = renderMarkdown("![logo](/api/sessions/ses_1/files/logo.svg)")
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/sessions/ses_1/files/logo.svg",
    )
    expect(container.querySelector("svg")).toBeNull()
  })

  it("falls back to a link when an image fails to load", () => {
    const { container } = renderMarkdown("![shot](/api/sessions/ses_1/files/cat.png)")
    fireEvent.error(container.querySelector("img")!)
    expect(container.querySelector("img")).toBeNull()
    expect(screen.getByRole("link", { name: "shot" })).toHaveAttribute(
      "href",
      "/api/sessions/ses_1/files/cat.png",
    )
  })

  it("drops javascript: image sources", () => {
    const { container } = renderMarkdown("![x](javascript:alert(1))")
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("a")).toBeNull()
  })
})
