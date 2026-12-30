import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat, storedKey } from "./helpers"

const THEME_NAMES = { dark: "openchat", light: "openchat-light" } as const

// Pin the OS preference so the initial theme is deterministic; the choice then
// has exactly one correct target.
test.use({ colorScheme: "light" })

test("locale and theme preferences persist and switch the document", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.goto("/settings/appearance")
  await expect(page.getByRole("heading", { level: 1, name: "Appearance" })).toBeVisible()
  const html = page.locator("html")
  await expect(html).toHaveAttribute("data-theme", THEME_NAMES.light)

  // Interface language is a Rune radio group; the bridge syncs <html lang>.
  await page.getByRole("radio", { name: "Deutsch" }).check()
  await expect(html).toHaveAttribute("lang", "de")
  await expect
    .poll(() =>
      page.evaluate((key) => window.localStorage.getItem(key), storedKey("openchat.locale")),
    )
    .toBe("de")
  await expect(page.getByRole("radio", { name: "English" })).toBeVisible()

  // Theme choices persist through the bridge; <html data-theme> resolves on boot.
  await page.getByRole("radio", { name: "Dark" }).check()
  await expect
    .poll(() =>
      page.evaluate((key) => window.localStorage.getItem(key), storedKey("openchat.theme")),
    )
    .toBe("dark")
  await page.reload()
  await expect(html).toHaveAttribute("data-theme", THEME_NAMES.dark)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.colorScheme))
    .toBe("dark")

  await page.goto("/settings/appearance")
  await page.getByRole("radio", { name: "Light" }).check()
  await expect
    .poll(() =>
      page.evaluate((key) => window.localStorage.getItem(key), storedKey("openchat.theme")),
    )
    .toBe("light")
  await page.reload()
  await expect(html).toHaveAttribute("data-theme", THEME_NAMES.light)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.colorScheme))
    .toBe("light")

  expect(external).toEqual([])
})
