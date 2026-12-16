import type { ChatFilesResponse } from "@openchat/contracts"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  FULLSCREEN,
  openPanel,
  panelFile,
  panelResponse,
  RAIL,
  RAIL_Q,
  renderPanel,
  SESSION,
  SHEET,
  stubMatchMedia,
  stubMatchMediaLive,
} from "./session-panel-harness"

const mocks = vi.hoisted(() => ({
  chatFiles: vi.fn(),
  deleteChatFile: vi.fn(),
  chatFileDownloadUrl: vi.fn(
    (sessionID: string, name: string) =>
      `/api/sessions/${sessionID}/files/${encodeURIComponent(name)}`,
  ),
}))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

beforeEach(() => {
  mocks.chatFiles.mockReset()
  mocks.deleteChatFile.mockReset()
  mocks.chatFileDownloadUrl.mockClear()
  mocks.chatFiles.mockResolvedValue(panelResponse([panelFile("one.pdf"), panelFile("two.pdf")]))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("session side panel toggle", () => {
  it("stays absent while loading and when the chat owns no files", async () => {
    stubMatchMedia(RAIL)
    let release!: (value: ChatFilesResponse) => void
    mocks.chatFiles.mockReturnValueOnce(
      new Promise<ChatFilesResponse>((resolve) => (release = resolve)),
    )
    const view = renderPanel()
    await waitFor(() => expect(mocks.chatFiles).toHaveBeenCalledWith(SESSION))
    expect(screen.queryByTestId("session-files-toggle")).toBeNull()

    await act(async () => release(panelResponse([])))
    expect(screen.queryByTestId("session-files-toggle")).toBeNull()
    view.unmount()
  })

  it("shows the truthful count and omits aria-controls while closed", async () => {
    stubMatchMedia(RAIL)
    renderPanel()
    const toggle = await screen.findByTestId("session-files-toggle")
    expect(toggle).toHaveAccessibleName("Files 2")
    expect(screen.getByTestId("session-files-count")).toHaveTextContent("2")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).not.toHaveAttribute("aria-controls")
    expect(toggle).not.toHaveAttribute("aria-haspopup")
  })

  it("shows the load-error strip with retry and no toggle, then recovers", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    mocks.chatFiles.mockRejectedValueOnce(new Error("offline"))
    renderPanel()
    expect(await screen.findByText("The file list could not be loaded.")).toBeInTheDocument()
    expect(screen.queryByTestId("session-files-toggle")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("session-files-toggle")).toBeInTheDocument()
    expect(screen.queryByText("The file list could not be loaded.")).toBeNull()
  })
})

describe("rail seat (≥1024px)", () => {
  it("opens as a named complementary column with the heading focused and the same content", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    renderPanel()
    const toggle = await openPanel(user)

    const rail = screen.getByTestId("session-files-panel")
    expect(rail.tagName).toBe("ASIDE")
    expect(rail).toHaveAttribute("data-presentation", "rail")
    expect(rail).toHaveAccessibleName("Files in this chat")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAttribute("aria-controls", rail.id)
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Files in this chat" }),
    )
    expect(within(rail).getAllByTestId("chat-file")).toHaveLength(2)
    expect(within(rail).getByTestId("files-quota-text")).toHaveTextContent(
      "1.5kB of 4kB used (38%)",
    )
    expect(within(rail).getByTestId("session-files-panel-close")).toHaveAccessibleName(
      "Close files",
    )
  })

  it("close button and Escape restore focus to the toggle; the toggle click closes displaced-only", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    renderPanel()
    const toggle = await openPanel(user)

    await user.click(screen.getByTestId("session-files-panel-close"))
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(toggle)

    await openPanel(user)
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(toggle)

    await openPanel(user)
    await user.click(toggle)
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(toggle)
    expect(toggle).not.toHaveAttribute("aria-controls")
  })

  it("does not trap Tab, close on outside interaction, or answer Escape from outside", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    renderPanel()
    const toggle = await openPanel(user)
    const panel = screen.getByTestId("session-files-panel")

    // Escape with focus on the toggle is not the panel's to answer.
    toggle.focus()
    await user.keyboard("{Escape}")
    expect(screen.getByTestId("session-files-panel")).toBe(panel)

    // Clicking the main column keeps the rail (it is layout, not a popover).
    await user.click(screen.getByTestId("after-panel"))
    expect(screen.getByTestId("session-files-panel")).toBe(panel)

    // Tabbing past the last control leaves the rail instead of wrapping.
    const deleteButtons = within(panel).getAllByRole("button", { name: /^Delete / })
    ;(deleteButtons.at(-1) as HTMLElement).focus()
    await user.tab()
    expect(document.activeElement).not.toBe(screen.getByTestId("session-files-panel-close"))
    expect(screen.getByTestId("session-files-panel")).toBe(panel)
  })
})

