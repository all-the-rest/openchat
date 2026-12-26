import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, runeInit, startChat } from "./helpers"

// The message action row is the Rune island `openchat-message-actions` (#165,
// #261). No other spec drives it, so this one owns the browser contract: the
// seat mounts, the mirror carries the actions as named buttons, and pressing a
// mirrored control reaches the React handler.
test.beforeEach(async ({ page }) => {
  // CPU rasterizer (headless CI has no GPU) plus the automation mirror so the
  // mirrored buttons can be pressed like DOM controls.
  await runeInit(page, { automation: true })
})

test("the action row runs as a Rune island and its intents reach the host", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").fill("hello actions")
  await page.getByTestId("send").click()

  const userMessage = page.getByTestId("message-user").last()
  await expect(userMessage).toBeVisible()
  const row = userMessage.locator(
    '[data-testid="rune-surface"][data-rune-island="openchat-message-actions"]',
  )
  await expect(row).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })

  // Edit and branch are host actions on a user message; Continue and Retry are
  // assistant-only and must not be rendered here.
  await expect(row.getByRole("button", { name: "Copy message" })).toBeVisible()
  await expect(row.getByRole("button", { name: "Continue" })).toHaveCount(0)
  const edit = row.getByRole("button", { name: "Edit message" })
  await expect(edit).toBeVisible({ timeout: 30_000 })

  await edit.click()
  const editing = page.getByTestId("composer-editing")
  await expect(editing).toBeVisible()
  const notice = editing.locator(
    '[data-testid="rune-surface"][data-rune-island="openchat-composer-edit-notice"]',
  )
  await expect(notice).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  await expect(notice.getByText("Editing a message. Sending creates a new branch.")).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByTestId("composer")).toHaveValue("hello actions")
  await notice.getByRole("button", { name: "Cancel" }).click()
  await expect(editing).toBeHidden()

  // The assistant row has no user-only action.
  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toBeVisible()
  const assistantRow = assistant.locator(
    '[data-testid="rune-surface"][data-rune-island="openchat-message-actions"]',
  )
  await expect(assistantRow).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  await expect(assistantRow.getByRole("button", { name: "Edit message" })).toHaveCount(0)
  await expect(assistantRow.getByRole("button", { name: "Copy message" })).toBeVisible()

  expect(external).toEqual([])
})
