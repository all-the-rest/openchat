import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"
import { E2E_PDF_BYTES, E2E_PDF_NAME } from "./upload-fixture"

/** Menuitem texts with whitespace collapsed, for the same-rows proof. */
async function rowTexts(page: import("@playwright/test").Page): Promise<string[]> {
  return page.getByRole("menuitem").evaluateAll((items) =>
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
  await expect(trigger).toHaveAttribute("aria-haspopup", "menu")
  const panel = page.getByTestId("composer-add-menu")
  await expect(panel).toBeVisible()
  await expect(panel.getByRole("menuitem")).toHaveCount(1)
  expect(await rowTexts(page)).toEqual(["Add filesAttach a file from this device"])
  await expect(page.getByText(/web search|image generation|deep research/i)).toHaveCount(0)

  const box = await panel.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(1280)
  // Spec 15 geometry: the panel's right edge aligns with the composer's
  // right edge (the dropzone that owns the trigger), within subpixel slack.
  const zoneBox = await page.getByTestId("composer-dropzone").boundingBox()
  expect(zoneBox).not.toBeNull()
  const panelRight = (box?.x ?? 0) + (box?.width ?? 0)
  const zoneRight = (zoneBox?.x ?? 0) + (zoneBox?.width ?? 0)
  expect(Math.abs(panelRight - zoneRight)).toBeLessThanOrEqual(2)

  expect(external).toEqual([])
})

test("keyboard-only: Enter opens, focus lands on the row, Escape returns focus to the plus button", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  const trigger = page.getByTestId("attach-button")
  await trigger.focus()
  await page.keyboard.press("Enter")

  await expect(page.getByTestId("composer-add-menu")).toBeVisible()
  await expect(page.getByTestId("composer-add-files")).toBeFocused()

  await page.keyboard.press("Escape")
  await expect(page.getByTestId("composer-add-menu")).toHaveCount(0)
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expect(trigger).toBeFocused()

  // The keyboard toggle remains usable as well as Escape.
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("composer-add-menu")).toBeVisible()
  await expect(page.getByTestId("composer-add-files")).toBeFocused()
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByTestId("composer-add-menu")).toHaveCount(0)
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expect(trigger).toBeFocused()
  expect(external).toEqual([])
})

test("the Add files row opens the real picker and the picked file becomes a chip", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  await page.getByTestId("attach-button").click()
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("composer-add-files").click()
  const chooser = await chooserPromise
  await chooser.setFiles({
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })

  await expect(page.getByTestId("attachment-chip")).toHaveAttribute("data-status", "ready")
  await expect(page.getByTestId("attachment-name")).toHaveText(E2E_PDF_NAME)
  await expect(page.getByTestId("attach-button")).toBeFocused()
  expect(external).toEqual([])
})

// Touch emulation makes `(pointer: coarse)` match, which is the condition
// spec 15 puts the 44px sheet rows under; a 390px mouse viewport stays fine.
test.describe("mobile sheet", () => {
  test.use({ hasTouch: true })

  test("390px sheet shows the same rows at touch size with no horizontal overflow; backdrop closes", async ({
    page,
  }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)
  await page.setViewportSize({ width: 390, height: 844 })

  const trigger = page.getByTestId("attach-button")
  await trigger.click()

  const sheet = page.getByTestId("composer-add-sheet")
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute("role", "dialog")
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
  // Inside the modal dialog the row is a plain button (by role/name), never
  // an orphan menuitem — the desktop presentation keeps role=menuitem.
  await expect(sheet.getByRole("button", { name: /Add files/ })).toHaveCount(1)
  await expect(sheet.getByRole("menuitem")).toHaveCount(0)
  const sheetRowText = ((await page.getByTestId("composer-add-files").textContent()) ?? "")
    .replace(/\s+/g, " ")
    .trim()
  expect(sheetRowText).toEqual("Add filesAttach a file from this device")

  const rowBox = await page.getByTestId("composer-add-files").boundingBox()
  expect(rowBox?.height).toBeGreaterThanOrEqual(44)

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

    await page.getByTestId("composer-add-sheet-backdrop").click({ position: { x: 195, y: 80 } })
    await expect(sheet).toHaveCount(0)
    await expect(trigger).toBeFocused()
    expect(external).toEqual([])
  })
})