describe("sheet seat (640–1023px)", () => {
  it("opens as a labelled modal dialog with backdrop; Tab wraps inside", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    renderPanel()
    const toggle = await openPanel(user)
    expect(toggle).toHaveAttribute("aria-haspopup", "dialog")

    const sheet = screen.getByTestId("session-files-panel")
    expect(sheet).toHaveAttribute("role", "dialog")
    expect(sheet).toHaveAttribute("aria-modal", "true")
    expect(sheet).toHaveAttribute("data-presentation", "sheet")
    expect(sheet).toHaveAccessibleName("Files in this chat")
    expect(screen.getByTestId("session-files-panel-backdrop")).toBeInTheDocument()
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Files in this chat" }),
    )

    const close = screen.getByTestId("session-files-panel-close")
    const deleteButtons = within(sheet).getAllByRole("button", { name: /^Delete / })
    const last = deleteButtons.at(-1) as HTMLElement

    // From the initial heading focus (inside the panel but not in the
    // focusable set) Shift+Tab wraps to the last control, never escaping
    // to the composer behind the sheet.
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(last)
    await user.tab()
    expect(document.activeElement).toBe(close)
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(last)

    last.focus()
    await user.tab()
    expect(document.activeElement).toBe(close)
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(last)
  })

  it("Escape and backdrop close with focus restored to the toggle", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    renderPanel()
    const toggle = await openPanel(user)

    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(toggle)

    await openPanel(user)
    fireEvent.click(screen.getByTestId("session-files-panel-backdrop"))
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(toggle)
  })
})

describe("full-screen seat (<640px)", () => {
  it("opens as a modal dialog with a back affordance and no backdrop or close button", async () => {
    stubMatchMedia(FULLSCREEN)
    const user = userEvent.setup()
    renderPanel()
    const toggle = await openPanel(user)
    expect(toggle).toHaveAttribute("aria-haspopup", "dialog")
    expect(toggle).toHaveClass("min-h-11", "lg:min-h-0")

    const sheet = screen.getByTestId("session-files-panel")
    expect(sheet).toHaveAttribute("role", "dialog")
    expect(sheet).toHaveAttribute("aria-modal", "true")
    expect(sheet).toHaveAttribute("data-presentation", "fullscreen")
    expect(screen.queryByTestId("session-files-panel-backdrop")).toBeNull()
    expect(screen.queryByTestId("session-files-panel-close")).toBeNull()
    const back = screen.getByTestId("session-files-panel-back")
    expect(back).toHaveAccessibleName("Back to chat")
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Files in this chat" }),
    )

    // The back button precedes the heading in DOM order, so heading Tab
    // continues naturally to the first body control (no wrap to back,
    // which would skip it), and heading Shift+Tab returns to back.
    const heading = screen.getByRole("heading", { name: "Files in this chat" })
    await user.tab()
    expect(document.activeElement).toBe(
      within(sheet).getByRole("link", { name: "Download one.pdf" }),
    )
    heading.focus()
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(back)

    await user.click(back)
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(toggle)
    expect(screen.getByTestId("session-files-toggle")).toHaveAttribute("aria-expanded", "false")
  })
})

describe("breakpoint crossing and locale", () => {
  it("re-seats an open panel and refocuses its heading when the breakpoint crosses", async () => {
    const live = stubMatchMediaLive(SHEET)
    try {
      const user = userEvent.setup()
      renderPanel()
      const toggle = await openPanel(user)
      expect(screen.getByTestId("session-files-panel")).toHaveAttribute("role", "dialog")

      act(() => live.set(RAIL_Q, true))
      const rail = screen.getByTestId("session-files-panel")
      expect(rail.tagName).toBe("ASIDE")
      expect(rail).toHaveAccessibleName("Files in this chat")
      expect(screen.getAllByTestId("chat-file")).toHaveLength(2)
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Files in this chat" }),
      )
      expect(toggle).toHaveAttribute("aria-controls", rail.id)

      act(() => live.set(RAIL_Q, false))
      expect(screen.getByTestId("session-files-panel")).toHaveAttribute("role", "dialog")
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { name: "Files in this chat" }),
      )
    } finally {
      live.spy.mockRestore()
    }
  })

  it("uses the German catalogue for the toggle, heading and back affordance", async () => {
    stubMatchMedia(FULLSCREEN)
    const user = userEvent.setup()
    renderPanel("de")
    const toggle = await screen.findByTestId("session-files-toggle")
    expect(toggle).toHaveAccessibleName("Dateien 2")

    await user.click(toggle)
    expect(screen.getByTestId("session-files-panel")).toHaveAccessibleName(
      "Dateien in diesem Chat",
    )
    expect(screen.getByTestId("session-files-panel-back")).toHaveAccessibleName(
      "Zurück zum Chat",
    )
  })
})
