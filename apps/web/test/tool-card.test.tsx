import type { ToolPart } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { ToolCard } from "../src/render/ToolCard"

const rune = vi.hoisted(() => ({
  seen: [] as Array<{ island: string; props: Record<string, unknown>; className?: string }>,
  onChange: undefined as ((detail: unknown) => void) | undefined,
}))

// jsdom has no wasm: stand in for the island host and record what it is given.
// The Rune side reads these props in `apps/web-rune/src/tool_card.rs`; its
// rendering is covered by the Rust tests, the browser mirror by the e2e specs.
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

function last(island: string) {
  const entry = rune.seen.at(-1)
  expect(entry?.island).toBe(island)
  return entry as { island: string; props: Record<string, unknown>; className?: string }
}

function seat(container: HTMLElement): number {
  const host = container.querySelector("[data-tool-card-seat]")
  return Number(host?.getAttribute("data-tool-card-seat"))
}

const basePart: ToolPart = {
  type: "tool",
  id: "tool_1",
  callID: "call_1",
  name: "read_file",
  status: "success",
  input: "src/index.ts",
  output: "export const value = 1",
  startedAt: 1000,
  endedAt: 1420,
}

function renderTool(part: ToolPart, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <ToolCard part={part} />
    </I18nProvider>,
  )
}

beforeEach(() => {
  rune.seen.length = 0
  rune.onChange = undefined
})

