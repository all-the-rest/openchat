import { expect, test } from "./native-fixture"
import {
  E2E_DOCUMENT_TOKEN,
  FAKE_REVISION_DOCUMENT_ID,
  FAKE_REVISION_MARKDOWN,
  FAKE_REVISION_SESSION_ID,
  FAKE_REVISION_TITLE,
  FAKE_REVISION_VERSION_ID,
} from "./artifact-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Slice 4 end to end against the fake backend and the real document store:
 * the panel inserts a visible reference into the composer, the agent side
 * reads that document and writes the next version, and the panel lists both.
 *
 * The fake stack runs no agent process, so this spec plays the agent's two
 * calls against the real internal routes (the same contract the MCP tools
 * use): read the referenced lineage, then write against the head. The chat
 * and lineage are the slice-4 seed, never the slice-2/3 ones.
 */
const CHAT_URL = `/c/${FAKE_REVISION_SESSION_ID}`
const INTERNAL_URL = "http://127.0.0.1:8787/internal/artifacts/documents"
const TOKEN = { authorization: `Bearer ${E2E_DOCUMENT_TOKEN}` }
const NEXT_MARKDOWN = "# Revision loop fixture\n\nSecond paragraph, shorter.\n"

test("a revision reference is read back and the next version is written", async ({
  page,
  request,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)

  await page.getByTestId("document-part-edit").first().press("Enter")
  const editorSource = page.getByTestId("document-editor-source").locator("textarea")
  await expect(editorSource).toHaveValue(FAKE_REVISION_MARKDOWN)

  // The panel action names the head in plain text: no hidden state.
  await page.getByTestId("document-revision-instruction").locator("input").fill("Make it shorter.")
  await page.getByTestId("document-ask-revision").press("Enter")
  // The editor is a modal; return to chat to expose its updated draft.
  await page.getByTestId("session-files-toggle").press("Enter")
  const composer = page.getByTestId("composer").locator("textarea")
  await expect(composer).toHaveValue(new RegExp(`@doc:${FAKE_REVISION_DOCUMENT_ID}@v1`))
  await expect(composer).toHaveValue(/Make it shorter\./)

  await page.getByTestId("send").press("Enter")
  await expect(composer).toHaveValue("")

  // The agent reads the referenced version...
  const read = await request.get(`${INTERNAL_URL}/${FAKE_REVISION_DOCUMENT_ID}`, {
    headers: TOKEN,
  })
  expect(read.status()).toBe(200)
  const document = await read.json()
  expect(document).toMatchObject({
    documentID: FAKE_REVISION_DOCUMENT_ID,
    versionID: FAKE_REVISION_VERSION_ID,
    version: 1,
    kind: "markdown",
    title: FAKE_REVISION_TITLE,
    content: FAKE_REVISION_MARKDOWN,
    head: { versionID: FAKE_REVISION_VERSION_ID, version: 1 },
  })

  // ...and writes the next version against the head the read named.
  const write = await request.post(INTERNAL_URL, {
    headers: { ...TOKEN, "content-type": "application/json" },
    data: {
      title: FAKE_REVISION_TITLE,
      kind: "markdown",
      content: NEXT_MARKDOWN,
      documentID: FAKE_REVISION_DOCUMENT_ID,
      parentVersionID: document.head.versionID,
    },
  })
  expect(write.status()).toBe(201)

  // Reopening shows the new head and the full lineage.
  await page.reload()
  await page.getByTestId("document-part-edit").first().press("Enter")
  await expect(editorSource).toHaveValue(NEXT_MARKDOWN)
  await expect(page.getByTestId("document-version")).toHaveCount(2)
  await expect(page.getByTestId("document-version").first()).toContainText("Version 2")
  await expect(page.getByTestId("document-current-badge")).toHaveCount(1)

  expect(external).toEqual([])
})
