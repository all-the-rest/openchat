import type { ChatFileInfo } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ uploadChatFile: vi.fn() }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: { ...actual.api, uploadChatFile: mocks.uploadChatFile } }
})

const fileInfo = (name: string): ChatFileInfo => ({
  name, displayName: name, size: 9, mtime: "2027-01-02T12:00:00.000Z",
  mime: "application/pdf", origin: "upload", sha256: "a".repeat(64),
})
const pick = (name: string) => fireEvent.change(screen.getByTestId("attachment-input"), {
  target: { files: [new File(["%PDF-1.7\n"], name, { type: "application/pdf" })] },
})

describe("composer attachment flight scope", () => {
  it("ignores an old upload completion after leaving and returning to the same chat", async () => {
    let release!: (value: ChatFileInfo) => void
    const onUploaded = vi.fn()
    mocks.uploadChatFile.mockReset()
    mocks.uploadChatFile.mockReturnValueOnce(new Promise<ChatFileInfo>((resolve) => { release = resolve }))
    mocks.uploadChatFile.mockResolvedValueOnce(fileInfo("new.pdf"))
    const view = (sessionID: string) => <I18nProvider initialLocale="en">
      <Composer onSend={vi.fn()} onStop={vi.fn()} running={false} sessionID={sessionID}
        dictation={null} onAttachmentsChanged={onUploaded} />
    </I18nProvider>
    const { rerender } = render(view("ses_a"))
    pick("old.pdf")
    expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "uploading")
    rerender(view("ses_b"))
    expect(screen.queryByTestId("attachment-chip")).toBeNull()
    rerender(view("ses_a"))
    pick("new.pdf")
    await waitFor(() => expect(screen.getByTestId("attachment-chip")).toHaveAttribute("data-status", "ready"))
    expect(onUploaded).toHaveBeenCalledTimes(1)
    await act(async () => { release(fileInfo("old.pdf")) })
    expect(screen.getAllByTestId("attachment-name")).toHaveLength(1)
    expect(screen.getByTestId("attachment-name")).toHaveTextContent("new.pdf")
    expect(screen.getByTestId("attachment-mode")).toHaveTextContent("File only")
    expect(onUploaded).toHaveBeenCalledTimes(1)
  })
})
