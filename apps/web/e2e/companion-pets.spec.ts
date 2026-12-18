import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"
import { seedPet, uniquePetName } from "./pets-fixture"

/**
 * Companion pet selection (#89 slice C) against the fake backend: the sidebar
 * row and the profile tile show the Companion's stored sheet, the dialog
 * discards a cancelled choice, a saved one survives a reload, and the create
 * action seeds the composer without sending. Companions and pets are seeded
 * through the real BFF and matched by unique names because parallel workers
 * share one backend.
 */
interface SeededCompanion {
  id: string
  sessionID: string
}

function uniqueCompanionName(prefix: string): string {
  return `${prefix} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

async function seedCompanion(
  request: APIRequestContext,
  name: string,
  petID?: string,
): Promise<SeededCompanion> {
  const response = await request.post("/api/companions", {
    data: { displayName: name, ...(petID === undefined ? {} : { petID }) },
  })
  expect(response.ok()).toBe(true)
  return (await response.json()) as SeededCompanion
}

function companionRow(page: Page, name: string) {
  return page.locator('[data-testid="companion-row"]', { hasText: name })
}

function profileTrigger(page: Page, name: string) {
  return page.getByRole("button", { name: `Companion options for ${name}` })
}

async function openApp(page: Page): Promise<void> {
  await page.goto("/")
  await login(page)
}

async function openProfile(page: Page, name: string): Promise<void> {
  await profileTrigger(page, name).click()
  await expect(page.getByTestId("companion-profile")).toBeVisible()
}

async function openDialog(page: Page): Promise<void> {
  await page.getByTestId("companion-profile-pet").click()
  await expect(page.getByTestId("pet-selection-dialog")).toBeVisible()
}

function choice(page: Page, petID: string) {
  return page.locator(`[data-testid="pet-choice"][data-pet-id="${petID}"]`)
}

function previewSprite(page: Page) {
  return page.getByTestId("pet-selection-preview").locator(".pet-sprite")
}

test("the Companion row and profile show the uploaded sheet", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const pet = await seedPet(page.request, uniquePetName("CompanionSheet"))
  const name = uniqueCompanionName("Sheet")
  await seedCompanion(page.request, name, pet.id)
  await page.reload()

  const row = companionRow(page, name)
  await expect(row).toBeVisible()
  await expect(row.locator(".pet-sprite")).toHaveCSS(
    "background-image",
    new RegExp(`/api/pets/${pet.id}/sheet`),
  )

  await openProfile(page, name)
  await expect(page.getByTestId("companion-profile-pet").locator(".pet-sprite")).toHaveCSS(
    "background-image",
    new RegExp(`/api/pets/${pet.id}/sheet`),
  )
  expect(external).toEqual([])
})

test("closing the selection dialog restores the saved pet", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const first = await seedPet(page.request, uniquePetName("CompanionFirst"))
  const second = await seedPet(page.request, uniquePetName("CompanionSecond"))
  const name = uniqueCompanionName("Cancel")
  await seedCompanion(page.request, name, first.id)
  await page.reload()

  await openProfile(page, name)
  await openDialog(page)
  await expect(choice(page, first.id)).toHaveAttribute("aria-pressed", "true")

  await choice(page, second.id).click()
  await expect(choice(page, second.id)).toHaveAttribute("aria-pressed", "true")
  await expect(previewSprite(page)).toHaveCSS(
    "background-image",
    new RegExp(`/api/pets/${second.id}/sheet`),
  )

  await page.getByTestId("pet-selection-close").click()
  await expect(page.getByTestId("pet-selection-dialog")).toHaveCount(0)
  await openDialog(page)

  await expect(choice(page, first.id)).toHaveAttribute("aria-pressed", "true")
  await expect(choice(page, second.id)).toHaveAttribute("aria-pressed", "false")
  await expect(previewSprite(page)).toHaveCSS(
    "background-image",
    new RegExp(`/api/pets/${first.id}/sheet`),
  )
  expect(external).toEqual([])
})

test("a saved pet persists after a reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const first = await seedPet(page.request, uniquePetName("CompanionSavedFrom"))
  const second = await seedPet(page.request, uniquePetName("CompanionSavedTo"))
  const name = uniqueCompanionName("Save")
  await seedCompanion(page.request, name, first.id)
  await page.reload()

  await openProfile(page, name)
  await openDialog(page)
  await choice(page, second.id).click()
  const nickname = `Mimi ${Date.now()}`
  await page.getByTestId("pet-selection-nickname").fill(nickname)
  await page.getByTestId("pet-selection-save").click()
  await expect(page.getByTestId("pet-selection-dialog")).toHaveCount(0)

  await page.reload()
  await expect(companionRow(page, name).locator(".pet-sprite")).toHaveCSS(
    "background-image",
    new RegExp(`/api/pets/${second.id}/sheet`),
  )
  await openProfile(page, name)
  await expect(page.getByTestId("companion-profile-pet").locator(".pet-sprite")).toHaveCSS(
    "background-image",
    new RegExp(`/api/pets/${second.id}/sheet`),
  )
  await openDialog(page)
  await expect(page.getByTestId("pet-selection-nickname")).toHaveValue(nickname)
  expect(external).toEqual([])
})

test("the create action seeds the composer and sends nothing", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const name = uniqueCompanionName("Seed")
  await seedCompanion(page.request, name)
  await page.reload()

  await companionRow(page, name).click()
  await expect(page).toHaveURL(/\/agent\/[^/]+$/)
  const composer = page.getByTestId("composer")
  await expect(composer).toHaveValue("")

  await openProfile(page, name)
  await openDialog(page)
  await page.getByTestId("pet-selection-create").click()

  await expect(page.getByTestId("pet-selection-dialog")).toHaveCount(0)
  await expect(composer).toHaveValue(/Create a new pet/)
  // Seeded, not sent: the fresh Companion conversation stays empty.
  await expect(page.getByTestId("message-user")).toHaveCount(0)
  await expect(page.getByTestId("message-assistant")).toHaveCount(0)
  expect(external).toEqual([])
})

test("the header never lets the actions overlap the trigger", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const name = uniqueCompanionName("Long name")
  await seedCompanion(page.request, name)
  await page.reload()

  await companionRow(page, name).click()
  await expect(page.getByTestId("companion-header")).toBeVisible()

  const header = page.getByTestId("companion-header")
  const trigger = page.getByTestId("companion-header-profile")
  const call = page.getByTestId("companion-header-call")
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 })
    // The responsive shell animates the sidebar around the lg breakpoint, so
    // a single measurement right after the resize can catch a mid-transition
    // layout - poll until it settles instead.
    await expect
      .poll(
        async () => {
          const triggerBox = await trigger.boundingBox()
          const callBox = await call.boundingBox()
          expect(triggerBox, `trigger box at ${width}px`).not.toBeNull()
          expect(callBox, `call box at ${width}px`).not.toBeNull()
          return (triggerBox?.x ?? 0) + (triggerBox?.width ?? 0) - (callBox?.x ?? 0)
        },
        { message: `trigger overlaps the actions at ${width}px` },
      )
      .toBeLessThanOrEqual(0.5)
    if (width >= 640) {
      await expect
        .poll(
          async () => {
            const headerBox = await header.boundingBox()
            const triggerBox = await trigger.boundingBox()
            const headerCentre = (headerBox?.x ?? 0) + (headerBox?.width ?? 0) / 2
            const triggerCentre = (triggerBox?.x ?? 0) + (triggerBox?.width ?? 0) / 2
            return Math.abs(headerCentre - triggerCentre)
          },
          { message: `centred at ${width}px` },
        )
        .toBeLessThan(2)
    }
  }
  expect(external).toEqual([])
})

test("the Companion header opens the profile, explains disabled actions and returns focus", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const name = uniqueCompanionName("Header")
  await seedCompanion(page.request, name)
  await page.reload()

  await companionRow(page, name).click()
  await expect(page.getByTestId("companion-header")).toBeVisible()

  const trigger = page.getByTestId("companion-header-profile")
  // The trigger is centred in the header, independent of the trailing cluster.
  // Poll: the shell's sidebar transition can still be running after load.
  await expect
    .poll(async () => {
      const headerBox = await page.getByTestId("companion-header").boundingBox()
      const triggerBox = await trigger.boundingBox()
      expect(headerBox).not.toBeNull()
      expect(triggerBox).not.toBeNull()
      const headerCentre = (headerBox?.x ?? 0) + (headerBox?.width ?? 0) / 2
      const triggerCentre = (triggerBox?.x ?? 0) + (triggerBox?.width ?? 0) / 2
      return Math.abs(headerCentre - triggerCentre)
    })
    .toBeLessThan(2)

  await trigger.click()
  await expect(page.getByTestId("companion-profile")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("companion-profile")).toHaveCount(0)
  await expect(trigger).toBeFocused()

  const call = page.getByTestId("companion-header-call")
  await expect(call).toHaveAttribute("aria-disabled", "true")
  await expect(call).toHaveAccessibleDescription(
    "Calling is not available yet: the host offers no call backend.",
  )

  const more = page.getByTestId("companion-header-more")
  await more.click()
  await expect(page.getByTestId("companion-more-menu")).toBeVisible()
  await expect(page.getByTestId("companion-more-browser")).toContainText(`${name}'s browser`)
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("companion-more-menu")).toHaveCount(0)
  await expect(more).toBeFocused()
  expect(external).toEqual([])
})

