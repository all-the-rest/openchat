import type { ChatFileInfo, ChatFilesResponse } from "@openchat/contracts"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatFilesContent, ChatFilesError } from "../src/chat/ChatFiles"
import { useChatFiles } from "../src/chat/useChatFiles"
import { I18nProvider, useT } from "../src/i18n/provider"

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

const SESSION = "ses_files"

function file(overrides: Partial<ChatFileInfo> = {}): ChatFileInfo {
  return {
    name: "quarterly.docx",
    displayName: "quarterly.docx",
    size: 1536,
    mtime: "2026-11-18T12:00:00.000Z",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    origin: "upload",
    sha256: "a".repeat(64),
    ...overrides,
  }
}

function response(overrides: Partial<ChatFilesResponse> = {}): ChatFilesResponse {
  return {
    files: [file()],
    quota: { usedBytes: 1536, quotaBytes: 4096, totalUsedBytes: 1536, totalQuotaBytes: 1_000_000 },
    ...overrides,
  }
}

/**
 * The former standalone inline seat, as a test harness (the session-panel
 * pattern): the production wrapper was removed with F6, so this replicates
 * only its chrome/guards around the shared hook + content — the section,
 * the loaded-session guard, the error strip — while the list, quota and
 * delete dialog under test are the production panel markup verbatim.
 */
function InlineFilesHarness({
  sessionID = SESSION,
  version = 0,
}: {
  sessionID?: string
  version?: number
}) {
  const files = useChatFiles(sessionID, version)
  const t = useT()
  if (files.status === "error") return <ChatFilesError onRetry={files.retryLoad} />
  // A session switch keeps the previous response in state for one render; it
  // must never show up under the new chat.
  if (files.status !== "ready" || !files.data || files.loadedSession !== sessionID) return null
  if (files.data.files.length === 0) return null
  return (
    <section
      data-testid="chat-files"
      aria-label={t("files.listLabel")}
      className="shrink-0 border-b border-subtle bg-app px-4 py-2"
    >
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-1.5">
        <ChatFilesContent sessionID={sessionID} files={files} />
      </div>
    </section>
  )
}

function filesTree(sessionID: string = SESSION, version = 0) {
  return (
    <I18nProvider initialLocale="en">
      <InlineFilesHarness sessionID={sessionID} version={version} />
    </I18nProvider>
  )
}

function renderFiles() {
  return render(filesTree())
}

beforeEach(() => {
  mocks.chatFiles.mockReset()
  mocks.deleteChatFile.mockReset()
  mocks.chatFileDownloadUrl.mockClear()
  mocks.chatFiles.mockResolvedValue(response())
})

