import { expect, test } from "./native-fixture"
import { expectRuneFocus, guardExternalRequests, login, readyAttachmentChip, runeInit, startChat } from "./helpers"
import { E2E_PDF_BYTES, E2E_PDF_NAME } from "./upload-fixture"

// Native composer renders the CPU-rasterized canvas; automation mirrors its controls.
test.beforeEach(async ({ page }) => {
  await runeInit(page)
})

/** The native add menu's single button text, whitespace collapsed. */
async function rowTexts(page: import("@playwright/test").Page): Promise<string[]> {
  return page
    .getByTestId("composer-add-menu")
    .getByRole("button")
    .evaluateAll((items) =>
      items.map((item) => (item.textContent ?? "").replace(/\s+/g, " ").trim()),
    )
}

test("desktop panel opens from the plus button with only the Add files row", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  const trigger = page.getByTestId("attach-button")
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await trigger.click()

  await expect(trigger).toHaveAttribute("aria-expanded", "true")
  const panel = page.getByTestId("composer-add-menu")
  await expect(panel).toBeVisible()
  await expect(panel).toHaveAttribute("role", "group")
  await expect(panel.getByRole("button")).toHaveCount(1)
  expect(await rowTexts(page)).toEqual(["Add files"])
  await expect(page.getByText(/web search|image generation|deep research/i)).toHaveCount(0)

  // The native add menu is an inline row inside the composer dropzone.
  const box = await panel.boundingBox()
  const zoneBox = await page.getByTestId("composer-dropzone").boundingBox()
  expect(box).not.toBeNull()
  expect(zoneBox).not.toBeNull()
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280)
  expect(box?.x).toBeGreaterThanOrEqual((zoneBox?.x ?? 0) - 1)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
    (zoneBox?.x ?? 0) + (zoneBox?.width ?? 0) + 1,
  )

  expect(external).toEqual([])
})

test("keyboard-only: Enter opens, focus lands on the row, Enter toggles back", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  const trigger = page.getByTestId("attach-button")
  await trigger.focus()
  await page.keyboard.press("Enter")

  await expect(page.getByTestId("composer-add-menu")).toBeVisible()
  await expectRuneFocus(page.getByTestId("composer-add-files"))

  // Native composer_view has no Escape dismissal for the add menu; the plus
  // button toggles it closed and keeps focus.
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("composer-add-menu")).toHaveCount(0)
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expectRuneFocus(trigger)
  expect(external).toEqual([])
})

test("the Add files row opens the real picker and the picked file becomes a chip", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  // Target the controls directly while the horizontal dock is reflowing.
  await page.getByTestId("attach-button").press("Enter")
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("composer-add-files").press("Enter")
  const chooser = await chooserPromise
  await chooser.setFiles({
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })

  await readyAttachmentChip(page, E2E_PDF_NAME)
  await expectRuneFocus(page.getByTestId("attach-button"))
  expect(external).toEqual([])
})

// Touch emulation keeps the 44px native button floor under coarse pointers.
test.describe("mobile composer", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test("390px inline add menu shows the 44px Add files row with no horizontal overflow", async ({
    page,
  }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.getByTestId("palette-open").tap()
    const transcript = page.waitForResponse((response) =>
      /\/api\/sessions\/[^/]+\/messages$/.test(new URL(response.url()).pathname),
    )
    await page.getByTestId("palette-list").getByRole("option", { name: "New chat" }).tap()
    await expect(page).toHaveURL(/\/c\/[^/]+$/)
    await transcript

    // The async dictation path inserts a line below the actions, shifting
    // the tap target even after the transcript has loaded.
    await expect(page.getByTestId("dictation-path")).toBeVisible()
    const trigger = page.getByTestId("attach-button")
    await expect(trigger).toBeEnabled()
    await expect(trigger).toBeInViewport({ ratio: 1 })
    await trigger.tap()

    const panel = page.getByTestId("composer-add-menu")
    await expect(panel).toBeVisible()
    await expect(panel).toHaveAttribute("role", "group")
    await expect(panel.getByRole("button", { name: /Add files/ })).toHaveCount(1)
    await expect(panel.getByRole("menuitem")).toHaveCount(0)
    expect(await rowTexts(page)).toEqual(["Add files"])

    const rowBox = await page.getByTestId("composer-add-files").boundingBox()
    expect(rowBox?.height).toBeGreaterThanOrEqual(44)

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

    await trigger.tap()
    await expect(panel).toHaveCount(0)
    await expectRuneFocus(trigger)
    expect(external).toEqual([])
  })
})
