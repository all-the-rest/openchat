import { expect, test } from "./native-fixture"
import type { SessionInfo } from "@openchat/contracts"
import { guardExternalRequests, login } from "./helpers"

test("Ctrl+K searches a chat title and opens the session", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)

  // A title is what the palette searches; the UI-created chat has none, so the
  // fixture creates one through the same authenticated API the app uses.
  const created = await page.request.post("/api/sessions", {
    data: { title: "Palette target chat" },
  })
  expect(created.ok()).toBe(true)
  const session = (await created.json()) as SessionInfo

  // The shortcut listener is a layout effect, so the painted opener proves it
  // is armed. Wait for it before sending the keys: waiting for the URL alone
  // can fire while the shell is still mounting and swallow the first Ctrl+K.
  await expect(page.getByTestId("palette-open")).toBeVisible()
  await page.keyboard.press("Control+k")
  const palette = page.getByTestId("command-palette")
  await expect(palette).toBeVisible()
  await expect(page.getByTestId("palette-input")).toBeFocused()

  await page.keyboard.insertText("Palette target")
  const hit = page.getByTestId("palette-chat-option").filter({ hasText: "Palette target chat" })
  await expect(hit).toBeVisible()
  // Rune assigns a dynamic id to the separate active-descendant mirror.
  await expect.poll(() => page.evaluate(() => {
    const id = document.querySelector('input[aria-activedescendant], textarea[aria-activedescendant]')?.getAttribute("aria-activedescendant")
    return id && document.getElementById(id)?.getAttribute("aria-label")
  })).toContain("Palette target chat")

  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(new RegExp(`/c/${session.id}$`))
  await expect(palette).toHaveCount(0)

  expect(external).toEqual([])
})
