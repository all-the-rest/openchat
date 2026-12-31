import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DocumentEndpoints } from "../src/api/documents"
import {
  CURRENT,
  CURRENT_CONTENT,
  CURRENT_SOURCE,
  HEAD,
  HEAD_SOURCE,
  conflict,
  endpoints,
  renderEditor,
  textarea,
  type,
} from "./document-editor-harness"

beforeEach(() => {
  vi.restoreAllMocks()
})

describe("document editor errors", () => {
  it("shows a fixed error instead of an empty editor when the head source is unreadable", async () => {
    renderEditor({ read: vi.fn(async () => null) })
    expect(await screen.findByTestId("document-source-error")).toHaveTextContent(
      "The document source could not be loaded.",
    )
    expect(screen.queryByTestId("document-editor-source")).toBeNull()
    expect(screen.getByTestId("document-retry")).toBeInTheDocument()
  })

  it("shows a fixed error in the read-only fallback and retries the lineage", async () => {
    const user = userEvent.setup()
    const list = vi
      .fn<DocumentEndpoints["listDocumentVersions"]>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([HEAD])
    const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(HEAD_SOURCE)
    renderEditor({ api: endpoints({ listDocumentVersions: list }), read })

    expect(await screen.findByTestId("document-read-only-error")).toHaveTextContent(
      "The document source could not be loaded.",
    )
    await user.click(screen.getByTestId("document-retry"))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(await screen.findByTestId("document-editor-source")).toHaveValue(HEAD_SOURCE)
  })

  it("disables save for an empty draft and says why", async () => {
    renderEditor()
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("   ")
    expect(screen.getByTestId("document-save")).toBeDisabled()
    expect(screen.getByTestId("document-empty-hint")).toHaveTextContent(
      "The document is empty. Write something before saving.",
    )
    await type("content")
    expect(screen.getByTestId("document-save")).not.toBeDisabled()
    expect(screen.queryByTestId("document-empty-hint")).toBeNull()
  })

  it("keeps the conflict when the current source cannot be read", async () => {
    const user = userEvent.setup()
    let release!: (value: string | null) => void
    let currentReads = 0
    const read = vi.fn(async (contentID: string) => {
      if (contentID !== CURRENT_CONTENT) return HEAD_SOURCE
      currentReads += 1
      if (currentReads === 1) return CURRENT_SOURCE
      return await new Promise<string | null>((resolve) => (release = resolve))
    })
    const api = endpoints({
      listDocumentVersions: vi
        .fn<DocumentEndpoints["listDocumentVersions"]>()
        .mockResolvedValueOnce([HEAD])
        .mockResolvedValueOnce([CURRENT, HEAD]),
      saveVersion: vi.fn(async () => ({ ok: false as const, reason: "conflict" as const, conflict: conflict() })),
    })
    renderEditor({ api, read })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("my draft")
    await user.click(screen.getByTestId("document-save"))
    expect(await screen.findByTestId("document-conflict-current")).toHaveTextContent(
      "# Current head",
    )

    await user.click(screen.getByTestId("document-load-current"))
    await waitFor(() => expect(screen.getByTestId("document-load-current")).toBeDisabled())
    release(null)
    await waitFor(() => expect(screen.getByTestId("document-load-current")).not.toBeDisabled())
    expect(screen.getByTestId("document-conflict")).toBeInTheDocument()
    expect(textarea().value).toBe("my draft")
  })

  it("reports an unreadable conflict head instead of loading forever", async () => {
    const user = userEvent.setup()
    const api = endpoints({
      saveVersion: vi.fn(async () => ({ ok: false as const, reason: "conflict" as const, conflict: conflict() })),
    })
    const read = vi.fn(async (contentID: string) =>
      contentID === CURRENT_CONTENT ? null : HEAD_SOURCE,
    )
    renderEditor({ api, read })
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    await type("my draft")
    await user.click(screen.getByTestId("document-save"))
    expect(await screen.findByTestId("document-conflict-current-error")).toHaveTextContent(
      "The document source could not be loaded.",
    )
    expect(screen.queryByText("Loading artifact…")).toBeNull()
  })

  it("connects each tab to its panel and moves with arrow keys", async () => {
    const user = userEvent.setup()
    renderEditor()
    await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
    const sourceTab = screen.getByTestId("document-tab-source")
    const previewTab = screen.getByTestId("document-tab-preview")
    expect(sourceTab).toHaveAttribute("aria-selected", "true")
    expect(sourceTab).toHaveAttribute("aria-controls", screen.getByRole("tabpanel").id)
    expect(sourceTab).toHaveAttribute("tabindex", "0")
    expect(previewTab).toHaveAttribute("tabindex", "-1")

    previewTab.focus()
    await user.keyboard("{ArrowLeft}")
    expect(sourceTab).toHaveAttribute("aria-selected", "true")
    expect(document.activeElement).toBe(sourceTab)
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", sourceTab.id)

    await user.keyboard("{ArrowRight}")
    expect(previewTab).toHaveAttribute("aria-selected", "true")
    expect(document.activeElement).toBe(previewTab)
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", previewTab.id)
  })
})
