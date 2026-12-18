import { expect, test, type Page } from "@playwright/test"
import {
  E2E_DOCUMENT_TOKEN,
  FAKE_DOCUMENT_SESSION_ID,
  FAKE_EDITOR_DOCUMENT_ID,
  FAKE_EDITOR_MARKDOWN,
  FAKE_EDITOR_SESSION_ID,
  FAKE_EDITOR_TITLE,
  FAKE_EDITOR_VERSION_ID,
} from "./artifact-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Slice 3 end to end against the fake backend and the real document store:
 * the side-panel editor saves, a stale save conflicts instead of overwriting,
 * "save on top" retries against the head, and restore writes a new version.
 * html-email never offers Edit, and the full-screen sheet returns focus.
 */
const CHAT_URL = `/c/${FAKE_EDITOR_SESSION_ID}`
const INTERNAL_URL = "http://127.0.0.1:8787/internal/artifacts/documents"
const AGENT_VERSION = "## Agent version two\n"
const DRAFT = "# My draft\n\nEdited in the panel.\n"

async function openEditor(page: Page) {
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)
  const edit = page.getByTestId("document-part-edit").first()
  await edit.click()
  await expect(page.getByTestId("document-editor-source")).toHaveValue(FAKE_EDITOR_MARKDOWN)
}

test.describe.configure({ mode: "serial" })

test("a stale save conflicts, saves on top and restores an old version", async ({
  page,
  request,
}) => {
  const external = guardExternalRequests(page)
  await openEditor(page)

  const source = page.getByTestId("document-editor-source")
  await source.fill(DRAFT)

  // A concurrent writer advances the head while the panel still holds v1.
  const write = await request.post(INTERNAL_URL, {
    headers: {
      authorization: `Bearer ${E2E_DOCUMENT_TOKEN}`,
      "content-type": "application/json",
    },
    data: {
      title: FAKE_EDITOR_TITLE,
      kind: "markdown",
      content: AGENT_VERSION,
      documentID: FAKE_EDITOR_DOCUMENT_ID,
      parentVersionID: FAKE_EDITOR_VERSION_ID,
    },
  })
  expect(write.status()).toBe(201)

  await page.getByTestId("document-save").click()
  const conflict = page.getByTestId("document-conflict")
  await expect(conflict).toBeVisible()
  await expect(conflict).toContainText("Version 2 is now current")
  await expect(page.getByTestId("document-conflict-draft")).toContainText("Edited in the panel.")
  await expect(page.getByTestId("document-conflict-current")).toContainText("Agent version two")
  // The refused draft is never replaced by the conflict.
  await expect(source).toHaveValue(DRAFT)

  await page.getByTestId("document-save-on-top").click()
  await expect(page.getByText("Saved as version 3")).toBeVisible()
  await expect(page.getByTestId("document-current-badge")).toHaveCount(1)

  await page.getByRole("button", { name: "Restore version 1" }).click()
  await expect(page.getByText("Restore version 1 as a new version?")).toBeVisible()
  await page.getByTestId("document-restore-confirm").click()
  await expect(page.getByText("Saved as version 4")).toBeVisible()
  await expect(source).toHaveValue(FAKE_EDITOR_MARKDOWN)

  expect(external).toEqual([])
})

test("html-email has no Edit action and the full-screen sheet returns focus", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await login(page)

  await page.goto(`/c/${FAKE_DOCUMENT_SESSION_ID}`)
  const emailPart = page.getByTestId("document-part").first()
  await expect(emailPart).toBeVisible()
  await expect(emailPart.getByTestId("document-part-edit")).toHaveCount(0)

  await page.goto(CHAT_URL)
  const edit = page.getByTestId("document-part-edit").first()
  await edit.click()
  const panel = page.getByTestId("session-files-panel")
  await expect(panel).toHaveAttribute("data-presentation", "fullscreen")
  await expect(panel).toHaveAttribute("role", "dialog")
  await expect(page.getByTestId("document-editor-source")).toBeVisible()

  await page.getByTestId("session-files-panel-back").click()
  await expect(panel).toHaveCount(0)
  await expect(edit).toBeFocused()

  expect(external).toEqual([])
})
