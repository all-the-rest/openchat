import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ShortcutsHelp, shortcutsGroupSeat } from "../src/components/ShortcutsHelp"
import { SHORTCUT_GROUPS, SHORTCUTS } from "../src/components/shortcuts"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: record the island contract while the React host keeps all
// dialog behaviour, aria semantics and fallback copy/testids. Rust tests cover
// the Rune visuals and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{
  island: string
  props: { headingText: string; rows: [string, string][]; seat: number }
}>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: { headingText: string; rows: [string, string][]; seat: number }
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
      />
    )
  },
}))

function renderHelp(locale: "en" | "de" = "en", onClose = vi.fn()) {
  return render(
    <I18nProvider initialLocale={locale}>
      <ShortcutsHelp open onClose={onClose} />
    </I18nProvider>,
  )
}

beforeEach(() => {
  seen.length = 0
})

describe("shortcuts help (#215)", () => {
  it("renders the whole table grouped by task", () => {
    renderHelp()
    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" })
    expect(
      within(dialog)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["Navigation", "Composer", "Overlays"])

    for (const group of SHORTCUT_GROUPS) {
      const section = screen.getByTestId(`shortcuts-group-${group.id}`)
      for (const entry of SHORTCUTS.filter((item) => item.group === group.id)) {
        expect(within(section).getByTestId(`shortcut-${entry.id}`)).toBeInTheDocument()
      }
    }
    expect(within(dialog).getAllByTestId(/^shortcut-/)).toHaveLength(SHORTCUTS.length)
  })

  it("keeps every group in the table non-empty and listed in order", () => {
    const ids = SHORTCUT_GROUPS.map((group) => group.id)
    expect(new Set(SHORTCUTS.map((entry) => entry.group))).toEqual(new Set(ids))
    for (const id of ids) expect(SHORTCUTS.some((entry) => entry.group === id)).toBe(true)
  })

  it("names the keys that open the help and the shell's global bindings", () => {
    renderHelp()
    expect(screen.getByTestId("shortcut-shortcutsHelp")).toHaveTextContent("Ctrl/Cmd + /")
    expect(screen.getByTestId("shortcut-palette")).toHaveTextContent("Ctrl/Cmd + K")
    expect(screen.getByTestId("shortcut-newChat")).toHaveTextContent("Shift + N")
    expect(screen.getByTestId("shortcut-escape")).toHaveTextContent("Escape")
    expect(screen.getByTestId("shortcut-send")).toHaveTextContent("Enter")
    expect(screen.getByTestId("shortcut-newline")).toHaveTextContent("Shift + Enter")
  })

  it("computes exact single-line seats from the heading and row count", () => {
    const row: [string, string] = ["A", "Enter"]
    expect(shortcutsGroupSeat("NAVIGATION", [row])).toBe(51)
    expect(shortcutsGroupSeat("COMPOSER", [row, row])).toBe(85)
    expect(shortcutsGroupSeat("OVERLAYS", Array.from({ length: 4 }, () => row))).toBe(153)
    expect(shortcutsGroupSeat("X", Array.from({ length: 12 }, () => row))).toBe(425)
    expect(() => shortcutsGroupSeat(" ", [row])).toThrow()
    expect(() => shortcutsGroupSeat("X", [])).toThrow()
    expect(() => shortcutsGroupSeat("X", Array.from({ length: 13 }, () => row))).toThrow()
  })

  it("mounts one strict island per group with en props sized to the real rows", () => {
    renderHelp("en")
    expect(seen).toEqual([
      {
        island: "openchat-shortcuts-help-group",
        props: {
          headingText: "NAVIGATION",
          rows: [
            ["Open the command palette", "Ctrl/Cmd + K"],
            ["Start a new chat", "Shift + N"],
            ["Move through menus and lists", "Arrow keys / Home / End"],
            ["Choose the highlighted item", "Enter"],
          ],
          seat: 153,
        },
      },
      {
        island: "openchat-shortcuts-help-group",
        props: {
          headingText: "COMPOSER",
          rows: [
            ["Send the message", "Enter"],
            ["Insert a new line", "Shift + Enter"],
          ],
          seat: 85,
        },
      },
      {
        island: "openchat-shortcuts-help-group",
        props: {
          headingText: "OVERLAYS",
          rows: [
            ["Open or close this shortcut reference", "Ctrl/Cmd + /"],
            ["Close an overlay or stop editing", "Escape"],
          ],
          seat: 85,
        },
      },
    ])

    const section = screen.getByTestId("shortcuts-group-navigation")
    const wrapper = section.querySelector<HTMLDivElement>("div.relative")!
    expect(wrapper.style.height).toBe("153px")
    expect(wrapper.getAttribute("style")).toContain("--shortcuts-group-seat: 153px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')!
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(overlay.querySelector('[data-rune-island="openchat-shortcuts-help-group"]'))
      .toHaveClass("h-[var(--shortcuts-group-seat)]", "w-full")
    expect(overlay.contains(screen.getByTestId("shortcut-palette"))).toBe(false)

    const closeButton = screen.getByTestId("shortcuts-help-close")
    expect(wrapper.contains(closeButton)).toBe(false)
    expect(screen.getByRole("heading", { name: "Keyboard shortcuts" }).parentElement!.contains(wrapper))
      .toBe(false)
  })

  it("passes localized German headingText and paired rows with unchanged seats", () => {
    renderHelp("de")
    expect(seen).toEqual([
      {
        island: "openchat-shortcuts-help-group",
        props: {
          headingText: "NAVIGATION",
          rows: [
            ["Befehlspalette öffnen", "Strg/Cmd + K"],
            ["Neuen Chat starten", "Umschalt + N"],
            ["Durch Menüs und Listen bewegen", "Pfeiltasten / Pos1 / Ende"],
            ["Markierten Eintrag auswählen", "Eingabe"],
          ],
          seat: 153,
        },
      },
      {
        island: "openchat-shortcuts-help-group",
        props: {
          headingText: "EINGABE",
          rows: [
            ["Nachricht senden", "Eingabe"],
            ["Neue Zeile einfügen", "Umschalt + Eingabe"],
          ],
          seat: 85,
        },
      },
      {
        island: "openchat-shortcuts-help-group",
        props: {
          headingText: "OVERLAYS",
          rows: [
            ["Diese Tastenkürzel-Übersicht öffnen oder schließen", "Strg/Cmd + /"],
            ["Overlay schließen oder Bearbeitung beenden", "Esc"],
          ],
          seat: 85,
        },
      },
    ])
    expect(screen.getByRole("dialog", { name: "Tastenkürzel" })).toBeInTheDocument()
    expect(screen.getByTestId("shortcut-shortcutsHelp")).toHaveTextContent("Strg/Cmd + /")
  })

  it("keeps host dialog aria, focus tracking/containment/restore, close and fallback nodes", () => {
    const onClose = vi.fn()
    const { rerender, unmount } = render(
      <I18nProvider initialLocale="en">
        <ShortcutsHelp open={false} onClose={onClose} />
      </I18nProvider>,
    )
    // Focus the opener after the continuous focusin tracker is mounted.
    const opener = document.createElement("button")
    document.body.append(opener)
    opener.focus()
    rerender(
      <I18nProvider initialLocale="en">
        <ShortcutsHelp open onClose={onClose} />
      </I18nProvider>,
    )
    const close = screen.getByTestId("shortcuts-help-close")
    expect(close).toHaveFocus()
    expect(close).toHaveAttribute("aria-label", "Close keyboard shortcuts")

    fireEvent.keyDown(window, { key: "Tab" })
    expect(close).toHaveFocus()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)

    // Scrim click stays host-owned.
    const dialog = screen.getByTestId("shortcuts-help")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog).toHaveAttribute("aria-labelledby", "shortcuts-help-title")
    fireEvent.mouseDown(dialog.parentElement!, { target: dialog.parentElement! })
    expect(onClose).toHaveBeenCalledTimes(2)

    const section = screen.getByTestId("shortcuts-group-navigation")
    expect(section).toHaveAttribute("aria-labelledby", "shortcuts-group-navigation")
    const row = screen.getByTestId("shortcut-palette")
    expect(row.querySelector("dt")).toHaveTextContent("Open the command palette")
    expect(row.querySelector("dd kbd")).toHaveTextContent("Ctrl/Cmd + K")
    expect(row.querySelector("dd kbd")).toHaveClass("inline-flex", "items-center")
    expect(row.querySelector("dt")).toHaveClass("truncate")
    expect(row.querySelector("dd")).toHaveClass("shrink-0")

    rerender(
      <I18nProvider initialLocale="en">
        <ShortcutsHelp open={false} onClose={onClose} />
      </I18nProvider>,
    )
    expect(screen.queryByTestId("shortcuts-help")).toBeNull()
    expect(opener).toHaveFocus()
    unmount()
    opener.remove()
  })
})
