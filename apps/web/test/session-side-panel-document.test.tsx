import type { DocumentVersionResponse } from "@openchat/contracts"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  DOCUMENT_TARGET,
  openPanel,
  OTHER_DOCUMENT_TARGET,
  panelFile,
  panelResponse,
  panelTree,
  RAIL,
  renderPanel,
  SESSION,
  stubMatchMedia,
} from "./session-panel-harness"

const mocks = vi.hoisted(() => ({
  chatFiles: vi.fn(),
  artifactDownload: vi.fn(),
  chatFileDownloadUrl: vi.fn(
    (sessionID: string, name: string) =>
      `/api/sessions/${sessionID}/files/${encodeURIComponent(name)}`,
  ),
}))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

// The panel's document editor reads and saves through the endpoint
// singleton; the tests swap it for per-test fakes.
const documentMocks = vi.hoisted(() => ({
  endpoints: {
    listVersions: vi.fn(),
    listDocumentVersions: vi.fn(),
    saveVersion: vi.fn(),
  },
}))

vi.mock("../src/api/documents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/documents")>()
  return { ...actual, documents: documentMocks.endpoints }
})

const DOCUMENT_VERSION: DocumentVersionResponse = {
  versionID: DOCUMENT_TARGET.versionID,
  documentID: DOCUMENT_TARGET.documentID,
  contentID: DOCUMENT_TARGET.contentID,
  version: 1,
  kind: "markdown",
  createdAt: "2026-12-17T12:00:00.000Z",
  title: DOCUMENT_TARGET.title,
  bytes: 7,
  mime: "text/markdown; charset=utf-8",
  url: "https://artifacts.example.test/a",
  expiresAt: "2099-01-01T00:00:00.000Z",
}

const HEAD_SOURCE = "# Head\n"

beforeEach(() => {
  mocks.chatFiles.mockReset()
  mocks.artifactDownload.mockReset()
  mocks.chatFiles.mockResolvedValue(panelResponse([panelFile("one.pdf"), panelFile("two.pdf")]))
  mocks.artifactDownload.mockResolvedValue(new Blob([HEAD_SOURCE], { type: "text/markdown" }))
  documentMocks.endpoints.listVersions.mockReset()
  documentMocks.endpoints.listDocumentVersions.mockReset()
  documentMocks.endpoints.saveVersion.mockReset()
  documentMocks.endpoints.listDocumentVersions.mockResolvedValue([DOCUMENT_VERSION])
})

describe("document view in the same seat", () => {
  it("opens the editor from a part action and returns focus to that action on close", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    renderPanel("en", SESSION, true)
    const opener = screen.getByTestId("open-document")
    await user.click(opener)

    expect(screen.getByTestId("session-files-panel")).toHaveAccessibleName(DOCUMENT_TARGET.title)
    expect(await screen.findByTestId("document-editor-source")).toHaveValue(HEAD_SOURCE)

    await user.click(screen.getByTestId("session-files-panel-close"))
    expect(screen.queryByTestId("session-files-panel")).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it("keeps the toggle alive without files and folds the panel without losing the draft", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    mocks.chatFiles.mockResolvedValue(panelResponse([]))
    renderPanel("en", SESSION, true)
    await waitFor(() => expect(mocks.chatFiles).toHaveBeenCalled())
    expect(screen.queryByTestId("session-files-toggle")).toBeNull()

    await user.click(screen.getByTestId("open-document"))
    await screen.findByTestId("document-editor-source")
    const toggle = screen.getByTestId("session-files-toggle")
    expect(toggle).toHaveAccessibleName(DOCUMENT_TARGET.title)

    fireEvent.change(screen.getByTestId("document-editor-source"), {
      target: { value: "unsaved text" },
    })
    await user.click(toggle)
    expect(screen.queryByTestId("session-files-panel")).toBeNull()

    await user.click(toggle)
    expect(await screen.findByTestId("document-editor-source")).toHaveValue("unsaved text")
  })

  it("asks before discarding a dirty draft on Escape, and keep-editing returns to the source", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    renderPanel("en", SESSION, true)
    await user.click(screen.getByTestId("open-document"))
    const source = await screen.findByTestId("document-editor-source")
    fireEvent.change(source, { target: { value: "unsaved text" } })

    await user.keyboard("{Escape}")
    expect(screen.getByTestId("document-discard-prompt")).toBeInTheDocument()
    expect(screen.getByTestId("session-files-panel")).toBeInTheDocument()

    await user.click(screen.getByTestId("document-keep-editing"))
    expect(screen.queryByTestId("document-discard-prompt")).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId("document-editor-source"))
    expect(screen.getByTestId("document-editor-source")).toHaveValue("unsaved text")

    await user.keyboard("{Escape}")
    await user.click(screen.getByTestId("document-discard"))
    expect(screen.queryByTestId("session-files-panel")).toBeNull()

    await user.click(screen.getByTestId("session-files-toggle"))
    expect(await screen.findByTestId("document-editor-source")).toHaveValue(HEAD_SOURCE)
  })

  it("asks before dropping a dirty draft when another document opens", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    renderPanel("en", SESSION, true)
    await user.click(screen.getByTestId("open-document"))
    const source = await screen.findByTestId("document-editor-source")
    fireEvent.change(source, { target: { value: "unsaved text" } })

    await user.click(screen.getByTestId("open-document-other"))
    expect(screen.getByTestId("document-discard-prompt")).toBeInTheDocument()
    expect(screen.getByTestId("document-editor-source")).toHaveValue("unsaved text")
    expect(documentMocks.endpoints.listDocumentVersions).toHaveBeenCalledTimes(1)

    await user.click(screen.getByTestId("document-keep-editing"))
    expect(screen.queryByTestId("document-discard-prompt")).toBeNull()
    expect(screen.getByTestId("document-editor-source")).toHaveValue("unsaved text")
    expect(documentMocks.endpoints.listDocumentVersions).toHaveBeenCalledTimes(1)

    await user.click(screen.getByTestId("open-document-other"))
    await user.click(screen.getByTestId("document-discard"))
    await waitFor(() =>
      expect(documentMocks.endpoints.listDocumentVersions).toHaveBeenLastCalledWith(
        OTHER_DOCUMENT_TARGET.documentID,
      ),
    )
    expect(await screen.findByTestId("document-editor-source")).toHaveValue(HEAD_SOURCE)
  })

  it("drops the document view on a session switch", async () => {
    stubMatchMedia(RAIL)
    const user = userEvent.setup()
    const view = renderPanel("en", SESSION, true)
    await user.click(screen.getByTestId("open-document"))
    await screen.findByTestId("document-editor-source")

    view.rerender(panelTree("ses_b", "en", false))
    await waitFor(() => expect(screen.queryByTestId("session-files-panel")).toBeNull())

    await openPanel(user)
    expect(screen.queryByTestId("document-editor-source")).toBeNull()
    expect(screen.getByTestId("session-files-panel")).toHaveAccessibleName(
      "Files in this chat",
    )
  })
})
