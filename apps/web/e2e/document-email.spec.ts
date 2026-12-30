import { expect, test } from "./native-fixture"
import {
  E2E_DOCUMENT_TOKEN,
  FAKE_EMAIL_DOCUMENT_ID,
  FAKE_EMAIL_SESSION_ID,
  FAKE_EMAIL_TITLE,
} from "./artifact-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Slice 5 end to end against the fake backend, the real artifact host and the
 * real document store: the inline html-email part offers Edit, the panel opens
 * the host card on a bridge-free preview (never the full source), and a save
 * writes one new version with the rebuilt document while the recipients stay
 * in the panel.
 */
const CHAT_URL = `/c/${FAKE_EMAIL_SESSION_ID}`
const INTERNAL_URL = "http://127.0.0.1:8787/internal/artifacts/documents"
const RECIPIENT = "alice@example.test"

test.describe.configure({ mode: "serial" })

test("the email part opens the host card on the preview, not the source", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)

  const part = page.getByTestId("document-part").first()
  await expect(part).toBeVisible()
  // Edit is a sibling of the document link in the native transcript.
  await page.getByTestId("document-part-edit").first().press("Enter")

  await expect(page.getByTestId("session-files-panel")).toBeVisible()
  await expect(page.getByTestId("email-tab-preview")).toHaveAttribute("aria-selected", "true")
  // Native preview is a plain-text rendering of the body, never a raw HTML frame.
  const preview = page.getByTestId("email-preview")
  await expect(preview).toBeVisible()
  await expect(preview).toContainText("First paragraph.")
  await expect(preview).not.toContainText("<style>")
  await expect(preview).not.toContainText("#1f2937")
  await expect(page.getByTestId("email-source")).toHaveCount(0)
  await expect(page.getByTestId("email-subject").locator("input")).toHaveValue(FAKE_EMAIL_TITLE)

  expect(external).toEqual([])
})

test("a host-card save writes a new version without the recipients", async ({ page, request }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto(CHAT_URL)
  await page.getByTestId("document-part-edit").first().click()

  const subject = page.getByTestId("email-subject").locator("input")
  await expect(subject).toHaveValue(FAKE_EMAIL_TITLE)
  await subject.fill("Email card saved")
  await page.getByTestId("email-to").locator("input").fill(RECIPIENT)
  await page.getByTestId("email-body").locator("textarea").fill("<h1>New body</h1>")
  // The expanded preview can push Save below the canvas dialog viewport.
  await page.getByTestId("document-save").press("Enter")

  await expect(page.getByText("Saved as version 2")).toBeVisible()

  const read = await request.get(`${INTERNAL_URL}/${FAKE_EMAIL_DOCUMENT_ID}`, {
    headers: { authorization: `Bearer ${E2E_DOCUMENT_TOKEN}` },
  })
  expect(read.status()).toBe(200)
  const stored = await read.json()
  expect(stored.version).toBe(2)
  expect(stored.head).toMatchObject({ version: 2 })
  expect(stored.content).toContain("<title>Email card saved</title>")
  expect(stored.content).toContain("<style>h1 { color: #1f2937 } p { margin: 0 0 8px }</style>")
  expect(stored.content).toContain("<h1>New body</h1>")
  expect(stored.content).not.toContain(RECIPIENT)
  expect(external).toEqual([])
})
