import { expect, test, type Page } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Pin/archive flows at a phone viewport (issue #80, spec 15 MV-03/MV-04,
 * spec 09): keyboard/touch operable at 390 px, destructive archive behind an
 * acknowledgement, archived chats findable through the sidebar filter.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

/** Row menu for the active session, identified by its href + aria-current contract. */
function activeRowMenu(page: Page) {
  return page.locator('a[data-testid="session-item"][aria-current="page"]')
    .locator('xpath=following-sibling::button[@data-testid="session-row-menu"][1]')
}

function sessionLink(page: Page, sessionID: string) {
  return page.locator(`a[data-testid="session-item"][href="/c/${sessionID}"]`)
}

/** Creates a chat through the palette (drawer is closed here) and renames it. */
async function createNamedChat(page: Page, title: string): Promise<string> {
  await page.getByTestId("palette-open").click()
  await page.getByTestId("palette-list").getByRole("option", { name: "New chat" }).click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)
  const sessionID = new URL(page.url()).pathname.split("/").pop() ?? ""

  await page.getByTestId("session-toggle").click()
  await activeRowMenu(page).press("Enter")
  await page.getByTestId("session-row-rename").press("Enter")
  await page.getByTestId("chat-rename-form").locator("input, textarea").fill(title)
  await page.getByTestId("chat-rename-save").press("Enter")
  await expect(sessionLink(page, sessionID)).toHaveAccessibleName(title)
  return sessionID
}

/** Opens the collapsed narrow sidebar panel (home already shows it). */
async function openDrawer(page: Page): Promise<void> {
  if (await page.getByTestId("session-toggle").getAttribute("aria-expanded") === "false") {
    await page.getByTestId("session-toggle").click()
  }
  await expect(page.getByRole("navigation", { name: "Chat sessions" })).toBeAttached()
}

test("pinning moves the chat into the Pinned section and survives reload", async ({
  page,
}, testInfo) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  const title = `Pin target ${testInfo.workerIndex}-${Date.now()}`
  const sessionID = await createNamedChat(page, title)

  await activeRowMenu(page).press("Enter")
  await expect(page.getByTestId("session-row-pin")).toHaveText("Pin chat")
  await page.getByTestId("session-row-pin").press("Enter")

  // In the drawer the chat sits in the Pinned section only, never duplicated.
  await openDrawer(page)
  const pinned = page.getByTestId("session.pinned")
  await expect(pinned).toHaveAttribute("aria-expanded", "true")
  await expect(sessionLink(page, sessionID)).toBeVisible()
  await expect(sessionLink(page, sessionID)).toHaveCount(1)

  // The pin is stored on the BFF, so a reload keeps the chat in Pinned.
  await page.reload()
  await openDrawer(page)
  await expect(page.getByTestId("session.pinned")).toHaveAttribute("aria-expanded", "true")
  await expect(sessionLink(page, sessionID)).toBeVisible()

  expect(external).toEqual([])
})

test("archive needs acknowledgement, then unarchives from sidebar search", async ({
  page,
}, testInfo) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  const title = `Archive target ${testInfo.workerIndex}-${Date.now()}`
  const sessionID = await createNamedChat(page, title)

  await activeRowMenu(page).press("Enter")
  await page.getByTestId("session-row-archive").press("Enter")

  const dialog = page.getByTestId("chat-archive-dialog")
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(title)
  await expect(page.getByTestId("chat-archive-confirm")).toBeDisabled()
  await page.getByTestId("chat-archive-ack").press("Space")
  await expect(page.getByTestId("chat-archive-confirm")).toBeEnabled()
  await page.getByTestId("chat-archive-confirm").press("Enter")
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)

  // Gone from the sidebar sections...
  await expect(sessionLink(page, sessionID)).toHaveCount(0)

  // ...but the sidebar filter finds it with its archived marker.
  await page.getByRole("textbox", { name: "Filter chats by title" }).fill(title)
  const link = sessionLink(page, sessionID)
  await expect(link).toBeVisible()
  await expect(link).toContainText("Archived")
  await expect(link).toHaveAttribute("aria-label", /Archived/)

  const unarchive = page.locator('[data-testid="session-unarchive"]')
  await unarchive.press("Enter")
  await expect(link).not.toContainText("Archived")
  await expect(unarchive).toHaveCount(0)

  // Unarchived, the chat is a normal sidebar entry again.
  await page.getByRole("textbox", { name: "Filter chats by title" }).fill("")
  await expect(sessionLink(page, sessionID)).toBeVisible()

  expect(external).toEqual([])
})
