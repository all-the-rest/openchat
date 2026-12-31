import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it } from "vitest"
import { readDraft, writeDraft } from "../src/chat/drafts"
import { documentReference } from "../src/chat/document-ref"
import {
  DOCUMENT_ID,
  HEAD,
  HEAD_SOURCE,
  renderEditor,
  textarea,
} from "./document-editor-harness"

const SESSION = "ses_1"
const TOKEN = documentReference({ documentID: DOCUMENT_ID, version: HEAD.version })

beforeEach(() => {
  localStorage.clear()
})

async function openEditor() {
  renderEditor()
  await waitFor(() => expect(textarea().value).toBe(HEAD_SOURCE))
}

describe("document revision action", () => {
  it("inserts the reference and the optional instruction into the composer draft", async () => {
    const user = userEvent.setup()
    await openEditor()

    await user.type(screen.getByTestId("document-revision-instruction"), "Shorten it.")
    await user.click(screen.getByTestId("document-ask-revision"))

    const draft = readDraft(SESSION)
    expect(draft).toContain('Revise "Quarterly notes"')
    expect(draft).toContain(TOKEN)
    expect(draft.endsWith("Shorten it.")).toBe(true)
    // The instruction field is a one-shot input, not hidden state.
    expect(screen.getByTestId("document-revision-instruction")).toHaveValue("")
  })

  it("keeps an existing prompt above the inserted block", async () => {
    const user = userEvent.setup()
    writeDraft(SESSION, "Please polish this")
    await openEditor()

    await user.click(screen.getByTestId("document-ask-revision"))

    const draft = readDraft(SESSION)
    expect(draft.startsWith("Please polish this\n\n")).toBe(true)
    expect(draft).toContain(TOKEN)
  })

  it("does not duplicate the same reference when clicked twice", async () => {
    const user = userEvent.setup()
    await openEditor()

    await user.click(screen.getByTestId("document-ask-revision"))
    const once = readDraft(SESSION)
    await user.type(screen.getByTestId("document-revision-instruction"), "Second thought.")
    await user.click(screen.getByTestId("document-ask-revision"))

    expect(readDraft(SESSION)).toBe(once)
    // The no-op must not swallow the typed instruction.
    expect(screen.getByTestId("document-revision-instruction")).toHaveValue("Second thought.")
  })
})
