import { expect, test, type Page } from "./native-fixture"
import { guardExternalRequests, login, readyAttachmentChip, runeInit, startChat } from "./helpers"
import { E2E_PDF_BYTES, E2E_PDF_NAME } from "./upload-fixture"

// Native composer renders the CPU-rasterized canvas; automation mirrors its controls.
test.beforeEach(async ({ page }) => {
  await runeInit(page)
})

// The native Rust chat has no MV-09 session-files side panel (toggle, rail,
// fullscreen sheet, chat-file rows, download/delete) and no jump-latest control
// yet. The document editor reuses `session-files-panel` for its own dialog, so
// these panel flows are held rather than pointed at the wrong native surface.
// Titles are the pre-migration spec's verbatim titles: Playwright rejects
// duplicate titles per scope even for skipped tests, so the shared skip
// reason must not double as the title.

/** Uploads one PDF so the chat owns a file (and the toggle exists). */
async function uploadPdf(page: Page): Promise<void> {
  await page.getByTestId("attach-button").click()
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("composer-add-files").click()
  await (await chooserPromise).setFiles({
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })
  await readyAttachmentChip(page, E2E_PDF_NAME)
}

async function send(page: Page, text: string): Promise<void> {
  await page.getByTestId("composer").locator("input, textarea").fill(text)
  await page.getByTestId("send").click()
  await expect(page.getByTestId("message-user").last()).toContainText(text)
}

/** Polls until the transcript overflows by enough that its midpoint is
 * outside the transcript's 64px pin-to-bottom threshold. */
async function makeTranscriptScrollable(page: Page): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const el = document.querySelector('[data-testid="chat-transcript"]')
          return el ? el.scrollHeight > el.clientHeight + 240 : false
        }),
      { timeout: 20_000 },
    )
    .toBe(true)
}

async function transcriptScrollTop(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="chat-transcript"]')
    return el?.scrollTop ?? -1
  })
}

/** Scrolls mid-thread (unpins, so no later layout change re-pins it) and records scrollTop. */
async function scrollTranscriptMidway(page: Page): Promise<number> {
  await makeTranscriptScrollable(page)
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="chat-transcript"]')
    if (el) el.scrollTop = Math.floor(Math.max(0, el.scrollHeight - el.clientHeight) / 2)
  })
  await expect(page.getByTestId("jump-latest")).toBeVisible()
  const top = await transcriptScrollTop(page)
  expect(top).toBeGreaterThan(0)
  return top
}

async function startChatWithFile(page: Page, prompts: string[]): Promise<void> {
  await page.goto("/")
  await login(page)
  await startChat(page)
  await uploadPdf(page)
  for (const [index, text] of prompts.entries()) {
    await send(page, text)
    if (index === prompts.length - 1) {
      await expect(page.getByTestId("session-files-toggle")).toBeVisible()
    }
  }
}

test.describe("mobile full-screen panel", () => {
  test.use({ hasTouch: true })

  test.skip("390px touch open/close and keyboard Escape preserve transcript scroll", async ({ page }) => {
    const external = guardExternalRequests(page)
    await startChatWithFile(page, [
      "Panel scroll probe one please keep answering",
      "Panel scroll probe two please keep answering",
      "Panel scroll probe three please keep answering",
      "Panel scroll probe four please keep answering",
      "Panel scroll probe five please keep answering",
      "Panel scroll probe six please keep answering",
    ])
    await page.setViewportSize({ width: 390, height: 844 })
    const before = await scrollTranscriptMidway(page)

    const toggle = page.getByTestId("session-files-toggle")
    // The 44px header toggle (min-h-11 below lg) fits the 52px header.
    const toggleBox = await toggle.boundingBox()
    expect(toggleBox).not.toBeNull()
    expect(toggleBox?.height).toBeGreaterThanOrEqual(44)
    await toggle.tap()

    const panel = page.getByTestId("session-files-panel")
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute("data-presentation", "fullscreen")
    // Row controls in the full-screen seat are 44px touch targets too.
    const row = panel.getByTestId("chat-file").filter({ hasText: E2E_PDF_NAME })
    const downloadBox = await row
      .getByRole("link", { name: `Download ${E2E_PDF_NAME}` })
      .boundingBox()
    const deleteBox = await row
      .getByRole("button", { name: `Delete ${E2E_PDF_NAME}` })
      .boundingBox()
    expect(downloadBox?.height).toBeGreaterThanOrEqual(44)
    expect(deleteBox?.height).toBeGreaterThanOrEqual(44)
    await expect(panel).toHaveAttribute("role", "dialog")
    await expect(
      panel.locator('[role="heading"][aria-label="Files in this chat"]'),
    ).toBeFocused()
    await expect(panel.getByTestId("chat-file").filter({ hasText: E2E_PDF_NAME })).toBeVisible()
    expect(await transcriptScrollTop(page)).toBe(before)

    await page.getByTestId("session-files-panel-back").tap()
    await expect(panel).toHaveCount(0)
    await expect(toggle).toBeFocused()
    expect(await transcriptScrollTop(page)).toBe(before)

    // Keyboard path at the same width.
    await page.keyboard.press("Enter")
    await expect(panel).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(panel).toHaveCount(0)
    await expect(toggle).toBeFocused()
    expect(await transcriptScrollTop(page)).toBe(before)
    expect(external).toEqual([])
  })

  test.skip("360px: no horizontal overflow with the panel open", async ({ page }) => {
    const external = guardExternalRequests(page)
    await startChatWithFile(page, ["Panel overflow probe"])
    await page.setViewportSize({ width: 360, height: 740 })

    await page.getByTestId("session-files-toggle").tap()
    const panel = page.getByTestId("session-files-panel")
    await expect(panel).toBeVisible()

    const box = await panel.boundingBox()
    expect(box).not.toBeNull()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360)

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

    await page.getByTestId("session-files-panel-back").tap()
    await expect(panel).toHaveCount(0)
    expect(external).toEqual([])
  })
})

