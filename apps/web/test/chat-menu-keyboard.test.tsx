import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ComponentProps } from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it } from "vitest"
import { ChatMenu } from "../src/chat/ChatMenu"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

function renderMenu(overrides: Partial<ComponentProps<typeof ChatMenu>> = {}) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ChatMenu
            title="Nav chat"
            messages={[]}
            onRename={() => Promise.resolve(true)}
            onSetPinned={() => Promise.resolve(true)}
            onArchive={() => Promise.resolve(true)}
            onDelete={() => Promise.resolve(true)}
            {...overrides}
          />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("chat menu keyboard navigation", () => {
  it("moves with arrows and Home/End with wrap-around, closes on Tab out and Escape", async () => {
    const user = userEvent.setup()
    renderMenu()
    const trigger = await screen.findByTestId("chat-menu")
    await user.click(trigger)
    const items = ["chat-rename", "chat-pin", "chat-download", "chat-archive", "chat-delete"].map((id) =>
      screen.getByTestId(id),
    )
    expect(items[0]).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(items[1]).toHaveFocus()
    await user.keyboard("{End}")
    expect(items[4]).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(items[0]).toHaveFocus()
    await user.keyboard("{ArrowUp}")
    expect(items[4]).toHaveFocus()
    await user.keyboard("{Home}")
    expect(items[0]).toHaveFocus()
    await user.keyboard("{ArrowDown}{ArrowDown}")
    expect(items[2]).toHaveFocus()

    // Tab past the last item leaves the menu and closes it.
    await user.keyboard("{End}")
    await user.tab()
    expect(screen.queryByTestId("chat-menu-panel")).toBeNull()

    // Shift+Tab past the first item closes it too.
    await user.click(trigger)
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.queryByTestId("chat-menu-panel")).toBeNull()

    await user.click(trigger)
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("chat-menu-panel")).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it("backs out one layer on Escape before closing the menu (#213)", async () => {
    const user = userEvent.setup()
    renderMenu()
    const trigger = await screen.findByTestId("chat-menu")
    await user.click(trigger)

    // Rename: Escape returns to the action list, the title stays unchanged.
    await user.click(screen.getByTestId("chat-rename"))
    expect(screen.getByTestId("chat-rename-form")).toBeInTheDocument()
    await user.keyboard("discarded title")
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("chat-rename-form")).toBeNull()
    expect(screen.getByTestId("chat-menu-panel")).toBeVisible()
    expect(screen.getByTestId("chat-rename")).toHaveFocus()

    // Delete confirmation: Escape also returns to the list.
    await user.click(screen.getByTestId("chat-delete"))
    expect(screen.getByTestId("chat-delete-confirm")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("chat-delete-confirm")).toBeNull()
    expect(screen.getByTestId("chat-menu-panel")).toBeVisible()

    // The archive dialog owns Escape: it closes only the dialog.
    await user.click(screen.getByTestId("chat-archive"))
    expect(await screen.findByTestId("chat-archive-dialog")).toBeInTheDocument()
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("chat-archive-dialog")).toBeNull()
    expect(screen.getByTestId("chat-menu-panel")).toBeVisible()

    // A second Escape from the list closes the menu and restores focus.
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("chat-menu-panel")).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it("skips a disabled Compact item mid-list (streaming state)", async () => {
    const user = userEvent.setup()
    renderMenu({ onCompact: () => {}, compactDisabled: true })
    await user.click(await screen.findByTestId("chat-menu"))

    expect(screen.getByTestId("compact-now")).toBeDisabled()
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("chat-pin")).toHaveFocus()
    // Compact sits between Pin and Download but is disabled while streaming.
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("chat-download")).toHaveFocus()
    await user.keyboard("{ArrowDown}{ArrowDown}")
    expect(screen.getByTestId("chat-delete")).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
    await user.keyboard("{End}")
    expect(screen.getByTestId("chat-delete")).toHaveFocus()
    await user.keyboard("{Home}")
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
  })

  it("skips busy-disabled items near the end of the list", async () => {
    const user = userEvent.setup()
    // A pin write that never settles keeps the menu busy, disabling pin and
    // archive (Delete stays enabled).
    renderMenu({ onSetPinned: () => new Promise<boolean>(() => {}) })
    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-pin"))

    expect(screen.getByTestId("chat-pin")).toBeDisabled()
    expect(screen.getByTestId("chat-archive")).toBeDisabled()
    const download = screen.getByTestId("chat-download")
    download.focus()

    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("chat-delete")).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
    await user.keyboard("{ArrowUp}")
    expect(screen.getByTestId("chat-delete")).toHaveFocus()
    await user.keyboard("{Home}")
    expect(screen.getByTestId("chat-rename")).toHaveFocus()
    await user.keyboard("{End}")
    expect(screen.getByTestId("chat-delete")).toHaveFocus()
  })

  it("stays on the only enabled item when every other item is disabled", async () => {
    const user = userEvent.setup()
    renderMenu({
      onRename: undefined,
      onSetPinned: undefined,
      onArchive: undefined,
      onDelete: undefined,
      onCompact: () => {},
      compactDisabled: true,
    })
    await user.click(await screen.findByTestId("chat-menu"))

    const download = screen.getByTestId("chat-download")
    expect(download).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(download).toHaveFocus()
    await user.keyboard("{ArrowUp}{End}{Home}")
    expect(download).toHaveFocus()
    expect(screen.getByTestId("chat-menu-panel")).toBeVisible()
  })
})
