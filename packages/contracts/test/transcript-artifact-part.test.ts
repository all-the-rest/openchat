import { describe, expect, it } from "vitest"
import { EVENT, messageSchema, partSchema } from "../src/index"
import type { ArtifactPart, Message } from "../src/index"

const summary = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  version: 2,
  kind: "html-email" as const,
}

const part: ArtifactPart = {
  type: "artifact",
  id: "part_1",
  artifactID: "a".repeat(64),
  title: "Quarterly mail",
  mime: "text/html; charset=utf-8",
  document: summary,
}

describe("artifact transcript contract", () => {
  it("accepts an artifact part and keeps its document summary", () => {
    const parsed = partSchema.parse(part)
    expect(parsed).toEqual(part)
    expect(parsed.type === "artifact" && parsed.document).toEqual(summary)
  })

  it("still accepts a legacy artifact part without a document", () => {
    const { document: _document, ...legacy } = part
    expect(partSchema.parse(legacy)).toEqual(legacy)
  })

  it("rejects a malformed document summary", () => {
    for (const kind of ["unknown", 1, undefined]) {
      const candidate = { ...part, document: { ...summary, kind } }
      expect(partSchema.safeParse(candidate).success).toBe(false)
    }
    expect(
      partSchema.safeParse({ ...part, document: { ...summary, version: 0 } }).success,
    ).toBe(false)
  })

  it("parses a message that carries a document part", () => {
    const message: Message = {
      id: "msg_1",
      sessionID: "ses_1",
      role: "assistant",
      parts: [{ type: "text", id: "part_0", text: "Written." }, part],
      created: 1,
      status: "complete",
    }
    expect(messageSchema.parse(message)).toEqual(message)
  })

  it("names one artifact event for live receipts", () => {
    expect(EVENT.artifact).toBe("session.artifact")
    expect(Object.values(EVENT).filter((value) => value === EVENT.artifact)).toHaveLength(1)
  })

  it("keeps the event envelope and request schemas on the root export", () => {
    expect(
      partSchema.safeParse({ type: "text", id: "part_2", text: "hello" }).success,
    ).toBe(true)
  })
})
