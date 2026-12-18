import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { formatBytes } from "../src/artifacts/files"
import type { DocumentEndpoints, DocumentSaveRequest } from "../src/api/documents"
import { I18nProvider } from "../src/i18n/provider"
import {
  CURRENT,
  CURRENT_ID,
  CURRENT_SOURCE,
  DOCUMENT_ID,
  EditorHarness,
  HEAD,
  HEAD_CONTENT,
  HEAD_ID,
  HEAD_SOURCE,
  NEXT_ID,
  SECOND,
  TARGET,
  conflict,
  endpoints,
  renderEditor,
  textarea,
  type,
  version,
} from "./document-editor-harness"

beforeEach(() => {
  vi.restoreAllMocks()
})

describe("document editor", () => {
  it("opens the lineage head, not the clicked version's content", async () => {
    const api = endpoints()
    renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    expect(api.listDocumentVersions).toHaveBeenCalledWith(DOCUMENT_ID)
  })

  it("keeps an edited draft when the same lineage is opened again", async () => {
    const api = endpoints()
    const view = renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("my draft")
    view.rerender(
      <I18nProvider initialLocale="en">
        <EditorHarness api={api} target={{ ...TARGET, versionID: HEAD_ID, contentID: HEAD_CONTENT }} />
      </I18nProvider>,
    )
    expect(textarea().value).toBe("my draft")
    expect(api.listDocumentVersions).toHaveBeenCalledTimes(1)
  })

  it("saves the head kind and parent with the session, never a message", async () => {
    const user = userEvent.setup()
    const api = endpoints()
    renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("# Edited\n")
    await user.click(screen.getByTestId("document-save"))

    await waitFor(() => expect(api.saveVersion).toHaveBeenCalledTimes(1))
    const draft = (api.saveVersion as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as DocumentSaveRequest
    expect(draft).toEqual({
      title: "Quarterly notes",
      kind: "markdown",
      content: "# Edited\n",
      documentID: DOCUMENT_ID,
      parentVersionID: HEAD_ID,
      sessionID: "ses_1",
    })
    expect(draft).not.toHaveProperty("messageID")
    expect(await screen.findByText("Saved as version 2")).toBeInTheDocument()
    expect(screen.getAllByTestId("document-version")).toHaveLength(2)
  })

  it("a stale save keeps the draft and shows both sides", async () => {
    const user = userEvent.setup()
    const api = endpoints({
      saveVersion: vi.fn(async () => ({ ok: false as const, reason: "conflict" as const, conflict: conflict() })),
    })
    renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("my draft")
    await user.click(screen.getByTestId("document-save"))

    const card = await screen.findByTestId("document-conflict")
    expect(textarea().value).toBe("my draft")
    expect(card).toHaveTextContent("Version 3 is now current; your draft is based on version 1.")
    expect(screen.getByTestId("document-conflict-draft")).toHaveTextContent("my draft")
    expect(await screen.findByTestId("document-conflict-current")).toHaveTextContent("# Current head")
    expect(screen.getByTestId("document-save")).toBeDisabled()
  })

  it("loads the current version only after the click", async () => {
    const user = userEvent.setup()
    const list = vi
      .fn<DocumentEndpoints["listDocumentVersions"]>()
      .mockResolvedValueOnce([HEAD])
      .mockResolvedValueOnce([CURRENT, HEAD])
    const api = endpoints({
      listDocumentVersions: list,
      saveVersion: vi.fn(async () => ({ ok: false as const, reason: "conflict" as const, conflict: conflict() })),
    })
    renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("my draft")
    await user.click(screen.getByTestId("document-save"))
    await screen.findByTestId("document-conflict")
    expect(textarea().value).toBe("my draft")

    await user.click(screen.getByTestId("document-load-current"))
    await waitFor(() => expect(textarea().value).toBe(CURRENT_SOURCE))
    expect(screen.queryByTestId("document-conflict")).toBeNull()
  })

  it("keeps my text and saves it on top of the current head", async () => {
    const user = userEvent.setup()
    const save = vi
      .fn<DocumentEndpoints["saveVersion"]>()
      .mockResolvedValueOnce({ ok: false, reason: "conflict", conflict: conflict() })
      .mockResolvedValueOnce({
        ok: true,
        version: version({ versionID: "123e4567-e89b-12d3-a456-426614174009", version: 4 }),
      })
    const api = endpoints({
      saveVersion: save,
      listDocumentVersions: vi
        .fn<DocumentEndpoints["listDocumentVersions"]>()
        .mockResolvedValueOnce([HEAD])
        .mockResolvedValueOnce([CURRENT, HEAD]),
    })
    renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("my draft")
    await user.click(screen.getByTestId("document-save"))
    await screen.findByTestId("document-conflict")

    await user.click(screen.getByTestId("document-save-on-top"))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    const retry = save.mock.calls[1]?.[0] as DocumentSaveRequest
    expect(retry.parentVersionID).toBe(CURRENT_ID)
    expect(retry.content).toBe("my draft")
    expect(await screen.findByText("Saved as version 4")).toBeInTheDocument()
  })

  it("restores an old version as a new version after a confirmation", async () => {
    const user = userEvent.setup()
    const api = endpoints({ listDocumentVersions: vi.fn(async () => [SECOND, HEAD]) })
    renderEditor({ api })
    await waitFor(() => expect(textarea().value).toBe("## Next\n"))

    await user.click(screen.getByRole("button", { name: "Restore version 1" }))
    expect(api.saveVersion).not.toHaveBeenCalled()
    expect(screen.getByText("Restore version 1 as a new version?")).toBeInTheDocument()

    await user.click(screen.getByTestId("document-restore-confirm"))
    await waitFor(() => expect(api.saveVersion).toHaveBeenCalledTimes(1))
    const draft = (api.saveVersion as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as DocumentSaveRequest
    expect(draft.content).toBe(HEAD_SOURCE)
    expect(draft.parentVersionID).toBe(NEXT_ID)
  })

  it("counts UTF-8 bytes against the shared cap", async () => {
    renderEditor()
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("äö")
    expect(screen.getByTestId("document-byte-counter")).toHaveTextContent(
      `${formatBytes(4, "en")} of ${formatBytes(1_048_576, "en")}`,
    )
  })

  it("previews markdown through the renderer", async () => {
    const user = userEvent.setup()
    renderEditor()
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("## Preview heading\n")
    await user.click(screen.getByTestId("document-tab-preview"))
    expect(
      await screen.findByRole("heading", { name: "Preview heading" }, { timeout: 5000 }),
    ).toBeInTheDocument()
  })

  it("previews text as preformatted", async () => {
    const user = userEvent.setup()
    renderEditor({
      target: { ...TARGET, kind: "text" },
      api: endpoints({ listDocumentVersions: vi.fn(async () => [version({ kind: "text" })]) }),
    })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("<b>plain</b>")
    await user.click(screen.getByTestId("document-tab-preview"))
    const preview = screen.getByTestId("document-editor-preview")
    expect(preview.tagName).toBe("PRE")
    expect(preview.textContent).toBe("<b>plain</b>")
  })

  it("refuses html-email: a notice instead of a textarea or save", async () => {
    renderEditor({
      target: { ...TARGET, kind: "html-email" },
      api: endpoints({ listDocumentVersions: vi.fn(async () => [version({ kind: "html-email" })]) }),
    })
    expect(await screen.findByTestId("document-email-read-only")).toBeInTheDocument()
    expect(screen.queryByTestId("document-editor-source")).toBeNull()
    expect(screen.queryByTestId("document-save")).toBeNull()
  })

  it("falls back to the clicked source read-only when the lineage read fails", async () => {
    renderEditor({ api: endpoints({ listDocumentVersions: vi.fn(async () => []) }) })
    expect(await screen.findByTestId("document-read-only")).toBeInTheDocument()
    expect(screen.getByTestId("document-read-only-source")).toHaveTextContent("# Clicked old version")
    expect(screen.queryByTestId("document-editor-source")).toBeNull()
  })

  it("reports a rejected save with a generic message", async () => {
    const user = userEvent.setup()
    renderEditor({ api: endpoints({ saveVersion: vi.fn(async () => ({ ok: false as const, reason: "invalid" as const })) }) })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("too big")
    await user.click(screen.getByTestId("document-save"))
    expect(
      await screen.findByText("The document was rejected. Check its size and content."),
    ).toBeInTheDocument()
  })

})
