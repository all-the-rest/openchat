import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login, runeInit } from "./helpers"

// Sidebar search hits are Rune islands (#165, #261): CPU rasterizer on a
// headless CI without WebGPU.
test.beforeEach(async ({ page }) => {
  await runeInit(page)
})

/**
 * Pin/archive flows at a phone viewport (issue #80, spec 15 MV-03/MV-04,
 * spec 09): keyboard/touch operable at 390 px, destructive archive behind an
 * acknowledgement, archived chats findable through the sidebar filter.
 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

/** Creates a chat through the app-bar menu (the drawer is closed here) and renames it. */
async function createNamedChat(page: Page, title: string): Promise<string> {
  await page.getByTestId("app-bar-menu").click()
  await page.getByTestId("app-bar-menu-panel").getByTestId("menu-new-chat").click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)
  const sessionID = new URL(page.url()).pathname.split("/").pop() ?? ""

  await page.getByTestId("chat-menu").click()
  await page.getByTestId("chat-rename").click()
  await page.getByTestId("chat-rename-form").locator("input").fill(title)
  await page.getByTestId("chat-rename-save").click()
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible()
  return sessionID
}

async function openDrawer(page: Page): Promise<void> {
  await page.getByTestId("sidebar-toggle").click()
  await expect(page.locator("#app-sidebar")).toBeVisible()
}

test("pinning moves the chat into the Pinned section and survives reload", async ({
  page,
}, testInfo) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  const title = `Pin target ${testInfo.workerIndex}-${Date.now()}`
  const sessionID = await createNamedChat(page, title)

  await page.getByTestId("chat-menu").click()
  await expect(page.getByTestId("chat-pin")).toHaveText("Pin chat")
  await page.getByTestId("chat-pin").click()
  await expect(page.getByTestId("chat-menu-status")).toHaveText("Chat pinned.")

  // In the drawer the chat sits in the Pinned section only, never duplicated.
  await openDrawer(page)
  const pinnedList = page.getByTestId("sidebar-pinned-list")
  await expect(
    pinnedList.locator(`[data-testid="session-item"][data-session-id="${sessionID}"]`),
  ).toBeVisible()
  await expect(
    page.locator(`[data-testid="session-item"][data-session-id="${sessionID}"]`),
  ).toHaveCount(1)

  // Collapse two times: state persists across a reload.
  await page.getByTestId("sidebar-pinned-toggle").click()
  await expect(page.getByTestId("sidebar-pinned-toggle")).toHaveAttribute("aria-expanded", "false")
  await page.reload()
  await openDrawer(page)
  await expect(page.getByTestId("sidebar-pinned-toggle")).toHaveAttribute("aria-expanded", "false")
  await expect(page.getByTestId("sidebar-pinned-list")).toBeHidden()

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

  await page.getByTestId("chat-menu").click()
  await page.getByTestId("chat-archive").click()

  const dialog = page.getByTestId("chat-archive-dialog")
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(title)
  await expect(page.getByTestId("chat-archive-confirm")).toBeDisabled()
  await page.getByTestId("chat-archive-ack").check()
  await expect(page.getByTestId("chat-archive-confirm")).toBeEnabled()
  await page.getByTestId("chat-archive-confirm").click()
  await expect(page).toHaveURL(/\/$/)

  // Gone from the sidebar sections...
  await openDrawer(page)
  await expect(
    page.locator(`[data-testid="session-item"][data-session-id="${sessionID}"]`),
  ).toHaveCount(0)

  // ...but the sidebar filter finds it with its archived marker.
  await page.getByTestId("session-filter").fill(title)
  // The search hit is a Rune island (#165, #261): the host NavLink carries the
  // row testid, id and sole accessible name; the island mirror paints the badge.
  const link = page.locator(
    `[data-testid="session-search-row"][data-session-id="${sessionID}"]`,
  )
  await expect(link).toBeVisible()
  await expect(link.getByTestId("session-archived-badge")).toHaveText("Archived")
  await expect(link).toHaveAttribute("aria-label", /Archived/)

  const unarchive = page.getByTestId("session-unarchive")
  await unarchive.click()
  await expect(link.getByTestId("session-archived-badge")).toHaveCount(0)
  await expect(unarchive).toHaveCount(0)

  // Unarchived, the chat is a normal sidebar entry again.
  await page.getByTestId("session-filter").fill("")
  await expect(
    page.locator(`[data-testid="session-item"][data-session-id="${sessionID}"]`),
  ).toBeVisible()

  expect(external).toEqual([])
})