async function openHeaderProfile(page: Page, name: string): Promise<void> {
  await companionRow(page, name).click()
  await expect(page.getByTestId("companion-header")).toBeVisible()
  await page.getByTestId("companion-header-profile").click()
  await expect(page.getByTestId("companion-profile")).toBeVisible()
}

/** The 288 px popover and its pet tile stay on screen at both narrow widths. */
async function expectProfileContained(page: Page): Promise<void> {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(page.getByTestId("companion-profile")).toBeVisible()
    const box = await page.getByTestId("companion-profile").boundingBox()
    expect(box, `profile box at ${width}px`).not.toBeNull()
    expect(box?.x ?? -1, `profile left edge at ${width}px`).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0), `profile right edge at ${width}px`).toBeLessThanOrEqual(width)
    const pet = await page.getByTestId("companion-profile-pet").boundingBox()
    expect(pet?.x ?? -1, `pet tile reachable at ${width}px`).toBeGreaterThanOrEqual(0)
  }
}

test("the header profile stays inside a narrow viewport", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const name = uniqueCompanionName("Narrow")
  await seedCompanion(page.request, name)
  await page.reload()

  await openHeaderProfile(page, name)
  await expectProfileContained(page)
  expect(external).toEqual([])
})

test.describe("narrow viewport with a coarse pointer", () => {
  test.use({ hasTouch: true })

  test("the header profile stays inside a narrow viewport", async ({ page }) => {
    const external = guardExternalRequests(page)
    await openApp(page)
    const name = uniqueCompanionName("Coarse")
    await seedCompanion(page.request, name)
    await page.reload()

    await openHeaderProfile(page, name)
    await expectProfileContained(page)
    expect(external).toEqual([])
  })
})
