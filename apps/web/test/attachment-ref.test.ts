import { describe, expect, it } from "vitest"
import {
  attachmentFilePath,
  formatAttachmentReferences,
  isImageFileName,
  parseAttachmentReferences,
  withAttachmentReferences,
} from "../src/chat/attachment-ref"

const SESSION = "ses_123"

describe("attachment references", () => {
  it("builds the container path from the stored name", () => {
    expect(attachmentFilePath(SESSION, "report.pdf")).toBe(
      "/workspace/chats/ses_123/files/report.pdf",
    )
  })

  it("renders one line per stored name", () => {
    expect(formatAttachmentReferences(SESSION, ["report.pdf", "notes.txt"])).toBe(
      "Attached files:\n" +
        "- report.pdf (/workspace/chats/ses_123/files/report.pdf)\n" +
        "- notes.txt (/workspace/chats/ses_123/files/notes.txt)",
    )
  })

  it("returns nothing when no file was attached", () => {
    expect(formatAttachmentReferences(SESSION, [])).toBe("")
  })

  it("appends the block after the typed prompt", () => {
    expect(withAttachmentReferences("Summarize this", SESSION, ["report.pdf"])).toBe(
      "Summarize this\n\n" +
        "Attached files:\n" +
        "- report.pdf (/workspace/chats/ses_123/files/report.pdf)",
    )
  })

  it("leaves the prompt alone when there is no block", () => {
    expect(withAttachmentReferences("Hello", SESSION, [])).toBe("Hello")
  })

  it("uses the stored name, never a client path", () => {
    const block = formatAttachmentReferences(SESSION, ["scan-1.png"])
    expect(block).not.toContain("Users")
    expect(block).not.toContain("private/var")
    expect(block).toContain("/workspace/chats/ses_123/files/scan-1.png")
  })
})

describe("attachment block parsing", () => {
  it("splits the verified block off the prompt", () => {
    const text = withAttachmentReferences("Look", SESSION, ["cat.png", "notes.pdf"])
    expect(parseAttachmentReferences(text, SESSION)).toEqual({
      prompt: "Look",
      names: ["cat.png", "notes.pdf"],
    })
  })

  it("accepts a block without a prompt", () => {
    expect(
      parseAttachmentReferences(formatAttachmentReferences(SESSION, ["a.txt"]), SESSION),
    ).toEqual({ prompt: "", names: ["a.txt"] })
  })

  it("rejects a block whose path belongs to another session", () => {
    const text = formatAttachmentReferences("ses_other", ["cat.png"])
    expect(parseAttachmentReferences(text, SESSION)).toBeNull()
  })

  it("ignores prose and malformed lines", () => {
    expect(parseAttachmentReferences("hello", SESSION)).toBeNull()
    expect(parseAttachmentReferences("Attached files:\n- x (y)", SESSION)).toBeNull()
    expect(parseAttachmentReferences("Attached files:\nnot a file line", SESSION)).toBeNull()
  })

  it("knows which stored names the BFF serves as images", () => {
    for (const name of ["a.png", "b.JPG", "c.svg", "d.webp", "e.gif", "f.jpeg"]) {
      expect(isImageFileName(name)).toBe(true)
    }
    for (const name of ["a.pdf", "b.txt", "noext", ".png"]) {
      expect(isImageFileName(name)).toBe(false)
    }
  })
})