describe("ToolCard", () => {
  it("passes formatted strings, labels, unique panel ids and host-owned states", () => {
    const { container } = renderTool(basePart)
    const entry = last("openchat-tool-card")
    const { inputPanelId, outputPanelId } = entry.props
    expect(inputPanelId).toMatch(/^tool-input-panel-[A-Za-z0-9_-]+$/)
    expect(outputPanelId).toMatch(/^tool-output-panel-[A-Za-z0-9_-]+$/)
    expect(inputPanelId).not.toBe(outputPanelId)
    expect(entry.props).toEqual({
      name: "read_file",
      durationText: "420 ms",
      status: "success",
      statusText: "Done",
      errorTitle: null,
      errorText: null,
      errorHeight: null,
      inputText: "src/index.ts",
      inputLabel: "Input",
      inputPanelId,
      inputExpanded: false,
      inputFull: false,
      outputText: "export const value = 1",
      outputLabel: "Output",
      outputPanelId,
      outputExpanded: false,
      outputFull: false,
      showFullText: "Show full",
      showLessText: "Show less",
    })
    expect(entry.className).toBe("w-full h-[var(--tool-card-seat)]")
    expect(seat(container)).toBe(100)
  })

  it("uses the German catalogue and keeps the host-formatted duration", () => {
    renderTool(basePart, "de")
    expect(last("openchat-tool-card").props).toMatchObject({
      durationText: "420 ms",
      statusText: "Fertig",
      inputLabel: "Eingabe",
      outputLabel: "Ausgabe",
      showFullText: "Alles anzeigen",
      showLessText: "Weniger anzeigen",
    })
  })

  it("drives change intents to size the seat and ignores malformed details", () => {
    const { container } = renderTool(basePart)
    expect(seat(container)).toBe(100)

    act(() =>
      rune.onChange?.({ action: "set-expanded", payload: { section: "input", expanded: true } }),
    )
    expect(last("openchat-tool-card").props.inputExpanded).toBe(true)
    expect(seat(container)).toBe(396)

    act(() =>
      rune.onChange?.({ action: "set-expanded", payload: { section: "output", expanded: true } }),
    )
    expect(last("openchat-tool-card").props.outputExpanded).toBe(true)
    expect(seat(container)).toBe(692)

    for (const junk of [
      { action: "set-expanded", payload: { section: "input", expanded: "yes" } },
      { action: "set-expanded", payload: { section: "other", expanded: true } },
      { action: "set-expanded", payload: { section: "output", expanded: true, full: true } },
      { action: "set-full", payload: { section: "output", full: "yes" } },
      { action: "unknown", payload: { section: "output", expanded: true } },
    ]) {
      act(() => rune.onChange?.(junk))
      expect(seat(container)).toBe(692)
      expect(last("openchat-tool-card").props.outputExpanded).toBe(true)
      expect(last("openchat-tool-card").props.outputFull).toBe(false)
    }

    act(() =>
      rune.onChange?.({ action: "set-expanded", payload: { section: "input", expanded: false } }),
    )
    expect(last("openchat-tool-card").props.inputExpanded).toBe(false)
    expect(seat(container)).toBe(396)
  })

  it("passes error strings and sizes the show-full row for truncated sections", () => {
    const part: ToolPart = {
      ...basePart,
      status: "error",
      output: "x".repeat(2500),
      error: "ENOENT: no such file",
      startedAt: undefined,
      endedAt: undefined,
    }
    const { container } = renderTool(part)
    expect(last("openchat-tool-card").props).toMatchObject({
      durationText: null,
      status: "error",
      statusText: "Error",
      errorTitle: "Error",
      errorText: "ENOENT: no such file",
      errorHeight: 59,
    })
    expect(seat(container)).toBe(159)
    expect(last("openchat-tool-card").props.errorHeight).toBe(seat(container) - 34 - 66)

    act(() =>
      rune.onChange?.({ action: "set-expanded", payload: { section: "output", expanded: true } }),
    )
    expect(seat(container)).toBe(479)
    act(() =>
      rune.onChange?.({ action: "set-full", payload: { section: "output", full: true } }),
    )
    expect(last("openchat-tool-card").props.outputFull).toBe(true)
    expect(seat(container)).toBe(479)
  })

  it("passes the exact errorHeight prop for short, five-line and capped errors", () => {
    const errorOnly = (error: string): ToolPart => ({
      ...basePart,
      status: "error",
      input: undefined,
      output: undefined,
      error,
    })
    const cases: Array<[string, string, number]> = [
      ["short", "ENOENT: no such file", 59],
      [
        "five lines",
        [
          "Line 1: cannot open the requested file.",
          "Line 2: check the working directory.",
          "Line 3: the path may have moved.",
          "Line 4: no fallback was configured.",
          "Line 5: aborting the tool call.",
        ].join("\n"),
        131,
      ],
      [
        "capped",
        Array.from({ length: 20 }, (_, i) => `Line ${i}: ${"E".repeat(80)}`).join("\n"),
        137,
      ],
    ]
    for (const [label, error, expected] of cases) {
      const { container } = renderTool(errorOnly(error))
      const props = last("openchat-tool-card").props
      expect(props.errorText).toBe(error)
      expect(props.errorTitle).toBe("Error")
      expect(props.errorHeight).toBe(expected)
      // With no input/output sections the seat is header 32 + card border 2 + errorHeight.
      expect(props.errorHeight).toBe(seat(container) - 34)
    }
  })

  it("gives each card distinct sanitized panel ids and its own states", () => {
    render(
      <I18nProvider initialLocale="en">
        <ToolCard part={basePart} />
        <ToolCard part={basePart} />
      </I18nProvider>,
    )
    const cards = rune.seen.filter((entry) => entry.island === "openchat-tool-card")
    expect(cards).toHaveLength(2)
    const ids = cards.flatMap((entry) => [entry.props.inputPanelId, entry.props.outputPanelId])
    for (const id of ids) expect(id).toMatch(/^tool-(input|output)-panel-[A-Za-z0-9_-]+$/)
    expect(new Set(ids).size).toBe(4)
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

    const { container } = render(
      <I18nProvider initialLocale="en">
        <ToolCard part={basePart} />
        <LocaleSwitch />
      </I18nProvider>,
    )
    const panelId = last("openchat-tool-card").props.inputPanelId
    act(() =>
      rune.onChange?.({ action: "set-expanded", payload: { section: "input", expanded: true } }),
    )
    expect(seat(container)).toBe(396)

    fireEvent.click(screen.getByRole("button", { name: "German" }))
    await waitFor(() => expect(last("openchat-tool-card").props.statusText).toBe("Fertig"))
    expect(last("openchat-tool-card").props).toMatchObject({
      inputExpanded: true,
      inputPanelId: panelId,
      inputLabel: "Eingabe",
    })
    expect(seat(container)).toBe(396)
  })

  it("renders the island, not a React card", () => {
    renderTool(basePart)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute(
      "data-rune-island",
      "openchat-tool-card",
    )
  })
})
