import { readFile } from "node:fs/promises"
import { expect, test } from "@playwright/test"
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
} from "./upload-fixture"

test.beforeEach(async ({ page }) => {
  await runeInit(page)
})

test("picker upload, prompt reference and byte-exact download", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  // The plus button now opens the add menu (spec 15 MV-02); the picker opens
  // from its Add files row.
  await page.getByTestId("attach-button").click()
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("composer-add-files").click()
  const chooser = await chooserPromise
  await chooser.setFiles({
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })
  await readyAttachmentChip(page, E2E_PDF_NAME)
  // The strip keeps list semantics in the Rune web mirror. The scroll content
  // `<ul>` itself has no box (its items are positioned), so only its presence
  // and name are asserted.
  await expect(attachmentChips(page).getByRole("list", { name: "Attachments" })).toHaveCount(1)

  await page.getByTestId("composer").fill("Summarize this")
  await page.getByTestId("send").click()

  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage).toBeVisible()
  // The protocol block is rendered as an attachment preview, not raw text
  // (parseAttachmentReferences in MessageItem); the reference itself is
  // covered by the unit tests.
  await expect(userMessage.getByTestId("message-attachment-file")).toHaveText(E2E_PDF_NAME)

  // MV-09: the file list lives behind the header toggle, not inline.
  await page.getByTestId("session-files-toggle").click()
  const row = page.getByTestId("chat-file").filter({ hasText: E2E_PDF_NAME })
  await expect(row).toBeVisible()
  const downloadPromise = page.waitForEvent("download")
  await row.getByRole("link", { name: `Download ${E2E_PDF_NAME}` }).click()
  const download = await downloadPromise
  const path = await download.path()
  expect(path).not.toBeNull()
  expect(await readFile(path as string)).toEqual(E2E_PDF_BYTES)

  expect(external).toEqual([])
})

test("a ZIP upload shows as a generic archive and downloads byte-exact", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  await page.getByTestId("attach-button").click()
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("composer-add-files").click()
  const chooser = await chooserPromise
  await chooser.setFiles({
    name: E2E_ZIP_NAME,
    mimeType: "application/zip",
    buffer: E2E_ZIP_BYTES,
  })
  await readyAttachmentChip(page, E2E_ZIP_NAME)

  await page.getByTestId("composer").fill("What is in this archive?")
  await page.getByTestId("send").click()

  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage.getByTestId("message-attachment-file")).toHaveText(E2E_ZIP_NAME)

  await page.getByTestId("session-files-toggle").click()
  const row = page.getByTestId("chat-file").filter({ hasText: E2E_ZIP_NAME })
  await expect(row).toBeVisible()
  await expect(row.getByTestId("chat-file-archive")).toHaveText("Archive")
  await expect(row.locator("iframe, img")).toHaveCount(0)

  const downloadPromise = page.waitForEvent("download")
  await row.getByRole("link", { name: `Download ${E2E_ZIP_NAME}` }).click()
  const path = await (await downloadPromise).path()
  expect(path).not.toBeNull()
  expect(await readFile(path as string)).toEqual(E2E_ZIP_BYTES)

  expect(external).toEqual([])
})

test("dropping a file on the composer uploads it", async ({ page }) => {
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
})

test("pasting a file item from the clipboard uploads it", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  const field = page.getByTestId("composer")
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
})

test("a rejected type stays as an error chip and can be removed", async ({ page }) => {
  const external = guardExternalRequests(page)
  // Adds the automation mirror on top of the beforeEach CPU init so the
  // mirrored remove button can be pressed.
  await runeInit(page, { automation: true })
  await page.goto("/")
  await login(page)
  await startChat(page)

  await page.getByTestId("attachment-input").setInputFiles({
    name: "evil.txt",
    mimeType: "text/plain",
    buffer: E2E_HTML_BYTES,
  })

  // data-status cannot be expressed in the mirror: the error state is the
  // danger chip carrying its message, and removal is the named button.
  const host = attachmentChips(page)
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  const chip = host.getByRole("listitem").filter({ hasText: "evil.txt" })
  await expect(chip).toBeVisible()
  // The rejection is the invalid state, not just the message.
  await expect(chip).toHaveAttribute("aria-invalid", "true")
  await expect(host.getByText("This file type is not allowed.")).toBeVisible()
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
      // Long enough for the island to mount and render the busy chip on a
      // slow worker: the chip is only observable once the canvas exists.
      await new Promise((resolve) => setTimeout(resolve, 5000))
      await route.continue()
    },
  )

  await page.getByTestId("composer").fill("hello")
  await page.getByTestId("attachment-input").setInputFiles({
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })

  // The uploading state is aria-busy plus the visible status line; readiness
  // clears both, and send follows.
  const host = attachmentChips(page)
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  const chip = host.getByRole("listitem").filter({ hasText: E2E_PDF_NAME })
  await expect(chip).toHaveAttribute("aria-busy", "true")
  await expect(host.getByText("Uploading…")).toBeVisible()
  await expect(page.getByTestId("send")).toBeDisabled()

  await expect(chip).not.toHaveAttribute("aria-busy", "true", { timeout: 15_000 })
  await expect(page.getByTestId("send")).toBeEnabled()
  expect(external).toEqual([])
})
