import { readFileSync } from "node:fs"
import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"
import { seedPet, uniquePetName } from "./pets-fixture"

test("default model and agent can be selected, retained through reload, and cleared", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/models")
  const echo = page.getByTestId("model-row").filter({ hasText: "Fake Echo" })
  await expect(echo).toBeVisible()
  await expect(echo.getByTestId("model-context")).toBeVisible()
  await echo.getByTestId("model-set-default").click()
  await expect(echo.getByText("Default on this browser", { exact: true })).toBeVisible()

  await page.reload()
  await expect(echo.getByText("Default on this browser", { exact: true })).toBeVisible()
  await page.goto("/settings/agents")
  await expect(page.getByTestId("settings-agents")).toBeVisible()
  await page.getByTestId("agent-set-default").first().click()
  await expect(page.getByText("Default agent on this browser", { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText("Default agent on this browser", { exact: true })).toBeVisible()
  await page.getByTestId("agent-clear-default").click()
  await expect(page.getByText("Default agent on this browser", { exact: true })).toHaveCount(0)
  await expect(page.getByTestId("agent-clear-default")).toHaveCount(0)
  await page.goto("/settings/models")
  await page.getByTestId("model-clear-default").click()
  await expect(echo.getByText("Default on this browser", { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId("model-clear-default")).toHaveCount(0)
  expect(external).toEqual([])
})

test("instruction edits enable save, cancel restores the text, and saved text survives reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/agents")
  const editor = page.getByTestId("instructions-editor")
  await expect(editor).toBeVisible()
  const field = editor.getByTestId("instructions-text")
  const save = editor.getByTestId("instructions-save")
  const cancel = editor.getByTestId("instructions-cancel")
  await expect(field).toBeVisible()
  const original = await field.inputValue()
  const edited = `${original}\nSynthetic React E2E edit`
  await expect(save).toBeDisabled()
  await expect(cancel).toBeDisabled()
  await field.fill(edited)
  await expect(save).toBeEnabled()
  await cancel.press("Enter")
  await expect(field).toHaveValue(original)
  await expect(save).toBeDisabled()
  try {
    await field.fill(edited)
    await save.press("Enter")
    await expect(editor.getByText("Saved.", { exact: true })).toBeVisible()
    await page.reload()
    await expect(field).toHaveValue(edited)
  } finally {
    // Restore the fake backend's prior value even if an assertion fails.
    await page.goto("/settings/agents")
    await expect(field).toBeVisible()
    if ((await field.inputValue()) !== original) {
      await field.fill(original)
      await save.press("Enter")
      await expect(editor.getByText("Saved.", { exact: true })).toBeVisible()
    }
  }
  expect(external).toEqual([])
})

test("settings export downloads the selected synthetic Markdown transcript", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const id = await startChat(page)
  await page.getByTestId("composer").fill("Synthetic settings export")
  await page.getByTestId("send").press("Enter")
  await expect(page.getByTestId("message-assistant").last()).toContainText(
    "Hello from the deterministic fake backend.",
    { timeout: 60_000 },
  )
  await page.goto("/settings/data")
  await expect(page.getByTestId("settings-data")).toBeVisible()
  await expect(page.getByTestId("data-export-all")).toBeVisible()
  const row = page.getByTestId("data-session-row").and(page.locator(`[data-session-id="${id}"]`))
  await expect(row).toBeVisible()
  // Keep the existing ordinary disabled-confirmation presentation; never
  // invoke deletion or exercise an authorization boundary in this fixture.
  await expect(page.getByTestId("data-delete-section")).toBeVisible()
  await expect(page.getByTestId("data-delete-confirm")).toBeVisible()
  await expect(page.getByTestId("data-delete-button")).toBeDisabled()
  const downloadPromise = page.waitForEvent("download", { timeout: 30_000 })
  await row.getByTestId("data-export-session").click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/\.md$/)
  const file = await download.path()
  expect(file).not.toBeNull()
  expect(readFileSync(file!, "utf8")).toContain("Synthetic settings export")
  await expect(page.getByTestId("data-status")).toHaveText("Export downloaded.")
  expect(external).toEqual([])
})

test("the accounts settings lists the signed-in synthetic fixture account", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/accounts")
  await expect(page.getByTestId("accounts-settings")).toBeVisible()
  const list = page.getByTestId("accounts-list")
  await expect(list.getByTestId("account-row-owner@localhost")).toBeVisible()
  await expect(list.getByTestId("account-status-owner@localhost")).toHaveText("Active")
  expect(external).toEqual([])
})

test("an edited synthetic pet retains its new name after reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/pets")
  await expect(page.getByTestId("settings-pets")).toBeVisible()
  await expect(page.getByTestId("pet-preset-row")).toBeVisible()
  await expect(page.getByTestId("pet-preset-radio")).toBeChecked()

  const name = uniquePetName("React edit")
  await seedPet(page.request, name)
  await page.reload()
  const row = page.getByTestId("pet-row").filter({ hasText: name })
  await expect(row).toBeVisible()
  await row.getByTestId("pet-actions").click()
  await row.getByTestId("pet-menu-edit").click()
  const dialog = page.getByTestId("pet-edit-dialog")
  await expect(dialog).toBeVisible()
  await dialog.getByTestId("pet-edit-name").fill(`${name} edited`)
  await dialog.getByTestId("pet-edit-save").click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId("pet-row").filter({ hasText: `${name} edited` })).toBeVisible()
  expect(external).toEqual([])
})
