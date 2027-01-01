import type { ChatFileInfo } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/client"
import { Composer } from "../src/chat/Composer"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ uploadChatFile: vi.fn() }))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: { ...actual.api, uploadChatFile: mocks.uploadChatFile } }
})

const SESSION = "ses_upload"
const stored: ChatFileInfo = {
  name: "report.pdf",
  displayName: "report.pdf",
  size: 11,
  mtime: "2026-11-18T12:00:00.000Z",
  mime: "application/pdf",
  origin: "upload",
  sha256: "a".repeat(64),
}

function pdfFile(name = "report.pdf"): File {
  return new File(["%PDF-1.7\n"], name, { type: "application/pdf" })
}

function renderComposer(onSend = vi.fn(async (_text: string) => undefined), onUploaded = vi.fn()) {
  render(
    <I18nProvider initialLocale="en">
      <Composer
        onSend={onSend}
        onStop={vi.fn()}
        running={false}
        sessionID={SESSION}
        dictation={null}
        onAttachmentsChanged={onUploaded}
      />
    </I18nProvider>,
  )
  return { onSend, onUploaded }
}

function pick(file: File) {
  fireEvent.change(screen.getByTestId("attachment-input"), { target: { files: [file] } })
}

beforeEach(() => {
  mocks.uploadChatFile.mockReset()
  mocks.uploadChatFile.mockResolvedValue(stored)
})

