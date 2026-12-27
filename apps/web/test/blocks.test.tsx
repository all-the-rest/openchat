import type { ErrorPart, ReasoningPart } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { ErrorCard } from "../src/render/ErrorCard"
import { ReasoningBlock } from "../src/render/ReasoningBlock"

const rune = vi.hoisted(() => ({
  seen: [] as Array<{ island: string; props: Record<string, unknown>; className?: string }>,
  onChange: undefined as ((detail: unknown) => void) | undefined,
}))

// jsdom has no wasm: stand in for the island host and record what it is given.
// The Rune side reads these props in `apps/web-rune/src/error_card.rs` and
// `reasoning_block.rs`; its rendering is covered by the Rust tests, the browser
// mirror by the e2e specs.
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

/** The last island call, checked against the island it should be. */
function last(island: string) {
  const entry = rune.seen.at(-1)
  expect(entry?.island).toBe(island)
  return entry as { island: string; props: Record<string, unknown>; className?: string }
}

const errorPart: ErrorPart = {
  type: "error",
  id: "error_1",
  message: "The provider is overloaded.",
  code: "provider_error",
  retryable: true,
}

const reasoningPart: ReasoningPart = {
  type: "reasoning",
  id: "reason_1",
  text: "Checking the transcript before answering.",
}

function renderIn(node: ReactNode) {
  return render(<I18nProvider initialLocale="en">{node}</I18nProvider>)
}

beforeEach(() => {
  rune.seen.length = 0
  rune.onChange = undefined
})

describe("ErrorCard", () => {
  it("hands the island the message, the code line and the retry hint as strings", () => {
    renderIn(<ErrorCard part={errorPart} />)

    const entry = last("openchat-error-card")
    expect(entry.props).toEqual({
      title: "Error",
      message: "The provider is overloaded.",
      codeText: "Code: provider_error",
      retryableText: "This error can be retried.",
    })
    // The seat holds the card; the island scrolls beyond it.
    expect(entry.className).toContain("h-40")
  })

  it("passes null for absent lines and falls back to the unknown message", () => {
    renderIn(<ErrorCard part={{ type: "error", id: "error_2", message: "" }} />)

    expect(last("openchat-error-card").props).toEqual({
      title: "Error",
      message: "The request failed.",
      codeText: null,
      retryableText: null,
    })
  })

  it("uses the German catalogue", () => {
    render(
      <I18nProvider initialLocale="de">
        <ErrorCard part={errorPart} />
      </I18nProvider>,
    )
    expect(last("openchat-error-card").props).toMatchObject({
      title: "Fehler",
      codeText: "Code: provider_error",
    })
  })

  it("renders the island, not a React card", () => {
    renderIn(<ErrorCard part={errorPart} />)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute(
      "data-rune-island",
      "openchat-error-card",
    )
  })
})

describe("ReasoningBlock", () => {
  it("is expanded while streaming and collapses after completion", async () => {
    const { rerender } = renderIn(<ReasoningBlock part={reasoningPart} streaming />)

    const streaming = last("openchat-reasoning-block")
    const panelId = streaming.props.panelId
    expect(panelId).toMatch(/^reasoning-panel-[A-Za-z0-9_-]+$/)
    expect(streaming.props).toEqual({
      title: "Reasoning",
      streamingText: "Reasoning in progress",
      text: reasoningPart.text,
      streaming: true,
      expanded: true,
      panelId,
    })
    expect(streaming.className).toContain("h-[416px]")

    rerender(
      <I18nProvider initialLocale="en">
        <ReasoningBlock part={reasoningPart} streaming={false} />
      </I18nProvider>,
    )

    await waitFor(() => expect(last("openchat-reasoning-block").className).toContain("h-8"))
    expect(last("openchat-reasoning-block").props).toMatchObject({
      streaming: false,
      expanded: false,
      panelId,
    })
  })

  it("follows the island's toggle to size the seat, ignoring other details", () => {
    renderIn(<ReasoningBlock part={reasoningPart} streaming={false} />)
    expect(last("openchat-reasoning-block").className).toContain("h-8")
    expect(last("openchat-reasoning-block").props.expanded).toBe(false)

    act(() => rune.onChange?.({ action: "set-expanded", payload: { expanded: true } }))
    expect(last("openchat-reasoning-block").props.expanded).toBe(true)
    expect(last("openchat-reasoning-block").className).toContain("h-[416px]")

    act(() => rune.onChange?.({ action: "set-expanded", payload: { expanded: false } }))
    expect(last("openchat-reasoning-block").props.expanded).toBe(false)
    expect(last("openchat-reasoning-block").className).toContain("h-8")

    for (const junk of [
      { action: "set-expanded", payload: { expanded: "yes" } },
      { action: "toggle", payload: {} },
    ]) {
      act(() => rune.onChange?.(junk))
      expect(last("openchat-reasoning-block").props.expanded).toBe(false)
      expect(last("openchat-reasoning-block").className).toContain("h-8")
    }
  })

  it("gives each block a distinct sanitized panel id and its own expanded prop", () => {
    renderIn(
      <>
        <ReasoningBlock part={reasoningPart} streaming={false} />
        <ReasoningBlock part={reasoningPart} streaming />
      </>,
    )

    const blocks = rune.seen.filter((entry) => entry.island === "openchat-reasoning-block")
    expect(blocks).toHaveLength(2)
    expect(blocks.map((entry) => entry.props.expanded)).toEqual([false, true])
    const panelIds = blocks.map((entry) => entry.props.panelId)
    for (const panelId of panelIds) {
      expect(panelId).toMatch(/^reasoning-panel-[A-Za-z0-9_-]+$/)
    }
    expect(new Set(panelIds).size).toBe(2)
  })

  it("keeps the host-owned disclosure across a locale switch", async () => {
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
        <ReasoningBlock part={reasoningPart} streaming={false} />
        <LocaleSwitch />
      </>,
    )
    const panelId = last("openchat-reasoning-block").props.panelId
    act(() => rune.onChange?.({ action: "set-expanded", payload: { expanded: true } }))
    expect(last("openchat-reasoning-block").props.expanded).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "German" }))
    await waitFor(() =>
      expect(last("openchat-reasoning-block").props.title).toBe("Überlegung"),
    )
    expect(last("openchat-reasoning-block").props).toMatchObject({
      expanded: true,
      panelId,
    })
    expect(last("openchat-reasoning-block").className).toContain("h-[416px]")
  })

  it("renders the island, not a React disclosure", () => {
    renderIn(<ReasoningBlock part={reasoningPart} streaming={false} />)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute(
      "data-rune-island",
      "openchat-reasoning-block",
    )
  })
})
