import { describe, expect, it } from "vitest"
import {
  documentReference,
  hasDocumentReference,
  insertDocumentReference,
  parseDocumentReferences,
} from "../src/chat/document-ref"

const DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174000"
const OTHER_ID = "123e4567-e89b-12d3-a456-426614174010"
const reference = { documentID: DOCUMENT_ID, version: 2 }
const TOKEN = `@doc:${DOCUMENT_ID}@v2`

describe("document reference", () => {
  it("formats one stable token", () => {
    expect(documentReference(reference)).toBe(TOKEN)
  })

  it("round-trips the token through the parser", () => {
    expect(parseDocumentReferences(`Revise "Notes" (${TOKEN}).`)).toEqual([reference])
    expect(parseDocumentReferences(documentReference(reference))).toEqual([reference])
  })

  it("parses several references in reading order and drops duplicates", () => {
    const text = `${TOKEN} then @doc:${OTHER_ID}@v1 and ${TOKEN} again`
    expect(parseDocumentReferences(text)).toEqual([
      reference,
      { documentID: OTHER_ID, version: 1 },
    ])
  })

  it("ignores malformed tokens", () => {
    for (const text of [
      "@doc:not-an-id@v1",
      `@doc:${DOCUMENT_ID}@v0`,
      `@doc:${DOCUMENT_ID}@v1.5`,
      `@doc:${DOCUMENT_ID}@v`,
      `@doc:${DOCUMENT_ID}`,
      `@doc:${DOCUMENT_ID}@`,
    ]) {
      expect(parseDocumentReferences(text)).toEqual([])
    }
  })

  it("recognises only the same document and version", () => {
    expect(hasDocumentReference(TOKEN, reference)).toBe(true)
    expect(hasDocumentReference(TOKEN, { ...reference, version: 3 })).toBe(false)
    expect(hasDocumentReference(TOKEN, { ...reference, documentID: OTHER_ID })).toBe(false)
  })

  it("appends a block below an existing draft", () => {
    expect(insertDocumentReference("please polish", reference, `Block ${TOKEN}`)).toBe(
      `please polish\n\nBlock ${TOKEN}`,
    )
  })

  it("guarantees the token in a custom block", () => {
    expect(insertDocumentReference("", reference, "Block")).toBe(`Block ${TOKEN}`)
  })

  it("uses the token alone for an empty draft", () => {
    expect(insertDocumentReference("", reference)).toBe(TOKEN)
  })

  it("is idempotent for the same document and version", () => {
    const once = insertDocumentReference("hello", reference, "Block")
    expect(insertDocumentReference(once, reference, "Other block")).toBe(once)
  })

  it("appends again when the version moved on", () => {
    const once = insertDocumentReference("", reference)
    const next = insertDocumentReference(once, { ...reference, version: 3 })
    expect(next).toBe(`${TOKEN}\n\n@doc:${DOCUMENT_ID}@v3`)
  })
})
