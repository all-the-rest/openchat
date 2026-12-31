import { fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DocumentSaveRequest } from "../src/api/documents"
import {
  DOCUMENT_ID,
  HEAD,
  HEAD_CONTENT,
  HEAD_ID,
  NEXT_CONTENT,
  NEXT_ID,
  TARGET,
  conflict,
  endpoints,
  renderEditor,
  sources,
  version,
} from "./document-editor-harness"

const EMAIL_SOURCE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Quarterly notes</title>
<style>h1 { color: #333 }</style>
</head>
<body style="margin:0">
<h1>Quarterly notes</h1>
<p>First paragraph.</p>
</body>
</html>
`

const EMAIL_VERSION = version({
  kind: "html-email",
  mime: "text/html; charset=utf-8",
})
const EMAIL_SAVED = version({
  versionID: NEXT_ID,
  contentID: NEXT_CONTENT,
  version: 2,
  parentVersionID: HEAD_ID,
  kind: "html-email",
  mime: "text/html; charset=utf-8",
})

function renderEmail(overrides: Parameters<typeof renderEditor>[0] = {}) {
  return renderEditor({
    target: { ...TARGET, kind: "html-email" },
    api: endpoints({ listDocumentVersions: vi.fn(async () => [EMAIL_VERSION]) }),
    read: sources({ [HEAD_CONTENT]: EMAIL_SOURCE, [TARGET.contentID]: EMAIL_SOURCE }),
    ...overrides,
  })
}

function savedDraft(api: ReturnType<typeof endpoints>): DocumentSaveRequest {
  return (api.saveVersion as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as DocumentSaveRequest
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("email host card", () => {
  it("shows the structured form instead of the read-only refusal", async () => {
    renderEmail()
    expect(await screen.findByTestId("email-subject")).toHaveValue("Quarterly notes")
    expect(screen.getByTestId("email-body")).toHaveValue("\n<h1>Quarterly notes</h1>\n<p>First paragraph.</p>\n")
    expect(screen.queryByTestId("document-email-read-only")).toBeNull()
    expect(screen.queryByTestId("document-editor-source")).toBeNull()
  })

  it("defaults to a bridge-free sandboxed preview and keeps the source behind a tab", async () => {
    renderEmail()
    const frame = await screen.findByTestId("email-preview")
    expect(screen.getByTestId("email-tab-preview")).toHaveAttribute("aria-selected", "true")
    expect(frame.getAttribute("sandbox")).toBe("")
    expect(frame).not.toHaveAttribute("src")
    // Passive subresources (tracking pixels) must not fire from the preview.
    expect(frame.getAttribute("srcdoc")).toContain(
      'http-equiv="Content-Security-Policy"',
    )
    expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'")
    expect(frame.getAttribute("srcdoc")).toContain("<title>Quarterly notes</title>")
    expect(screen.queryByTestId("email-source")).toBeNull()

    fireEvent.click(screen.getByTestId("email-tab-source"))
    expect(screen.getByTestId("email-source")).toHaveTextContent("<!doctype html>")
  })

  it("writes the subject into the title and the body into the document", async () => {    renderEmail()
    await screen.findByTestId("email-subject")
    fireEvent.change(screen.getByTestId("email-subject"), { target: { value: "New subject" } })
    fireEvent.change(screen.getByTestId("email-body"), { target: { value: "<p>New body</p>" } })
    const frame = screen.getByTestId("email-preview")
    expect(frame.getAttribute("srcdoc")).toContain("<title>New subject</title>")
    expect(frame.getAttribute("srcdoc")).toContain("<style>h1 { color: #333 }</style>")
    expect(frame.getAttribute("srcdoc")).toContain("<p>New body</p>")
    expect(frame.getAttribute("srcdoc")).not.toContain("First paragraph.")
  })

  it("saves the rebuilt document as a new version with parent=head", async () => {
    const user = userEvent.setup()
    const api = endpoints({
      listDocumentVersions: vi.fn(async () => [EMAIL_VERSION]),
      saveVersion: vi.fn(async () => ({ ok: true as const, version: EMAIL_SAVED })),
    })
    renderEmail({ api })
    await screen.findByTestId("email-subject")
    fireEvent.change(screen.getByTestId("email-subject"), { target: { value: "Saved subject" } })
    await user.click(screen.getByTestId("document-save"))

    await waitFor(() => expect(api.saveVersion).toHaveBeenCalledTimes(1))
    const draft = savedDraft(api)
    expect(draft).toMatchObject({
      title: "Quarterly notes",
      kind: "html-email",
      documentID: DOCUMENT_ID,
      parentVersionID: HEAD_ID,
      sessionID: "ses_1",
    })
    expect(draft).not.toHaveProperty("messageID")
    expect(draft.content).toContain("<title>Saved subject</title>")
    expect(draft.content).toContain("<style>h1 { color: #333 }</style>")
    expect(await screen.findByText("Saved as version 2")).toBeInTheDocument()
  })

  it("never writes the recipients into the stored bytes", async () => {
    const user = userEvent.setup()
    const api = endpoints({
      listDocumentVersions: vi.fn(async () => [EMAIL_VERSION]),
      saveVersion: vi.fn(async () => ({ ok: true as const, version: EMAIL_SAVED })),
    })
    renderEmail({ api })
    await screen.findByTestId("email-subject")
    fireEvent.change(screen.getByTestId("email-to"), { target: { value: "alice@example.test" } })
    fireEvent.change(screen.getByTestId("email-cc"), { target: { value: "carol@example.test" } })
    fireEvent.change(screen.getByTestId("email-subject"), { target: { value: "Hello" } })
    await user.click(screen.getByTestId("document-save"))

    await waitFor(() => expect(api.saveVersion).toHaveBeenCalledTimes(1))
    const content = savedDraft(api).content
    expect(content).not.toContain("alice@example.test")
    expect(content).not.toContain("carol@example.test")
  })

  it("shows the shared conflict UI on a stale save and keeps the draft", async () => {
    const user = userEvent.setup()
    const api = endpoints({
      listDocumentVersions: vi.fn(async () => [EMAIL_VERSION]),
      saveVersion: vi.fn(async () => ({
        ok: false as const,
        reason: "conflict" as const,
        conflict: conflict(),
      })),
    })
    renderEmail({ api })
    await screen.findByTestId("email-subject")
    fireEvent.change(screen.getByTestId("email-subject"), { target: { value: "My subject" } })
    await user.click(screen.getByTestId("document-save"))

    expect(await screen.findByTestId("document-conflict")).toBeInTheDocument()
    expect(screen.getByTestId("email-subject")).toHaveValue("My subject")
    expect(screen.getByTestId("document-save")).toBeDisabled()
  })

  it("copies the headers and the document and announces it politely", async () => {
    const writeText = vi.fn(async (_text: string) => undefined)
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText, readText: vi.fn(async () => "") },
    })
    renderEmail()
    await screen.findByTestId("email-subject")
    fireEvent.change(screen.getByTestId("email-to"), { target: { value: "alice@example.test" } })
    fireEvent.click(screen.getByTestId("email-copy"))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const copied = writeText.mock.calls[0]?.[0] ?? ""
    expect(copied.startsWith("To: alice@example.test\nSubject: Quarterly notes\n\n")).toBe(true)
    expect(copied).toContain("<!doctype html>")
    expect(await screen.findByText("Copied")).toBeInTheDocument()
  })

  it("builds the mail app target from the live fields", async () => {
    renderEmail()
    await screen.findByTestId("email-subject")
    fireEvent.change(screen.getByTestId("email-to"), { target: { value: "alice@example.test" } })
    fireEvent.change(screen.getByTestId("email-subject"), { target: { value: "Hello" } })
    const href = screen.getByTestId("email-open-in-mail").getAttribute("href") ?? ""
    expect(href.startsWith("mailto:alice%40example.test?")).toBe(true)
    expect(href).toContain("subject=Hello")
    expect(href).toContain("body=Quarterly%20notes")
  })

  it("keeps the source fallback when the lineage read fails", async () => {
    renderEmail({ api: endpoints({ listDocumentVersions: vi.fn(async () => []) }) })
    expect(await screen.findByTestId("document-read-only")).toBeInTheDocument()
    expect(screen.getByTestId("document-read-only-source")).toHaveTextContent("<!doctype html>")
    expect(screen.queryByTestId("email-subject")).toBeNull()
  })

  it("shows the source when the email has no readable body", async () => {
    const source = "<!doctype html><html><head><title>No body</title></head></html>"
    renderEmail({
      read: sources({ [HEAD_CONTENT]: source, [TARGET.contentID]: source }),
    })
    expect(await screen.findByTestId("email-unreadable")).toBeInTheDocument()
    expect(screen.getByTestId("email-unreadable-source")).toHaveTextContent(source)
    expect(screen.queryByTestId("email-subject")).toBeNull()
  })

  it("does not render the revision action for email", async () => {
    renderEmail()
    await screen.findByTestId("email-subject")
    expect(screen.queryByTestId("document-ask-revision")).toBeNull()
  })
})