test.skip("desktop 1280px rail: open beside the thread, scroll preserved, close restores focus", async ({ page }) => {
  const external = guardExternalRequests(page)
  await startChatWithFile(page, [
    "Panel rail probe one please keep answering",
    "Panel rail probe two please keep answering",
    "Panel rail probe three please keep answering",
    "Panel rail probe four please keep answering",
    "Panel rail probe five please keep answering",
    "Panel rail probe six please keep answering",
  ])
  await page.setViewportSize({ width: 1280, height: 720 })
  const before = await scrollTranscriptMidway(page)

  const toggle = page.getByTestId("session-files-toggle")
  await toggle.click()

  const rail = page.getByTestId("session-files-panel")
  await expect(rail).toBeVisible()
  await expect(rail).toHaveAttribute("data-presentation", "rail")
  // The focused native heading is the bridge focus proxy (explicit role);
  // the mirrored h2 has only the implicit heading role.
  await expect(rail.locator('[role="heading"][aria-label="Files in this chat"]')).toBeFocused()
  await expect(rail.getByTestId("chat-file").filter({ hasText: E2E_PDF_NAME })).toBeVisible()
  expect(await transcriptScrollTop(page)).toBe(before)

  // The pushed layout fits: rail + transcript stay inside the viewport and
  // the transcript column remains capped at its 768px content width.
  const railBox = await rail.boundingBox()
  const transcriptBox = await page.getByTestId("chat-transcript").boundingBox()
  expect(railBox).not.toBeNull()
  expect(transcriptBox).not.toBeNull()
  expect((railBox?.x ?? 0) + (railBox?.width ?? 0)).toBeLessThanOrEqual(1280)
  expect((transcriptBox?.x ?? 0) + (transcriptBox?.width ?? 0)).toBeLessThanOrEqual(
    railBox?.x ?? 1280,
  )
  const bodyWidth = await page
    .getByTestId("transcript-body")
    .evaluate((el) => el.getBoundingClientRect().width)
  expect(bodyWidth).toBeLessThanOrEqual(768)
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

  await page.getByTestId("session-files-panel-close").click()
  await expect(rail).toHaveCount(0)
  await expect(toggle).toBeFocused()
  expect(await transcriptScrollTop(page)).toBe(before)
  expect(external).toEqual([])
})

test.skip("desktop 1024px rail: header controls and composer fit without overflow", async ({ page }) => {
  const external = guardExternalRequests(page)
  await startChatWithFile(page, ["Panel squeeze probe"])
  await page.setViewportSize({ width: 1024, height: 720 })

  const toggle = page.getByTestId("session-files-toggle")
  await toggle.click()

  const rail = page.getByTestId("session-files-panel")
  await expect(rail).toBeVisible()
  await expect(rail).toHaveAttribute("data-presentation", "rail")

  // Exactly 1024px is the squeeze point (340px sidebar + 320px rail leave
  // the main column 364px): the document must not overflow horizontally
  // and the header controls plus composer must stay inside the main
  // column, left of the rail, rather than being clipped by it.
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

  const railBox = await rail.boundingBox()
  expect(railBox).not.toBeNull()
  // The inline secondary controls cannot fit a 364px main column, so they
  // take the overflow seat while the rail is open (and return when it closes).
  await expect(page.getByTestId("chat-header-more")).toBeVisible()
  await expect(page.getByTestId("usage-trigger")).toHaveCount(0)
  expect((railBox?.x ?? 0) + (railBox?.width ?? 1024)).toBeLessThanOrEqual(1024)
  // The transcript column still respects its 768px cap (here the 364px
  // main column is far tighter) and stays left of the rail.
  const bodyBox = await page.getByTestId("transcript-body").boundingBox()
  expect(bodyBox).not.toBeNull()
  expect(bodyBox?.width).toBeLessThanOrEqual(768)
  expect((bodyBox?.x ?? 0) + (bodyBox?.width ?? 0)).toBeLessThanOrEqual(railBox?.x ?? 1024)
  for (const box of [
    await toggle.boundingBox(),
    await page.getByTestId("chat-menu").boundingBox(),
    await page.getByTestId("composer").boundingBox(),
  ]) {
    expect(box).not.toBeNull()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(railBox?.x ?? 1024)
  }

  await page.getByTestId("session-files-panel-close").click()
  await expect(rail).toHaveCount(0)
  await expect(page.getByTestId("chat-header-more")).toHaveCount(0)
  await expect(page.getByTestId("usage-trigger")).toBeVisible()
  expect(external).toEqual([])
})
