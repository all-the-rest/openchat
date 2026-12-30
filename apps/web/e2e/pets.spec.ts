import { expect, test, type Locator, type Page } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"
import { seedPet, uniquePetName } from "./pets-fixture"

/**
 * `/settings/pets` management home (#89 slice B) against the fake backend:
 * responsive layout without horizontal overflow, the native edit dialog and a
 * delete that only happens after confirmation. Rows are matched by their
 * unique names because parallel workers share one backend.
 */
function petRow(page: Page, name: string): Locator {
  return page.locator('[data-testid="pet-row"]', { hasText: name })
}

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

test("the edit dialog renames a pet and persists it", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openPets(page)
  const original = uniquePetName("Before")
  const renamed = uniquePetName("After")
  await seedPet(page.request, original)

  await page.reload()
  const row = petRow(page, original)
  await expect(row).toBeVisible()
  await row.getByTestId("pet-row-edit").click()
  await expect(page.getByRole("dialog", { name: "Edit pet" })).toBeVisible()
  await page.getByTestId("pet-edit-name").locator("input, textarea").fill(renamed)
  await page.getByTestId("pet-edit-save").click()
  await expect(page.getByRole("dialog", { name: "Edit pet" })).toHaveCount(0)

  await page.reload()
  await expect(petRow(page, renamed)).toBeVisible()
  await expect(petRow(page, original)).toHaveCount(0)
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

  await row.getByTestId("pet-row-delete").click()
  await expect(row.getByTestId("pet-delete-confirm")).toBeVisible()
  await expect(row).toBeVisible()

  await row.getByTestId("pet-delete-cancel").click()
  await expect(row.getByTestId("pet-delete-confirm")).toHaveCount(0)
  await expect(row).toBeVisible()

  await row.getByTestId("pet-row-delete").click()
  await row.getByTestId("pet-delete-confirm-button").click()
  await expect(row).toHaveCount(0)
  expect(external).toEqual([])
})
