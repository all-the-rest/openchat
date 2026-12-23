import { expect, test, type Locator, type Page } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"
import {
  CAT_SHEET_BYTES,
  NOT_A_PNG_BYTES,
  invalidAtlasPng,
  seedPet,
  uniquePetName,
} from "./pets-fixture"

/**
 * `/settings/pets` management home (#89 slice B) against the fake backend:
 * responsive layout without horizontal overflow, the localized pre-checks and
 * BFF refusals, and a delete that only happens after confirmation. Rows are
 * matched by their unique names because parallel workers share one backend.
 */
function petRow(page: Page, name: string): Locator {
  return page.locator('[data-testid="pet-row"]', { hasText: name })
}

test.beforeEach(async ({ page }) => {
  // The pets list is a Rune island now (#165): its controls are only
  // reachable through the accessibility mirror in automation mode, and the
  // headless browser needs the CPU rasterizer.
  await page.addInitScript(() => {
    const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
    host.RUNE_AUTOMATION = true
    host.RUNE_CPU_FIRST = "only"
  })
})

async function openPets(page: Page): Promise<void> {
  await page.goto("/")
  await login(page)
  await page.goto("/settings/pets")
  await expect(page.getByTestId("settings-pets")).toBeVisible()
  await expect(page.getByTestId("pets-loading")).toHaveCount(0)
}

test("the pets page fits 390px and 1280px without horizontal overflow", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openPets(page)
  const name = uniquePetName("Layout")
  await seedPet(page.request, name)

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto("/settings/pets")
    await expect(petRow(page, name)).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow, `/settings/pets at ${width}px`).toBeLessThanOrEqual(0)
  }
  expect(external).toEqual([])
})

test("a valid PNG upload adds a row", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openPets(page)
  const name = uniquePetName("Upload")

  await page.getByTestId("pet-upload-input").setInputFiles({
    name: `${name}.png`,
    mimeType: "image/png",
    buffer: CAT_SHEET_BYTES,
  })

  await expect(petRow(page, name)).toBeVisible()
  expect(external).toEqual([])
})

test("an invalid MIME type shows the localized error and adds no row", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openPets(page)
  const name = uniquePetName("BadMime")

  await page.getByTestId("pet-upload-input").setInputFiles({
    name: `${name}.png`,
    mimeType: "text/plain",
    buffer: NOT_A_PNG_BYTES,
  })

  await expect(page.getByTestId("pet-upload-error")).toHaveText("Choose a PNG sprite sheet.")
  await expect(petRow(page, name)).toHaveCount(0)
  expect(external).toEqual([])
})

test("unsupported atlas dimensions show the localized error and add no row", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openPets(page)
  const name = uniquePetName("BadAtlas")

  await page.getByTestId("pet-upload-input").setInputFiles({
    name: `${name}.png`,
    mimeType: "image/png",
    buffer: invalidAtlasPng(),
  })

  await expect(page.getByTestId("pet-upload-error")).toContainText(
    "not a supported pet atlas",
  )
  await expect(petRow(page, name)).toHaveCount(0)
  expect(external).toEqual([])
})

test("delete happens only after confirmation", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openPets(page)
  const name = uniquePetName("Delete")
  await seedPet(page.request, name)

  await page.reload()
  const row = petRow(page, name)
  await expect(row).toBeVisible()

  await row.getByTestId("pet-actions").click()
  await row.getByTestId("pet-menu-delete").click()
  await expect(row.getByTestId("pet-delete-confirm")).toBeVisible()
  await expect(row).toBeVisible()

  await row.getByTestId("pet-delete-cancel").click()
  await expect(row.getByTestId("pet-delete-confirm")).toHaveCount(0)
  await expect(row).toBeVisible()

  await row.getByTestId("pet-actions").click()
  await row.getByTestId("pet-menu-delete").click()
  await row.getByTestId("pet-delete-confirm-button").click()
  await expect(row).toHaveCount(0)
  expect(external).toEqual([])
})
