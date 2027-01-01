import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
import {
  E2E_DOCUMENT_TOKEN,
  FAKE_DOCUMENT_ID,
  FAKE_DOCUMENT_HTML,
  FAKE_DOCUMENT_TITLE,
  FAKE_DOCUMENT_MESSAGE_ID,
  FAKE_DOCUMENT_SESSION_ID,
  FAKE_DOCUMENT_VERSION_ID,
} from "./artifact-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Slice 2 end to end against the fake backend and the real artifact host.
 * One document version is seeded on disk (durable reload), the next is written
 * through the bearer-gated internal route (live part + version naming). No
 * request leaves the local deployment.
 */
const CHAT_URL = `/c/${FAKE_DOCUMENT_SESSION_ID}`
const INTERNAL_URL = "http://127.0.0.1:8787/internal/artifacts/documents"
const V2_HTML = "<!doctype html><html><body>version two</body></html>"

// Both tests share one seeded document and its on-disk lineage. Serial mode
// keeps the first test's single-version assertions ahead of the second test's
// durable version-two write.
test.describe.configure({ mode: "serial" })

test("downloads the seeded document directly at mobile width and renders it after reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)

  const part = page.getByTestId("document-part")
  await expect(part).toContainText("Document part fixture")
  await expect(part).toContainText("Version 1")
  await expect(part).toContainText("HTML email")
  const frame = part.getByTestId("artifact-frame")
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts")
  expect(await frame.getAttribute("sandbox")).not.toContain("allow-same-origin")

  const downloadPromise = page.waitForEvent("download")
  await part.getByTestId("document-part-download").click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe(`${FAKE_DOCUMENT_TITLE}.html`)
  const path = await download.path()
  expect(path).not.toBeNull()
  await expect(readFile(path ?? "", "utf8")).resolves.toBe(FAKE_DOCUMENT_HTML)

  await page.reload()
  await expect(page.getByTestId("document-part")).toContainText("Version 1")
  expect(external).toEqual([])
})

test("a document write becomes a live part and survives reload as version two", async ({
  page,
  request,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)
  await expect(page.getByTestId("document-part")).toContainText("Version 1")

  const response = await request.post(INTERNAL_URL, {
    headers: {
      authorization: `Bearer ${E2E_DOCUMENT_TOKEN}`,
      "content-type": "application/json",
    },
    data: {
      title: "Document part fixture",
      kind: "html-email",
      content: V2_HTML,
      documentID: FAKE_DOCUMENT_ID,
      parentVersionID: FAKE_DOCUMENT_VERSION_ID,
      sessionID: FAKE_DOCUMENT_SESSION_ID,
      messageID: FAKE_DOCUMENT_MESSAGE_ID,
    },
  })
  expect(response.status()).toBe(201)
  const receipt = await response.json()
  expect(receipt.document).toMatchObject({ version: 2, kind: "html-email" })
  expect(receipt).not.toHaveProperty("url")

  // The SSE receipt is folded into the same assistant message without a
  // transcript reload: both lineage versions are now present.
  await expect(page.getByText("Version 2")).toBeVisible()
  await page.reload()
  await expect(page.getByTestId("document-part")).toHaveCount(2)
  await expect(page.getByTestId("document-part").nth(1)).toContainText("Version 2")
  expect(external).toEqual([])
})
