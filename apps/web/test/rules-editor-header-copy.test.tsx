import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, type ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { ApiError } from "../src/api/transport"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  RULES_EDITOR_HEADER_COPY_MAX_SEAT,
  RULES_EDITOR_HEADER_COPY_MIN_SEAT,
  RulesEditor,
  rulesEditorHeaderCopySeat,
} from "../src/settings/RulesEditor"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

const mocks = vi.hoisted(() => ({
  listRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  deleteRule: vi.fn(),
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen[harness.seen.length - 1]
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

const EN = {
  heading: "Custom rules",
  hint: "Rules decide how matching actions are handled. They never grant app or computer access, never override safety rules, and you can still make mistakes — review each rule before saving.",
  seat: 143,
}
const DE = {
  heading: "Eigene Regeln",
  hint: "Regeln bestimmen, wie übereinstimmende Aktionen behandelt werden. Sie gewähren niemals Zugriff auf Apps oder den Computer, überschreiben niemals Sicherheitsregeln, und du kannst dich trotzdem irren — prüfe jede Regel vor dem Speichern.",
  seat: 177,
}

const RULE = {
  id: "rule_1",
  actionPattern: { tool: "write_file", resource: "notes.md" },
  mode: "ask" as const,
  createdAt: 1,
  updatedAt: 1,
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderEditor(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter>
        <RulesEditor />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-rules-editor-header-copy")
}

function copyBox(name = EN.heading) {
  return screen.getByRole("heading", { name, level: 4 }).parentElement!
}

function overlay(name?: string) {
  return copyBox(name).querySelector('[aria-hidden="true"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  for (const fn of Object.values(mocks)) fn.mockReset()
  mocks.listRules.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("rules editor header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 4 + 17*r at 18 heading / 28 hint conservative columns.
    expect([...EN.heading].length).toBe(12)
    expect([...EN.hint].length).toBe(182)
    expect([...DE.heading].length).toBe(13)
    expect([...DE.hint].length).toBe(235)
    expect(rulesEditorHeaderCopySeat(EN.heading, EN.hint)).toBe(EN.seat)
    expect(rulesEditorHeaderCopySeat(DE.heading, DE.hint)).toBe(DE.seat)
    // Formula minimum = 20 + 4 + 17 = 41 pt, equal to the defensive floor.
    expect(RULES_EDITOR_HEADER_COPY_MIN_SEAT).toBe(41)
    expect(rulesEditorHeaderCopySeat("x", "y")).toBe(41)
    expect(rulesEditorHeaderCopySeat("", "")).toBe(41)
    expect(rulesEditorHeaderCopySeat("x", "x".repeat(28 * 13))).toBe(245)
    expect(rulesEditorHeaderCopySeat("x", "x".repeat(28 * 14))).toBeNull()
    expect(rulesEditorHeaderCopySeat("x".repeat(18 * 11), "y")).toBe(241)
    expect(rulesEditorHeaderCopySeat("x".repeat(18 * 12), "y")).toBeNull()
    expect(RULES_EDITOR_HEADER_COPY_MAX_SEAT).toBe(260)
  })

  it("passes strict en props and keeps the host link, live region, empty branch and form", async () => {
    const user = userEvent.setup()
    renderEditor("en")

    const frame = screen.getByTestId("rules-editor")
    expect(frame).toHaveClass("mt-4")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 4 })
    expect(heading).toHaveClass("text-sm", "font-medium", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.hint)).toHaveClass("mt-1", "text-xs", "text-muted", "break-words")

    // Only the h4 + p copy block sits inside the seated overlay.
    expect(copyBox()).toHaveClass("relative", "min-h-[var(--rules-editor-header-copy-seat)]")
    expect(copyBox().style.getPropertyValue("--rules-editor-header-copy-seat")).toBe(`${EN.seat}px`)
    expect(overlay()).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay()).toHaveClass("h-[var(--rules-editor-header-copy-seat)]")
    expect(overlay().querySelector('[data-rune-island="openchat-rules-editor-header-copy"]'))
      .toHaveClass("h-[var(--rules-editor-header-copy-seat)]", "w-full")

    const link = await screen.findByRole("link", {
      name: "Tool permissions per server live in Apps.",
    })
    expect(link).toHaveAttribute("href", "/apps")
    expect(link).toHaveClass("min-h-11")
    const status = screen.getByTestId("rules-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveClass("min-h-5")
    expect(await screen.findByText("No custom rules yet.")).toBeVisible()
    const form = screen.getByTestId("rule-save")
    for (const hostEl of [link, link.parentElement!, status, form]) {
      expect(copyBox().contains(hostEl)).toBe(false)
      expect(overlay().contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-rules-editor-header-copy",
      props: { headingText: EN.heading, hintText: EN.hint, seat: EN.seat },
    }])

    await user.click(link)
    expect(screen.getByTestId("rules-editor")).toBeVisible()
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 177 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderEditor("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, hintText: EN.hint, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 4 })).toBeVisible()
    expect(screen.getByText(DE.hint)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 4 }).parentElement!.style
      .getPropertyValue("--rules-editor-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-rules-editor-header-copy",
      props: { headingText: DE.heading, hintText: DE.hint, seat: DE.seat },
    })
  })

  it("keeps the copy island mounted across the unsupported and load-failed branches", async () => {
    mocks.listRules.mockRejectedValue(new ApiError(501, "unsupported", "unsupported"))
    renderEditor("de")
    expect(await screen.findByTestId("rules-unsupported")).toHaveTextContent(
      "Eigene Regeln sind auf diesem Host nicht verfügbar.",
    )
    expect(screen.queryByTestId("rule-save")).toBeNull()
    expect(overlay(DE.heading).contains(screen.getByTestId("rules-unsupported"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-rules-editor-header-copy",
      props: { headingText: DE.heading, hintText: DE.hint, seat: DE.seat },
    }])
  })

  it("keeps the retry button host-owned and settles focus on the host heading after success", async () => {
    const user = userEvent.setup()
    mocks.listRules
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
      .mockResolvedValue([])
    renderEditor("en")

    const retry = await screen.findByTestId("rules-retry")
    expect(retry).toHaveClass("min-h-11")
    await user.click(retry)
    await waitFor(() => expect(screen.getByTestId("rules-retry")).toHaveFocus())
    await user.click(screen.getByTestId("rules-retry"))
    expect(await screen.findByText("No custom rules yet.")).toBeVisible()
    const heading = screen.getByRole("heading", { name: EN.heading, level: 4 })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(heading).toHaveClass("outline-none")
    expect(overlay().contains(retry)).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-rules-editor-header-copy",
      props: { headingText: EN.heading, hintText: EN.hint, seat: EN.seat },
    }])
  })

  it("settles focus on the host h4 after deleting the last rule, and leaves rule rows host-owned", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValueOnce([RULE]).mockResolvedValue([])
    mocks.deleteRule.mockResolvedValue(undefined)
    renderEditor("en")
    await screen.findByTestId("rule-row")

    await user.click(screen.getByTestId("rule-delete"))
    await waitFor(() => expect(screen.getByTestId("rule-delete-cancel")).toHaveFocus())
    expect(screen.getByText("Delete this rule?")).toBeVisible()
    expect(screen.getByText(/Matching actions will no longer follow this rule/)).toBeVisible()
    expect(overlay().contains(screen.getByTestId("rule-delete-confirm"))).toBe(false)
    await user.click(screen.getByTestId("rule-delete-confirm-button"))
    expect(mocks.deleteRule).toHaveBeenCalledWith("rule_1")
    expect(await screen.findByText("No custom rules yet.")).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: EN.heading, level: 4 })).toHaveFocus(),
    )
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-rules-editor-header-copy",
      props: { headingText: EN.heading, hintText: EN.hint, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(28 * 14)
    i18n.load({ en: { "settings.rulesHint": oversized } })
    try {
      expect(rulesEditorHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderEditor("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 4 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByText("No custom rules yet.")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.rulesHint": EN.hint } })
    }
  })

  it("keeps the island untouched by rule form edits and validation", async () => {
    const user = userEvent.setup()
    renderEditor("en")
    await screen.findByText("No custom rules yet.")
    await user.click(screen.getByTestId("rule-save"))
    expect(await screen.findByText("Enter a tool name.")).toBeVisible()
    await waitFor(() => expect(screen.getByTestId("rule-tool")).toHaveFocus())
    expect(overlay().contains(screen.getByTestId("rule-tool"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-rules-editor-header-copy",
      props: { headingText: EN.heading, hintText: EN.hint, seat: EN.seat },
    }])
  })
})
