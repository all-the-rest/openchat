import { expect, test, type Page } from "./native-fixture"
import {
  attachmentChips,
  guardExternalRequests,
  login,
  readyAttachmentChip,
  runeInit,
  startChat,
} from "./helpers"
import {
  E2E_HTML_BYTES,
  E2E_PDF_BYTES,
  E2E_PDF_NAME,
  E2E_PNG_BYTES,
  E2E_PNG_NAME,
  E2E_ZIP_BYTES,
  E2E_ZIP_NAME,
  expectedReference,
} from "./upload-fixture"

test.beforeEach(async ({ page }) => {
  await runeInit(page)
})

/** Native upload path: plus button -> Add files row -> real file chooser. */
async function pickFile(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  await page.getByTestId("attach-button").press("Enter")
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("composer-add-files").press("Enter")
  await (await chooserPromise).setFiles(file)
}

/** Native chat has no files side panel; the authenticated BFF read is the byte-exact contract. */
async function downloadFile(page: Page, sessionID: string, name: string) {
  const response = await page.request.get(
    `/api/sessions/${sessionID}/files/${encodeURIComponent(name)}`,
  )
  expect(response.ok()).toBe(true)
  return response
}

test("picker upload, prompt reference and byte-exact download", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  await pickFile(page, {
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })
  await readyAttachmentChip(page, E2E_PDF_NAME)
  // `attachment-chips` is the native `role=list` labelled "Attachments".
  await expect(attachmentChips(page)).toHaveCount(1)
  await expect(attachmentChips(page).getByRole("listitem")).toHaveCount(1)

  await page.getByTestId("composer").locator("input, textarea").fill("Summarize this")
  await page.getByTestId("send").press("Enter")

  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage).toBeVisible()
  // Native `attachments::reference` appends the server path as plain transcript text.
  await expect(userMessage).toContainText(expectedReference(sessionID))

  const file = await downloadFile(page, sessionID, E2E_PDF_NAME)
  expect(await file.body()).toEqual(E2E_PDF_BYTES)

  expect(external).toEqual([])
})

test("a ZIP upload shows as a generic archive and downloads byte-exact", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  await pickFile(page, {
    name: E2E_ZIP_NAME,
    mimeType: "application/zip",
    buffer: E2E_ZIP_BYTES,
  })
  await readyAttachmentChip(page, E2E_ZIP_NAME)

  await page.getByTestId("composer").locator("input, textarea").fill("What is in this archive?")
  await page.getByTestId("send").press("Enter")

  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage).toContainText(expectedReference(sessionID, E2E_ZIP_NAME))

  const files = await page.request.get(`/api/sessions/${sessionID}/files`)
  expect(files.ok()).toBe(true)
  const listed = (await files.json()) as { files: Array<{ name: string; mime: string }> }
  expect(listed.files).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: E2E_ZIP_NAME, mime: "application/zip" })]),
  )
  // An archive is served as a sandboxed download, never inline as an iframe/img.
  const download = await downloadFile(page, sessionID, E2E_ZIP_NAME)
  expect(download.headers()["content-disposition"]).toMatch(/^attachment/)
  expect(download.headers()["content-security-policy"]).toContain("sandbox")
  expect(await download.body()).toEqual(E2E_ZIP_BYTES)

  expect(external).toEqual([])
})

test.skip(
  "native Rust composer has no drop-to-upload handler yet; use the picker contract",
  async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await startChat(page)

    const zone = page.getByTestId("composer-dropzone")
    await expect(zone).toBeVisible()
    await page.evaluate((bytes: number[]) => {
      const transfer = new DataTransfer()
      transfer.items.add(
        new File([new Uint8Array(bytes)], "dropped.pdf", { type: "application/pdf" }),
      )
      const event = new Event("drop", { bubbles: true, cancelable: true })
      Object.defineProperty(event, "dataTransfer", { value: transfer })
      document.querySelector('[data-testid="composer-dropzone"]')?.dispatchEvent(event)
    }, Array.from(E2E_PDF_BYTES))

    await readyAttachmentChip(page, "dropped.pdf")
    expect(external).toEqual([])
  },
)

test.skip(
  "native Rust composer has no clipboard paste-to-upload handler yet; use the picker contract",
  async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await startChat(page)

    const field = page.getByTestId("composer").locator("input, textarea")
    await expect(field).toBeVisible()
    await page.evaluate((bytes: number[]) => {
      const transfer = new DataTransfer()
      transfer.items.add(
        new File([new Uint8Array(bytes)], "pasted.png", { type: "image/png" }),
      )
      const event = new Event("paste", { bubbles: true, cancelable: true })
      Object.defineProperty(event, "clipboardData", { value: transfer })
      document.querySelector('[data-testid="composer"]')?.dispatchEvent(event)
    }, Array.from(E2E_PNG_BYTES))

    await readyAttachmentChip(page, E2E_PNG_NAME)
    expect(external).toEqual([])
  },
)

test("a rejected type stays as an error chip and can be removed", async ({ page }) => {
  const external = guardExternalRequests(page)
  await runeInit(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  await pickFile(page, {
    name: "evil.txt",
    mimeType: "text/plain",
    buffer: E2E_HTML_BYTES,
  })

  // `attachment_chips::chip` marks rejection with aria-invalid and danger fill.
  const host = attachmentChips(page)
  const chip = host.getByRole("listitem").filter({ hasText: "evil.txt" })
  await expect(chip).toBeVisible()
  await expect(chip).toHaveAttribute("aria-invalid", "true")
  await expect(chip).toContainText("This file type is not allowed.")
  await host.getByRole("button", { name: "Remove evil.txt" }).click()
  await expect(host.getByRole("listitem")).toHaveCount(0)
  expect(external).toEqual([])
})

test("send is disabled while an upload is in flight", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  await page.route(
    (url) => url.pathname.endsWith("/files") && url.searchParams.has("name"),
    async (route) => {
      // Long enough for the native chip to mount on a slow worker.
      await new Promise((resolve) => setTimeout(resolve, 5000))
      await route.continue()
    },
  )

  await page.getByTestId("composer").locator("input, textarea").fill("hello")
  await pickFile(page, {
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })

  // The uploading state is aria-busy plus the chip's status line; readiness clears both.
  const host = attachmentChips(page)
  const chip = host.getByRole("listitem").filter({ hasText: E2E_PDF_NAME })
  await expect(chip).toHaveAttribute("aria-busy", "true")
  await expect(chip).toContainText("Uploading…")
  await expect(page.getByTestId("send")).toBeDisabled()

  await expect(chip).not.toHaveAttribute("aria-busy", "true", { timeout: 15_000 })
  await expect(page.getByTestId("send")).toBeEnabled()
  expect(external).toEqual([])
})
