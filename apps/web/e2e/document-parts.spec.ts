import { expect, test } from "./native-fixture"
import {
  E2E_DOCUMENT_TOKEN,
  FAKE_DOCUMENT_ID,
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

test("renders the seeded document part after a full reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)

  // Native parts are role="link" controls without an href; version/kind is a sibling line.
  const part = page.getByTestId("document-part")
  await expect(part).toHaveAttribute("role", "link")
  await expect(part).toContainText("Open Document part fixture")
  await expect(page.getByText("Version 1 · HTML email")).toBeVisible()

  await part.click()
  const frame = page.getByTestId("artifact-frame")
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts")
  expect(await frame.getAttribute("sandbox")).not.toContain("allow-same-origin")
  await page.goBack()

  await page.reload()
  await expect(page.getByText("Version 1 · HTML email")).toBeVisible()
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
  await expect(page.getByText("Version 1 · HTML email")).toBeVisible()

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
  await expect(page.getByText("Version 2 · HTML email")).toBeVisible()
  await page.reload()
  await expect(page.getByTestId("document-part")).toHaveCount(2)
  await expect(page.getByText("Version 2 · HTML email")).toBeVisible()
  expect(external).toEqual([])
})
