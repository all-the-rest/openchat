/// <reference lib="es2024.promise" />
import { expect, test } from "@playwright/test"
import { E2E_EMAIL, storedKey } from "./helpers"

test("scoped language and title survive a blocked probe, failure and retry", async ({ page }) => {
  await page.addInitScript(({ user, key }) => {
    localStorage.setItem("openchat.lastUser", user)
    localStorage.setItem(key, "de")
  }, { user: E2E_EMAIL, key: storedKey("openchat.locale") })
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let probes = 0
  let retrying = false
  await page.route("**/api/auth/me", async (route) => {
    probes++
    // React StrictMode can issue more than one initial probe in development.
    // All boot probes fail together; the user-triggered retry is a new phase.
    const retry = retrying
    await (retry ? second.promise : first.promise)
    await route.fulfill({ status: retry ? 401 : 503, json: {} })
  })
  try {
    await page.goto("/c/private")
    await expect.poll(() => probes).toBeGreaterThan(0)
    await expect(page.locator("html")).toHaveAttribute("lang", "de")
    await expect(page).toHaveTitle("Wird geladen…")
    await expect(page.getByTestId("new-chat")).toHaveCount(0)
    first.resolve()
    await expect(page).toHaveTitle("Die App konnte den Server nicht erreichen.")
    await expect(page.locator("html")).toHaveAttribute("lang", "de")
    const initialProbes = probes
    retrying = true
    await page.getByRole("button", { name: "Erneut versuchen" }).click()
    await expect.poll(() => probes).toBeGreaterThan(initialProbes)
    await expect(page).toHaveTitle("Wird geladen…")
    second.resolve()
    await expect(page.getByTestId("login-email")).toBeVisible()
  } finally {
    first.resolve()
    second.resolve()
  }
})
