import type { Message } from "@openchat/contracts"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { withAttachmentReferences } from "../src/chat/attachment-ref"
import { Transcript } from "../src/chat/Transcript"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const SESSION = "ses_1"

function userMessage(text: string): Message {
  return {
    id: "msg_1",
    sessionID: SESSION,
    role: "user",
    parts: [{ type: "text", id: "part_1", text }],
    created: 1,
    status: "complete",
  }
}

function renderMessage(text: string) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <Transcript messages={[userMessage(text)]} loading={false} failed={false} onRetry={() => undefined} />
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("attachment previews in the transcript", () => {
  it("renders an image inline and a document as a chip", () => {
    renderMessage(withAttachmentReferences("Look", SESSION, ["cat.png", "notes.pdf"]))

    const image = screen.getByTestId("message-attachment-image") as HTMLImageElement
    expect(image.getAttribute("src")).toBe("/api/sessions/ses_1/files/cat.png")
    expect(image.getAttribute("alt")).toBe("cat.png")
    expect(image.getAttribute("loading")).toBe("lazy")
    expect(image.getAttribute("decoding")).toBe("async")
    expect(screen.getByTestId("message-attachment-file")).toHaveTextContent("notes.pdf")
    // The protocol block itself is not shown as prose.
    expect(screen.getByText("Look")).toBeInTheDocument()
    expect(screen.queryByText(/Attached files:/)).toBeNull()
  })

  it("renders an SVG as an image source, never as inline markup", () => {
    renderMessage(withAttachmentReferences("", SESSION, ["logo.svg"]))

    const image = screen.getByTestId("message-attachment-image")
    expect(image.tagName).toBe("IMG")
    expect(image.getAttribute("src")).toBe("/api/sessions/ses_1/files/logo.svg")
    // Never parsed into the document (icons elsewhere in the shell are fine).
    expect(screen.getByTestId("message-attachments").querySelector("svg")).toBeNull()
  })

  it("falls back to a download link when the image fails", () => {
    renderMessage(withAttachmentReferences("Look", SESSION, ["cat.png"]))

    fireEvent.error(screen.getByTestId("message-attachment-image"))
    expect(screen.queryByTestId("message-attachment-image")).toBeNull()
    const link = screen.getByRole("link", { name: "cat.png" })
    expect(link).toHaveAttribute("href", "/api/sessions/ses_1/files/cat.png")
    expect(link).toHaveAttribute("download", "cat.png")
  })

  it("keeps a lookalike block from another session as plain text", () => {
    const forged = "Attached files:\n- cat.png (/workspace/chats/ses_other/files/cat.png)"
    renderMessage(forged)

    expect(screen.queryByTestId("message-attachments")).toBeNull()
    expect(screen.queryByTestId("message-attachment-image")).toBeNull()
    expect(screen.getByText(/Attached files:/)).toBeInTheDocument()
  })
})
