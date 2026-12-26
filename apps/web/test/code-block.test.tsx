import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { CodeBlock, codeBlockSeat } from "../src/render/CodeBlock"

const rune = vi.hoisted(() => ({
  seen: [] as Array<{ island: string; props: Record<string, unknown>; className?: string }>,
  onChange: undefined as ((detail: unknown) => void) | undefined,
}))
const clipboard = vi.hoisted(() => ({
  copyText: vi.fn(async (_text: string) => true),
}))

vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    onChange,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
    className?: string
  }) => {
    rune.seen.push({ island, props, className })
    rune.onChange = onChange
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

vi.mock("../src/lib/clipboard", () => clipboard)

function last() {
  const entry = rune.seen.at(-1)
  expect(entry?.island).toBe("openchat-code-block")
  return entry as { island: string; props: Record<string, unknown>; className?: string }
}

function renderIn(node: ReactNode) {
  return render(<I18nProvider initialLocale="en">{node}</I18nProvider>)
}

const CODE = "const answer: number = 42"

/** Mirrors the element tree rehype-highlight emits for the snippet. */
const HIGHLIGHTED: ReactNode = [
  <span key="k" className="hljs-keyword">
    const
  </span>,
  " answer",
  <span key="t" className="hljs-type">
    : number
  </span>,
  " = ",
  <span key="n" className="hljs-number">
    42
  </span>,
]

beforeEach(() => {
  rune.seen.length = 0
  rune.onChange = undefined
  clipboard.copyText.mockReset()
  clipboard.copyText.mockResolvedValue(true)
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("CodeBlock", () => {
  it("mounts the island with host-formatted strings and highlighted tokens", () => {
    renderIn(<CodeBlock code={CODE} language="ts">{HIGHLIGHTED}</CodeBlock>)

    const entry = last()
    expect(entry.props.code).toBe(CODE)
    expect(entry.props.languageText).toBe("ts")
    expect(entry.props.wrapLabel).toBe("Toggle line wrapping")
    expect(entry.props.copyLabel).toBe("Copy code")
    expect(entry.props.copiedText).toBe("Copied")
    expect(entry.props.wrapped).toBe(false)
    expect(entry.props.copied).toBe(false)
    expect(entry.className).toContain("h-[var(--code-block-seat)]")
    expect(entry.props.tokens).toBe(
      JSON.stringify([
        { text: "const", tone: "keyword", start: 0, end: 5 },
        { text: " answer", tone: "plain", start: 5, end: 12 },
        { text: ": number", tone: "type", start: 12, end: 20 },
        { text: " = ", tone: "plain", start: 20, end: 23 },
        { text: "42", tone: "number", start: 23, end: 25 },
      ]),
    )
    expect(screen.getByTestId("rune-surface")).toHaveAttribute(
      "data-rune-island",
      "openchat-code-block",
    )
  })

  it("uses the default language label and a single plain token without children", () => {
    renderIn(<CodeBlock code={CODE} />)

    const entry = last()
    expect(entry.props.languageText).toBe("Code")
    expect(entry.props.tokens).toBe(
      JSON.stringify([{ text: CODE, tone: "plain", start: 0, end: CODE.length }]),
    )
    // 32 chrome + 1 border + 24 padding + 20 line + 4 focus ring.
    expect(screen.getByTestId("rune-surface").parentElement).toHaveAttribute(
      "data-code-block-seat",
      "81",
    )
  })

  it("computes the explicit seat from line count and wrapping state", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n")
    expect(codeBlockSeat(CODE, false)).toBe(81)
    expect(codeBlockSeat(lines, false)).toBe(32 + 1 + 288 + 4)
    expect(codeBlockSeat(lines, true)).toBe(32 + 1 + 288 + 4)

    renderIn(<CodeBlock code={lines} />)
    expect(screen.getByTestId("rune-surface").parentElement).toHaveAttribute(
      "data-code-block-seat",
      "325",
    )
    expect(screen.getByTestId("rune-surface").parentElement?.getAttribute("style")).toContain(
      "--code-block-seat: 325px",
    )

    const wide = `const url = "${"x".repeat(200)}"`
    expect(codeBlockSeat(wide, false)).toBe(81)
    expect(codeBlockSeat(wide, true)).toBeGreaterThan(81)
  })

  it("follows wrap intents and copies with a 2 s copied reset", async () => {
    renderIn(<CodeBlock code={CODE} language="ts" />)
    expect(last().props.wrapped).toBe(false)

    act(() => rune.onChange?.({ action: "wrap", payload: {} }))
    expect(last().props.wrapped).toBe(true)

    await act(async () => {
      rune.onChange?.({ action: "copy", payload: {} })
      await Promise.resolve()
    })
    expect(clipboard.copyText).toHaveBeenCalledOnce()
    expect(clipboard.copyText).toHaveBeenCalledWith(CODE)
    expect(last().props.copied).toBe(true)

    act(() => vi.advanceTimersByTime(1999))
    expect(last().props.copied).toBe(true)
    act(() => vi.advanceTimersByTime(1))
    expect(last().props.copied).toBe(false)

    act(() => rune.onChange?.({ action: "wrap", payload: {} }))
    expect(last().props.wrapped).toBe(false)
  })

  it("does not set copied when the clipboard refuses the text", async () => {
    clipboard.copyText.mockResolvedValueOnce(false)
    renderIn(<CodeBlock code={CODE} />)

    await act(async () => {
      rune.onChange?.({ action: "copy", payload: {} })
      await Promise.resolve()
    })
    expect(last().props.copied).toBe(false)
  })

  it("ignores malformed or unknown change details", () => {
    renderIn(<CodeBlock code={CODE} />)
    for (const junk of [
      { action: "toggle", payload: {} },
      { action: "wrap", payload: { extra: 1 } },
      { action: "copy", payload: { wrapped: true } },
    ]) {
      act(() => rune.onChange?.(junk))
    }
    expect(last().props.wrapped).toBe(false)
    expect(last().props.copied).toBe(false)
    expect(clipboard.copyText).not.toHaveBeenCalled()
  })

  it("keeps wrapped and copied state across a locale remount", async () => {
    vi.useRealTimers()
    function LocaleSwitch() {
      const { setLocale } = useI18n()
      return (
        <button type="button" onClick={() => setLocale("de")}>
          German
        </button>
      )
    }

    renderIn(
      <>
        <CodeBlock code={CODE} language="ts" />
        <LocaleSwitch />
      </>,
    )
    act(() => rune.onChange?.({ action: "wrap", payload: {} }))
    await act(async () => {
      rune.onChange?.({ action: "copy", payload: {} })
      await Promise.resolve()
    })
    expect(last().props).toMatchObject({ wrapped: true, copied: true })

    fireEvent.click(screen.getByRole("button", { name: "German" }))
    await waitFor(() => expect(last().props.wrapLabel).toBe("Zeilenumbruch umschalten"))
    expect(last().props).toMatchObject({
      languageText: "ts",
      copyLabel: "Code kopieren",
      copiedText: "Kopiert",
      code: CODE,
      wrapped: true,
      copied: true,
    })
  })
})