describe("chat file list", () => {
  it("shows name, size, origin and a download link per file", async () => {
    mocks.chatFiles.mockResolvedValue(
      response({
        files: [file(), file({ name: "report.pdf", displayName: "report.pdf", size: 2048, origin: "agent" })],
      }),
    )
    renderFiles()

    const rows = await screen.findAllByTestId("chat-file")
    expect(rows).toHaveLength(2)
    expect(within(rows[0] as HTMLElement).getByTestId("chat-file-name")).toHaveTextContent(
      "quarterly.docx",
    )
    expect(within(rows[0] as HTMLElement).getByTestId("chat-file-size")).toHaveTextContent("1.5kB")
    expect(within(rows[0] as HTMLElement).getByText("Uploaded")).toBeInTheDocument()
    expect(within(rows[1] as HTMLElement).getByText("Agent")).toBeInTheDocument()

    const download = within(rows[1] as HTMLElement).getByRole("link", {
      name: "Download report.pdf",
    })
    expect(download).toHaveAttribute("href", `/api/sessions/${SESSION}/files/report.pdf`)
    expect(download).toHaveAttribute("download", "report.pdf")
    expect(download).toHaveClass("min-h-11", "lg:min-h-0")
    const del = within(rows[1] as HTMLElement).getByRole("button", {
      name: "Delete report.pdf",
    })
    expect(del).toHaveClass("min-h-11", "lg:min-h-0")
    expect(del).toHaveAttribute("data-focus-artifact", "report.pdf")
  })

  it("renders a ZIP as a generic archive with size and download, no preview", async () => {
    mocks.chatFiles.mockResolvedValue(
      response({
        files: [
          file({
            name: "bundle.zip",
            displayName: "bundle.zip",
            mime: "application/zip",
            size: 4096,
          }),
        ],
      }),
    )
    renderFiles()

    const row = await screen.findByTestId("chat-file")
    expect(within(row).getByTestId("chat-file-archive")).toHaveTextContent("Archive")
    expect(within(row).getByTestId("chat-file-size")).toHaveTextContent("4kB")
    expect(within(row).getByRole("link", { name: "Download bundle.zip" })).toHaveAttribute(
      "href",
      `/api/sessions/${SESSION}/files/bundle.zip`,
    )
    expect(within(row).queryByRole("img")).toBeNull()
    expect(within(row).queryByRole("iframe")).toBeNull()
  })

  it("renders the quota fill level next to the list", async () => {
    renderFiles()

    expect(await screen.findByTestId("files-quota-text")).toHaveTextContent(
      "1.5kB of 4kB used (38%)",
    )
    expect(screen.getByTestId("files-quota")).toHaveAttribute("value", "1536")
    expect(screen.getByTestId("files-quota")).toHaveAttribute("max", "4096")
  })

  it("renders nothing for a chat without files", async () => {
    mocks.chatFiles.mockResolvedValue(response({ files: [], quota: response().quota }))
    renderFiles()

    await waitFor(() => expect(mocks.chatFiles).toHaveBeenCalledWith(SESSION))
    expect(screen.queryByTestId("chat-files")).toBeNull()
  })

  it("asks before deleting and keeps the file on cancel", async () => {
    const user = userEvent.setup()
    renderFiles()

    await user.click(await screen.findByRole("button", { name: "Delete quarterly.docx" }))
    const dialog = screen.getByRole("alertdialog")
    expect(dialog).toHaveTextContent("Delete this file?")
    expect(dialog).toHaveTextContent("quarterly.docx will be removed from this chat.")
    // The file name in the body is programmatically associated with the dialog.
    const describedBy = dialog.getAttribute("aria-describedby")
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy as string)).toHaveTextContent(
      "quarterly.docx will be removed from this chat.",
    )
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveClass(
      "min-h-11",
      "lg:min-h-0",
    )
    expect(within(dialog).getByRole("button", { name: "Delete file" })).toHaveClass(
      "min-h-11",
      "lg:min-h-0",
    )

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(mocks.deleteChatFile).not.toHaveBeenCalled()
    expect(screen.getByTestId("chat-file")).toBeInTheDocument()
  })

  it("deletes after confirmation and reloads the list", async () => {
    const user = userEvent.setup()
    mocks.deleteChatFile.mockResolvedValue(undefined)
    mocks.chatFiles
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response({ files: [] }))
    renderFiles()

    await user.click(await screen.findByRole("button", { name: "Delete quarterly.docx" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))

    expect(mocks.deleteChatFile).toHaveBeenCalledWith(SESSION, "quarterly.docx")
    await waitFor(() => expect(screen.queryByTestId("chat-files")).toBeNull())
    expect(mocks.chatFiles).toHaveBeenCalledTimes(2)
  })

  it("keeps the file and reports a failed delete", async () => {
    const user = userEvent.setup()
    mocks.deleteChatFile.mockRejectedValue(new Error("offline"))
    renderFiles()

    await user.click(await screen.findByRole("button", { name: "Delete quarterly.docx" }))
    await user.click(screen.getByRole("button", { name: "Delete file" }))

    expect(await screen.findByText("The file could not be deleted.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Dismiss" })).toHaveClass("min-h-11", "lg:min-h-0")
    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(screen.queryByText("The file could not be deleted.")).toBeNull()
    expect(screen.getByTestId("chat-file")).toBeInTheDocument()
  })

  it("reports a failed read and retries it", async () => {
    const user = userEvent.setup()
    mocks.chatFiles
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(response())
    renderFiles()

    expect(await screen.findByText("The file list could not be loaded.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Retry" })).toHaveClass("min-h-11", "lg:min-h-0")
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("chat-file")).toBeInTheDocument()
  })

  it("never shows the previous chat's files while the next chat loads", async () => {
    let release!: (value: ChatFilesResponse) => void
    const view = renderFiles()
    expect(await screen.findByTestId("chat-file")).toBeInTheDocument()

    mocks.chatFiles.mockReturnValueOnce(
      new Promise<ChatFilesResponse>((resolve) => (release = resolve)),
    )
    view.rerender(filesTree("ses_other"))
    expect(screen.queryByTestId("chat-file")).toBeNull()

    await act(async () => release(response({ files: [] })))
    expect(screen.queryByTestId("chat-files")).toBeNull()
  })

  it("refetches when the page bumps the version after an upload or send", async () => {
    mocks.chatFiles.mockResolvedValue(response({ files: [] }))
    const view = renderFiles()
    await waitFor(() => expect(mocks.chatFiles).toHaveBeenCalledTimes(1))

    view.rerender(filesTree(SESSION, 1))

    await waitFor(() => expect(mocks.chatFiles).toHaveBeenCalledTimes(2))
  })

  it("traps Tab in the delete dialog and Escape returns focus to the Delete button", async () => {
    const user = userEvent.setup()
    renderFiles()

    const invoker = await screen.findByRole("button", { name: "Delete quarterly.docx" })
    await user.click(invoker)
    const dialog = screen.getByRole("alertdialog")
    const cancel = within(dialog).getByRole("button", { name: "Cancel" })
    const confirm = within(dialog).getByRole("button", { name: "Delete file" })
    expect(document.activeElement).toBe(cancel)
    await user.tab()
    expect(document.activeElement).toBe(confirm)
    await user.tab()
    expect(document.activeElement).toBe(cancel)

    await user.keyboard("{Escape}")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(document.activeElement).toBe(invoker)
  })

  it("discards an open delete dialog when the session switches", async () => {
    const user = userEvent.setup()
    mocks.chatFiles.mockImplementation(async (sessionID: string) =>
      response({
        files:
          sessionID === SESSION
            ? [file()]
            : [file({ name: "other.pdf", displayName: "other.pdf" })],
      }),
    )
    const view = renderFiles()
    await user.click(await screen.findByRole("button", { name: "Delete quarterly.docx" }))
    expect(screen.getByRole("alertdialog")).toBeInTheDocument()

    view.rerender(filesTree("ses_other"))

    // The old chat's dialog is gone with the switch and cannot resurrect
    // over the new chat's list; no Confirm exists for the stale file.
    expect(await screen.findByRole("button", { name: "Delete other.pdf" })).toBeInTheDocument()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(screen.queryByRole("button", { name: "Delete file" })).toBeNull()
    expect(mocks.deleteChatFile).not.toHaveBeenCalled()
  })

  it("uses the German catalogue for labels", async () => {
    render(
      <I18nProvider initialLocale="de">
        <InlineFilesHarness sessionID={SESSION} />
      </I18nProvider>,
    )

    const row = await screen.findByTestId("chat-file")
    expect(within(row).getByText("Hochgeladen")).toBeInTheDocument()
    expect(within(row).getByText("Herunterladen")).toBeInTheDocument()
    expect(within(row).getByText("Löschen")).toBeInTheDocument()
    expect(await screen.findByTestId("files-quota-text")).toHaveTextContent("belegt")
  })
})
