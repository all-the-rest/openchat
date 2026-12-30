import { expect, test } from "./native-fixture"
import { E2E_EMAIL, guardExternalRequests, login, startChat, storedKey } from "./helpers"

/** Native draft key (`chat_screen/draft_store.rs`: `openchat.rune.draft.<owner>:<id>`). */
function draftKey(sessionID: string): string {
  return storedKey(`openchat.rune.draft.${encodeURIComponent(E2E_EMAIL)}:${sessionID}`)
}

test("a session draft survives reload and is available on first load in another tab", async ({
  page,
  context,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)
  const composer = page.getByTestId("composer").locator("input, textarea")
  await composer.fill("kept across reload")
  await page.reload()
  await expect(page.getByTestId("composer").locator("input, textarea")).toHaveValue(
    "kept across reload",
  )

  const otherTab = await context.newPage()
  const otherExternal = guardExternalRequests(otherTab)
  await otherTab.goto(`/c/${sessionID}`)
  await expect(otherTab.getByTestId("composer").locator("input, textarea")).toHaveValue(
    "kept across reload",
  )

  expect(external).toEqual([])
  expect(otherExternal).toEqual([])
})

test("clearing or sending a draft remains cleared after reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)
  const composer = page.getByTestId("composer").locator("input, textarea")

  await composer.fill("clear this")
  await composer.press("ControlOrMeta+a")
  await composer.press("Backspace")
  await expect.poll(() =>
    page.evaluate((key) => localStorage.getItem(key), draftKey(sessionID)),
  ).toBeNull()
  await page.reload()
  await expect(page.getByTestId("composer").locator("input, textarea")).toHaveValue("")

  await page.getByTestId("composer").locator("input, textarea").fill("send this")
  await page.getByTestId("send").press("Enter")
  await expect(page.getByTestId("composer").locator("input, textarea")).toHaveValue("")
  await expect.poll(() =>
    page.evaluate((key) => localStorage.getItem(key), draftKey(sessionID)),
  ).toBeNull()
  await page.reload()
  await expect(page.getByTestId("composer").locator("input, textarea")).toHaveValue("")
  expect(external).toEqual([])
})
