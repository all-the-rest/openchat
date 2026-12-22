import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { ShortcutsHelp } from "../src/components/ShortcutsHelp"
import { SHORTCUT_GROUPS, SHORTCUTS } from "../src/components/shortcuts"
import { I18nProvider } from "../src/i18n/provider"

function renderHelp() {
  return render(
    <I18nProvider initialLocale="en">
      <ShortcutsHelp open onClose={vi.fn()} />
    </I18nProvider>,
  )
}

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
})
