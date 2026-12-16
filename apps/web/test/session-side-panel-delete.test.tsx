import { act, screen, waitFor, within } from "@testing-library/react"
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
  rerenderPanel,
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

describe("delete confirmation inside the panel", () => {
  it("traps Tab in the alertdialog, and Escape returns focus to the file's Delete button", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    renderPanel()
    await openPanel(user)
    const panel = screen.getByTestId("session-files-panel")
    const invoker = within(panel).getByRole("button", { name: "Delete one.pdf" })

    await user.click(invoker)
    const dialog = within(panel).getByRole("alertdialog")
    const cancel = within(dialog).getByRole("button", { name: "Cancel" })
    const confirm = within(dialog).getByRole("button", { name: "Delete file" })
    expect(document.activeElement).toBe(cancel)
    await user.tab()
    expect(document.activeElement).toBe(confirm)
    await user.tab()
    expect(document.activeElement).toBe(cancel)

    // Escape closes only the dialog; the sheet stays open behind it.
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.getByTestId("session-files-panel")).toBe(panel)
    expect(document.activeElement).toBe(invoker)
    expect(mocks.deleteChatFile).not.toHaveBeenCalled()
  })

  it("in the full-screen seat the dialog still traps and cancel restores the invoker", async () => {
    stubMatchMedia(FULLSCREEN)
    const user = userEvent.setup()
    renderPanel()
    await openPanel(user)
    const invoker = screen.getByRole("button", { name: "Delete two.pdf" })
    await user.click(invoker)
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(document.activeElement).toBe(invoker)
    expect(screen.getByTestId("session-files-panel")).toBeInTheDocument()
  })

  it("crossing the breakpoint with the dialog open keeps focus in the dialog", async () => {
    const live = stubMatchMediaLive(SHEET)
    try {
      const user = userEvent.setup()
      renderPanel()
      await openPanel(user)
      await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }))

      act(() => live.set(RAIL_Q, true))
      const dialog = screen.getByRole("alertdialog")
      expect(screen.getByTestId("session-files-panel")).toHaveAttribute("data-presentation", "rail")
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }))

      await user.keyboard("{Escape}")
      expect(screen.queryByRole("alertdialog")).toBeNull()
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete one.pdf" }))
    } finally {
      live.spy.mockRestore()
    }
  })

  it("keeps Tab parked in the dialog while the delete write is in flight", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    renderPanel()
    await openPanel(user)

    let release!: (value: undefined) => void
    mocks.deleteChatFile.mockReturnValueOnce(
      new Promise<undefined>((resolve) => (release = resolve)),
    )
    mocks.chatFiles.mockResolvedValueOnce(panelResponse([panelFile("two.pdf")]))

    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    const dialog = screen.getByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: "Delete file" }))

    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled()
    expect(document.activeElement).toBe(dialog)
    await user.tab()
    expect(document.activeElement).toBe(dialog)
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(dialog)
    await user.keyboard("{Escape}")
    expect(screen.getByRole("alertdialog")).toBe(dialog)

    await act(async () => release(undefined))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    await waitFor(() => expect(screen.getAllByTestId("chat-file")).toHaveLength(1))
  })

  it("after a failed delete, Tab from the parked dialog container wraps inside the alertdialog", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    mocks.deleteChatFile.mockRejectedValue(new Error("offline"))
    renderPanel()
    await openPanel(user)

    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    const dialog = screen.getByRole("alertdialog")
    const cancel = within(dialog).getByRole("button", { name: "Cancel" })
    const confirm = within(dialog).getByRole("button", { name: "Delete file" })
    await user.click(confirm)

    // The write failed: buttons re-enable but focus stays parked on the
    // (ringless) container, so the trap must wrap from index -1.
    expect(await screen.findByText("The file could not be deleted.")).toBeInTheDocument()
    expect(cancel).toBeEnabled()
    expect(document.activeElement).toBe(dialog)

    await user.tab({ shift: true })
    expect(document.activeElement).toBe(confirm)
    await user.tab()
    expect(document.activeElement).toBe(cancel)

    dialog.focus()
    expect(document.activeElement).toBe(dialog)
    await user.tab()
    expect(document.activeElement).toBe(cancel)
    await user.tab()
    expect(document.activeElement).toBe(confirm)
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(cancel)
  })

  it("deleting the last file closes the panel, unmounts the toggle, and lands focus on the chat heading", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    mocks.chatFiles
      .mockResolvedValueOnce(panelResponse([panelFile("one.pdf")]))
      .mockResolvedValueOnce(panelResponse([]))
    mocks.deleteChatFile.mockResolvedValue(undefined)
    renderPanel()
    await openPanel(user)

    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))

    await waitFor(() => expect(screen.queryByTestId("session-files-toggle")).toBeNull())
    await waitFor(() => expect(screen.queryByTestId("session-files-panel")).toBeNull())
    expect(document.activeElement).toBe(screen.getByTestId("chat-heading"))
  })

  it("deleting one of several files keeps the panel open and settles focus on its heading", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    mocks.chatFiles
      .mockResolvedValueOnce(panelResponse([panelFile("one.pdf"), panelFile("two.pdf")]))
      .mockResolvedValueOnce(panelResponse([panelFile("two.pdf")]))
    mocks.deleteChatFile.mockResolvedValue(undefined)
    renderPanel()
    await openPanel(user)

    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))

    await waitFor(() => expect(screen.getAllByTestId("chat-file")).toHaveLength(1))
    expect(screen.getByTestId("session-files-count")).toHaveTextContent("1")
    expect(screen.getByTestId("session-files-panel")).toBeInTheDocument()
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Files in this chat" }),
    )

    // The heading refocus after a non-last delete is the same trap seat as
    // the initial open focus: Shift+Tab wraps to the last control.
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete two.pdf" }))
  })

  it("re-resolves a crossing-displaced invoker by stored file name, not by a duplicated displayName", async () => {
    const live = stubMatchMediaLive(SHEET)
    try {
      const user = userEvent.setup()
      mocks.chatFiles.mockResolvedValue(
        panelResponse([
          { ...panelFile("first-stored.pdf"), displayName: "report.pdf" },
          { ...panelFile("second-stored.pdf"), displayName: "report.pdf" },
        ]),
      )
      renderPanel()
      await openPanel(user)

      const invokers = screen.getAllByRole("button", { name: "Delete report.pdf" })
      expect(invokers).toHaveLength(2)
      await user.click(invokers[1] as HTMLElement)
      expect(screen.getByRole("alertdialog")).toBeInTheDocument()

      // The crossing remounts the content, detaching the captured invoker;
      // both rows share one accessible name, so only the recorded stored
      // name can re-resolve the right Delete button.
      act(() => live.set(RAIL_Q, true))
      await user.keyboard("{Escape}")

      expect(screen.queryByRole("alertdialog")).toBeNull()
      const expected = screen
        .getAllByRole("button", { name: "Delete report.pdf" })
        .find((button) => button.dataset.focusArtifact === "second-stored.pdf")
      expect(expected).toBeDefined()
      expect(document.activeElement).toBe(expected)
    } finally {
      live.spy.mockRestore()
    }
  })

  it("deleting the last file does not steal focus from the composer the user moved to during the flight", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    mocks.chatFiles
      .mockResolvedValueOnce(panelResponse([panelFile("one.pdf")]))
      .mockResolvedValueOnce(panelResponse([]))
    let release!: (value: undefined) => void
    mocks.deleteChatFile.mockReturnValueOnce(
      new Promise<undefined>((resolve) => (release = resolve)),
    )
    renderPanel()
    await openPanel(user)

    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()

    // The rail is non-modal, so the user can return to the composer while
    // the write is in flight; completion must not steal focus to the h1.
    const composer = screen.getByTestId("composer-stub")
    await user.click(composer)
    expect(document.activeElement).toBe(composer)

    await act(async () => release(undefined))
    await waitFor(() => expect(screen.queryByTestId("session-files-toggle")).toBeNull())
    await waitFor(() => expect(screen.queryByTestId("session-files-panel")).toBeNull())
    expect(document.activeElement).toBe(composer)
  })

  it("a non-last delete settling after focus moved to the composer does not steal focus to the panel heading", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    mocks.chatFiles
      .mockResolvedValueOnce(panelResponse([panelFile("one.pdf"), panelFile("two.pdf")]))
      .mockResolvedValueOnce(panelResponse([panelFile("two.pdf")]))
    let release!: (value: undefined) => void
    mocks.deleteChatFile.mockReturnValueOnce(
      new Promise<undefined>((resolve) => (release = resolve)),
    )
    renderPanel()
    await openPanel(user)

    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()

    // The rail is non-modal: the user returns to the composer while the
    // write is in flight, so completion must not steal focus to the
    // panel heading (displaced-only, like the last-file leg above).
    const composer = screen.getByTestId("composer-stub")
    await user.click(composer)
    expect(document.activeElement).toBe(composer)

    await act(async () => release(undefined))
    await waitFor(() => expect(screen.getAllByTestId("chat-file")).toHaveLength(1))
    expect(screen.getByTestId("session-files-count")).toHaveTextContent("1")
    expect(screen.getByTestId("session-files-panel")).toBeInTheDocument()
    expect(document.activeElement).toBe(composer)
  })

  it("session switch discards an open delete dialog, closes the panel, and settles displaced focus on the chat heading", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    mocks.chatFiles.mockImplementation(async (sessionID: string) =>
      panelResponse(
        sessionID === SESSION
          ? [panelFile("one.pdf"), panelFile("two.pdf")]
          : [panelFile("b-one.pdf")],
      ),
    )
    const view = renderPanel()
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()

    rerenderPanel(view, "ses_b")

    await waitFor(() => expect(screen.queryByTestId("session-files-panel")).toBeNull())
    expect(screen.queryByRole("alertdialog")).toBeNull()
    // Focus was on the dialog's Cancel inside the closing panel: displaced
    // to the new chat's heading, never <body>.
    expect(document.activeElement).toBe(screen.getByTestId("chat-heading"))

    // Reopening in chat B resurrects no dialog and offers no Confirm for
    // chat A's stale file.
    await openPanel(user)
    const panel = screen.getByTestId("session-files-panel")
    expect(within(panel).getByRole("button", { name: "Delete b-one.pdf" })).toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete file" })).toBeNull()
    expect(mocks.deleteChatFile).not.toHaveBeenCalled()
  })

  it("session switch never steals focus from the composer", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    const view = renderPanel()
    await openPanel(user)
    const composer = screen.getByTestId("composer-stub")
    await user.click(composer)
    expect(document.activeElement).toBe(composer)

    rerenderPanel(view, "ses_b")

    await waitFor(() => expect(screen.queryByTestId("session-files-panel")).toBeNull())
    expect(document.activeElement).toBe(composer)
  })

  it("a delete in flight at the session switch cannot settle into the new chat", async () => {
    stubMatchMedia(SHEET)
    const user = userEvent.setup()
    mocks.chatFiles.mockImplementation(async (sessionID: string) =>
      panelResponse(
        sessionID === SESSION
          ? [panelFile("one.pdf"), panelFile("two.pdf")]
          : [panelFile("b-one.pdf")],
      ),
    )
    let release!: (value: undefined) => void
    mocks.deleteChatFile.mockReturnValueOnce(
      new Promise<undefined>((resolve) => (release = resolve)),
    )
    const view = renderPanel()
    await openPanel(user)
    await user.click(screen.getByRole("button", { name: "Delete one.pdf" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()

    rerenderPanel(view, "ses_b")
    await waitFor(() => expect(screen.queryByTestId("session-files-panel")).toBeNull())
    expect(screen.queryByRole("alertdialog")).toBeNull()

    // The stale flight settles late: it must not reload, resurrect a
    // dialog, or leave chat B's delete state wedged.
    await act(async () => release(undefined))
    await openPanel(user)
    const panel = screen.getByTestId("session-files-panel")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    const bDelete = within(panel).getByRole("button", { name: "Delete b-one.pdf" })
    await user.click(bDelete)
    const dialog = screen.getByRole("alertdialog")
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled()
    expect(within(dialog).getByRole("button", { name: "Delete file" })).toBeEnabled()
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(document.activeElement).toBe(bDelete)
    expect(mocks.deleteChatFile).toHaveBeenCalledTimes(1)
    expect(mocks.deleteChatFile).toHaveBeenCalledWith(SESSION, "one.pdf")
  })
})
