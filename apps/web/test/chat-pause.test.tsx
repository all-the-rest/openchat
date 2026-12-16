import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState, type ComponentProps } from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { ChatMenu } from "../src/chat/ChatMenu"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

function renderMenu(overrides: Partial<ComponentProps<typeof ChatMenu>> = {}) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ChatMenu
            title="Pause chat"
            messages={[]}
            onRename={() => Promise.resolve(true)}
            onDelete={() => Promise.resolve(true)}
            onSetPaused={() => Promise.resolve(true)}
            {...overrides}
          />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("chat pause/resume (#73)", () => {
  it("pauses only after a confirmation that states the verified semantics", async () => {
    const user = userEvent.setup()
    const onSetPaused = vi.fn(() => Promise.resolve(true))
    renderMenu({ onSetPaused })
    await user.click(await screen.findByTestId("chat-menu"))

    await user.click(screen.getByTestId("chat-pause"))
    const panel = screen.getByTestId("chat-pause-confirm")
    expect(panel).toHaveTextContent("Pause this chat?")
    expect(panel).toHaveTextContent(
      "Pausing stops this chat's current run and prevents new messages until you resume it.",
    )
    expect(panel).toHaveTextContent(
      "Subagent chats it delegated and scheduled tasks keep running.",
    )
    expect(onSetPaused).not.toHaveBeenCalled()

    await user.click(screen.getByTestId("chat-pause-confirm-button"))
    expect(onSetPaused).toHaveBeenCalledWith(true)
    expect(await screen.findByTestId("chat-menu-status")).toHaveTextContent("Chat paused.")
    await waitFor(() => expect(screen.getByTestId("chat-menu")).toHaveFocus())
  })

  it("returns focus to the Pause item when the confirm is cancelled", async () => {
    const user = userEvent.setup()
    renderMenu()
    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-pause"))
    await waitFor(() => expect(screen.getByTestId("chat-pause-cancel")).toHaveFocus())
    await user.click(screen.getByTestId("chat-pause-cancel"))
    expect(screen.queryByTestId("chat-pause-confirm")).toBeNull()
    await waitFor(() => expect(screen.getByTestId("chat-pause")).toHaveFocus())
  })

  it("offers resume without a confirmation while paused", async () => {
    const user = userEvent.setup()
    const onSetPaused = vi.fn(() => Promise.resolve(true))
    renderMenu({ paused: true, onSetPaused })
    await user.click(await screen.findByTestId("chat-menu"))

    expect(screen.queryByTestId("chat-pause")).toBeNull()
    await user.click(screen.getByTestId("chat-resume"))
    expect(onSetPaused).toHaveBeenCalledWith(false)
    expect(await screen.findByTestId("chat-menu-status")).toHaveTextContent("Chat resumed.")
    await waitFor(() => expect(screen.getByTestId("chat-menu")).toHaveFocus())
  })

  it("closes the pause confirm at once when support is learned unsupported", async () => {
    const user = userEvent.setup()
    function Harness() {
      const [supported, setSupported] = useState(true)
      return (
        <ThemeProvider initialTheme="dark">
          <I18nProvider initialLocale="en">
            <MemoryRouter>
              <ChatMenu
                title="Pause chat"
                messages={[]}
                pauseSupported={supported}
                onSetPaused={async () => {
                  setSupported(false)
                  return false
                }}
              />
            </MemoryRouter>
          </I18nProvider>
        </ThemeProvider>
      )
    }
    render(<Harness />)
    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-pause"))
    await user.click(screen.getByTestId("chat-pause-confirm-button"))
    expect(await screen.findByText("Pausing is not available on this host.")).toBeVisible()
    expect(screen.queryByTestId("chat-pause-confirm")).toBeNull()
    expect(screen.queryByTestId("chat-pause")).toBeNull()
  })

  it("names the retry wait reactively when a throttled pause/resume lands", async () => {
    const user = userEvent.setup()
    // The retry-after arrives with the 429 itself (parent state), not as a
    // static prop: the alert must reactively pick up the new seconds.
    function Harness({ paused = false }: { paused?: boolean }) {
      const [retryAfter, setRetryAfter] = useState<number | undefined>(undefined)
      return (
        <ThemeProvider initialTheme="dark">
          <I18nProvider initialLocale="en">
            <MemoryRouter>
              <ChatMenu
                title="Pause chat"
                messages={[]}
                paused={paused}
                pauseRetryAfter={retryAfter}
                onSetPaused={async () => {
                  setRetryAfter(15)
                  return false
                }}
              />
            </MemoryRouter>
          </I18nProvider>
        </ThemeProvider>
      )
    }
    const first = render(<Harness />)
    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-pause"))
    await user.click(screen.getByTestId("chat-pause-confirm-button"))
    expect(screen.getByTestId("chat-pause-confirm")).toHaveTextContent(
      "Too many requests — try again in 15 seconds.",
    )
    first.unmount()

    render(<Harness paused />)
    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-resume"))
    expect(await screen.findByText(/try again in 15 seconds/)).toBeVisible()
  })

  it("returns focus to the Pause item after activation without prior focus", async () => {
    const user = userEvent.setup()
    renderMenu()
    await user.click(await screen.findByTestId("chat-menu"))
    // Mouse activation that never focused the item (Safari): a bare click
    // dispatch while focus sits on the first item must still capture the
    // activating element explicitly, not document.activeElement.
    fireEvent.click(screen.getByTestId("chat-pause"))
    await waitFor(() => expect(screen.getByTestId("chat-pause-cancel")).toHaveFocus())
    await user.click(screen.getByTestId("chat-pause-cancel"))
    await waitFor(() => expect(screen.getByTestId("chat-pause")).toHaveFocus())
  })

  it("hides the item entirely on hosts without a pause surface (live)", async () => {
    const user = userEvent.setup()
    renderMenu({ pauseSupported: false })
    await user.click(await screen.findByTestId("chat-menu"))
    expect(screen.queryByTestId("chat-pause")).toBeNull()
    expect(screen.queryByTestId("chat-resume")).toBeNull()
  })
})
