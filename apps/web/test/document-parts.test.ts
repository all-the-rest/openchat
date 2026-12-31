import type { DocumentVersionResponse, Message } from "@openchat/contracts"
import { describe, expect, it } from "vitest"
import { documentPart, documentPartID, mergeDocumentParts } from "../src/state/documentParts"

const version = (overrides: Partial<DocumentVersionResponse> = {}): DocumentVersionResponse => ({
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  contentID: "a".repeat(64),
  version: 1,
  kind: "markdown",
  sessionID: "ses_1",
  messageID: "msg_1",
  createdAt: "2026-12-17T12:00:00.000Z",
  title: "Report",
  bytes: 7,
  mime: "text/markdown; charset=utf-8",
  url: "https://artifacts.example.test/a/" + "a".repeat(64) + "?exp=1&sig=" + "s".repeat(43),
  expiresAt: "2099-01-01T00:00:00.000Z",
  ...overrides,
})

const message = (id = "msg_1", sessionID = "ses_1"): Message => ({
  id,
  sessionID,
  role: "assistant",
  parts: [{ type: "text", id: "text_1", text: "Written." }],
  created: 1,
  status: "complete",
})

describe("durable document parts", () => {
  it("derives one part from a stored version with a stable id", () => {
    const part = documentPart(version())
    expect(part).toEqual({
      type: "artifact",
      id: documentPartID(version().versionID),
      artifactID: version().contentID,
      title: "Report",
      mime: "text/markdown; charset=utf-8",
      document: {
        documentID: version().documentID,
        versionID: version().versionID,
        version: 1,
        kind: "markdown",
      },
    })
  })

  it("merges a reload into its message without mutating the input", () => {
    const messages = [message()]
    const next = mergeDocumentParts(messages, [version()])
    expect(messages[0]?.parts).toHaveLength(1)
    expect(next[0]?.parts).toHaveLength(2)
    expect(next[0]?.parts[1]).toEqual(documentPart(version()))
  })

  it("does not duplicate a live receipt of the same version", () => {
    const live: Message = { ...message(), parts: [documentPart(version())] }
    expect(mergeDocumentParts([live], [version()])[0]?.parts).toHaveLength(1)
  })

  it("orders several versions oldest first", () => {
    const next = mergeDocumentParts([message()], [
      version({ version: 2, versionID: "v2".padEnd(36, "0") }),
      version(),
    ])
    const ids = next[0]?.parts.slice(1).map((part) =>
      part.type === "artifact" ? part.document?.version : undefined,
    )
    expect(ids).toEqual([1, 2])
  })

  it("keys on session and message and ignores versions without provenance", () => {
    const messages = [message("msg_1", "ses_1"), message("msg_1", "ses_2")]
    const next = mergeDocumentParts(messages, [
      version(),
      version({ sessionID: "" }),
      version({ messageID: "" }),
    ])
    expect(next[0]?.parts).toHaveLength(2)
    expect(next[1]?.parts).toHaveLength(1)
    expect(next).not.toBe(messages)
  })

  it("returns the original array when there is nothing to merge", () => {
    const messages = [message()]
    expect(mergeDocumentParts(messages, [])).toBe(messages)
  })
})