describe("composer attachments", () => {
  it("reuses a stored file in a later turn without uploading it again", async () => {
    const onSend = vi.fn(async (_text: string) => undefined)
    render(
      <I18nProvider initialLocale="en">
        <Composer onSend={onSend} onStop={vi.fn()} running={false} sessionID={SESSION}
          dictation={null} storedFiles={[stored]} />
      </I18nProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByTestId("attach-button"))
    expect(screen.getByTestId("composer-use-stored-file")).toHaveTextContent("Use report.pdf again")
    await user.click(screen.getByTestId("composer-use-stored-file"))
    expect(screen.getByTestId("attachment-mode")).toHaveTextContent("File only")
    expect(mocks.uploadChatFile).not.toHaveBeenCalled()
    await user.click(screen.getByTestId("attach-button"))
    expect(screen.queryByTestId("composer-use-stored-file")).toBeNull()
    await user.keyboard("{Escape}")
    await user.type(screen.getByTestId("composer"), "Use this again")
    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(
      "Use this again\n\nAttached files:\n- report.pdf (/workspace/chats/ses_upload/files/report.pdf)",
    ))
    expect(mocks.uploadChatFile).not.toHaveBeenCalled()
  })

  it("uploads a picked file immediately and shows a ready chip", async () => {
    renderComposer()
    pick(pdfFile())

    await waitFor(() => expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "ready"))
    expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File))
    expect(screen.getByTestId("attachment-name")).toHaveTextContent("report.pdf")
  })

  it("keeps mixed uploads file-only and submits only the stored references", async () => {
    mocks.uploadChatFile.mockImplementation(async (_session: string, name: string, file: File) => ({
      ...stored, name, displayName: name, mime: file.type, size: file.size,
    }))
    const { onSend } = renderComposer()
    const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    fireEvent.change(screen.getByTestId("attachment-input"), {
      target: { files: [new File([imageBytes], "photo.png", { type: "image/png" }), pdfFile()] },
    })
    await waitFor(() => expect(screen.getAllByTestId("attachment-mode")).toHaveLength(2))
    for (const badge of screen.getAllByTestId("attachment-mode")) expect(badge).toHaveTextContent("File only")
    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "Use these files")
    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(
      "Use these files\n\nAttached files:\n- photo.png (/workspace/chats/ses_upload/files/photo.png)\n- report.pdf (/workspace/chats/ses_upload/files/report.pdf)",
    ))
    expect(mocks.uploadChatFile).toHaveBeenCalledTimes(2)
  })

  it("labels a ready file in German without exposing an unavailable vision mode", async () => {
    render(
      <I18nProvider initialLocale="de">
        <Composer onSend={vi.fn()} onStop={vi.fn()} running={false} sessionID={SESSION} dictation={null}
          storedFiles={[stored]} />
      </I18nProvider>,
    )
    const user = userEvent.setup()
    await user.click(screen.getByTestId("attach-button"))
    expect(screen.getByTestId("composer-use-stored-file")).toHaveTextContent("report.pdf erneut verwenden")
    await user.keyboard("{Escape}")
    pick(pdfFile())
    expect(await screen.findByTestId("attachment-mode")).toHaveTextContent("Nur Datei")
  })

  it("appends the reference block to the prompt text on send", async () => {
    const { onSend } = renderComposer()
    pick(pdfFile())
    await waitFor(() => expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "ready"))
    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "Summarize this")

    await user.click(screen.getByTestId("send"))

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith(
        "Summarize this\n\nAttached files:\n- report.pdf (/workspace/chats/ses_upload/files/report.pdf)",
      ),
    )
    expect(screen.queryByTestId("attachment-chip")).toBeNull()
  })

  it("C2: keeps a chip added during the send flight and clears only the sent chip", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn(async (_text: string): Promise<undefined> => {
      await gate
      return undefined
    })
    mocks.uploadChatFile.mockImplementation(async (_session: string, name: string) => ({
      ...stored,
      name,
      displayName: name,
    }))
    renderComposer(onSend)
    pick(pdfFile())
    await waitFor(() => expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "ready"))

    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "first")
    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))

    // Added after the submit snapshot: must survive the settle sweep.
    pick(pdfFile("second.pdf"))
    await waitFor(() => expect(screen.getAllByTestId("attachment-chip")).toHaveLength(2))
    await waitFor(() =>
      expect(screen.getAllByTestId("attachment-chip")[1]).toHaveAttribute("data-status", "ready"),
    )

    await act(async () => {
      release()
    })

    await waitFor(() => expect(screen.getAllByTestId("attachment-chip")).toHaveLength(1))
    expect(screen.getByTestId("attachment-name")).toHaveTextContent("second.pdf")
    expect((screen.getByTestId("composer") as HTMLTextAreaElement).value).toBe("")
  })

  it("disables send while an upload runs and re-enables it when the chip is ready", async () => {
    let release!: (file: ChatFileInfo) => void
    mocks.uploadChatFile.mockReturnValue(new Promise<ChatFileInfo>((resolve) => (release = resolve)))
    renderComposer()
    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "hello")
    expect(screen.getByTestId("send")).toBeEnabled()

    pick(pdfFile())
    expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "uploading")
    expect(screen.getByTestId("send")).toBeDisabled()

    release(stored)
    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
  })

  it("keeps a rejected chip with an i18n error and lets the owner remove it", async () => {
    mocks.uploadChatFile.mockRejectedValue(
      new ApiError(415, "refused", "unsupported_media_type"),
    )
    renderComposer()
    pick(pdfFile())

    expect(await screen.findByTestId("attachment-error")).toHaveTextContent(
      "This file type is not allowed.",
    )
    expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "error")

    await userEvent.setup().click(screen.getByTestId("attachment-remove"))
    expect(screen.queryByTestId("attachment-chip")).toBeNull()
  })

  it("accepts a file dropped on the composer", async () => {
    renderComposer()
    fireEvent.drop(screen.getByTestId("composer-dropzone"), {
      dataTransfer: { files: [pdfFile()] },
    })

    await waitFor(() =>
      expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File)),
    )
  })

  it("accepts a file pasted from the clipboard", async () => {
    renderComposer()
    const file = pdfFile()
    fireEvent.paste(screen.getByTestId("composer"), {
      clipboardData: {
        items: [{ kind: "file", getAsFile: () => file }],
      },
    })

    await waitFor(() =>
      expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File)),
    )
  })

  it("refreshes the file list after a successful upload", async () => {
    const { onUploaded } = renderComposer()
    pick(pdfFile())

    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1))
  })

  it("uses the German catalogue for chip errors", async () => {
    mocks.uploadChatFile.mockRejectedValue(new ApiError(415, "refused", "payload_too_large"))
    render(
      <I18nProvider initialLocale="de">
        <Composer onSend={vi.fn()} onStop={vi.fn()} running={false} sessionID={SESSION} dictation={null} />
      </I18nProvider>,
    )
    pick(pdfFile())

    expect(await screen.findByTestId("attachment-error")).toHaveTextContent(
      "Diese Datei ist zu groß.",
    )
  })
})
