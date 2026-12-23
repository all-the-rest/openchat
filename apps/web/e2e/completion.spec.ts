import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat, storedKey } from "./helpers"

const BFF = "http://localhost:8787"

test("the chosen model variant reaches the fake host", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  // The pickers live beside the draft now (#211): open the composer summary.
  await page.getByTestId("composer-options-trigger").click()
  await expect(page.getByTestId("model-select")).toBeVisible()
  await page.getByTestId("model-select").click()
  await page.getByRole("menuitem", { name: /Fake Echo: thorough/ }).click()
  await expect(page.getByTestId("model-select")).toContainText("Fake Echo: thorough")
  await page.getByTestId("composer").fill("model check")
  await page.getByTestId("send").click()
  await expect(page.getByTestId("transcript")).toContainText("Hello from the deterministic fake backend")

  const response = await page.request.get(`${BFF}/api/__fake/prompt/${sessionID}`)
  expect(response.ok()).toBeTruthy()
  expect(await response.json()).toMatchObject({
    text: "model check", model: "fake/echo", variant: "thorough",
  })

  expect(external).toEqual([])
})

test("an approval card blocks sending until denied and notes the denial", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  const asked = await page.request.post(`${BFF}/api/__fake/permission`, {
    data: { sessionID, tool: "bash", action: "Run pnpm test" },
  })
  expect(asked.ok()).toBeTruthy()

  const card = page.getByTestId("permission-card")
  await expect(card).toBeVisible()
  await expect(card).toContainText("bash requests:")
  await expect(card).toContainText("Run pnpm test")
  await expect(page.getByTestId("composer")).toBeDisabled()
  await expect(page.getByTestId("send")).toBeDisabled()

  await page.getByTestId("permission-deny").click()

  await expect(card).toHaveCount(0)
  await expect(page.getByTestId("composer")).toBeEnabled()
  await page.getByTestId("composer").fill("after denial")
  await expect(page.getByTestId("send")).toBeEnabled()
  await expect(page.getByTestId("transcript")).toContainText(/denied/i)

  expect(external).toEqual([])
})

test("settings persist across a reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  // The models sub-view is a Rune island (#165): its controls are only
  // operable through the accessibility mirror in automation mode.
  await page.addInitScript(() => {
    const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
    host.RUNE_AUTOMATION = true
    host.RUNE_CPU_FIRST = "only"
  })
  await page.goto("/")
  await login(page)

  await page.getByTestId("app-settings").click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByTestId("server-status")).toBeVisible()

  const content = page.getByTestId("app-content")
  // Language lives in Appearance, the default model in Models (#78). The
  // language switch is inside the Rune Appearance island (#165), whose
  // controls are not reachable through the accessibility mirror yet: seed
  // the persisted locale and reload, exactly what the switch stores.
  await page.evaluate(
    (key) => window.localStorage.setItem(key, "de"),
    storedKey("openchat.locale"),
  )
  await page.reload()
  await content.locator('[data-testid="settings-nav-link"][href="/settings/models"]').click()
  await expect(page).toHaveURL(/\/settings\/models$/)
  // The Rune Models island owns the default control now (#165), and its
  // buttons are not distinguishable through the accessibility mirror: seed
  // the persisted completion exactly as the control stores it.
  await page.evaluate(
    (key) => window.localStorage.setItem(key, JSON.stringify({ model: "fake/echo", variant: null, agent: null })),
    storedKey("openchat.completion"),
  )
  await page.reload()

  await expect(page.locator("html")).toHaveAttribute("lang", "de")
  await expect.poll(() =>
    page.evaluate((key) => window.localStorage.getItem(key), storedKey("openchat.completion")),
  ).toContain("fake/echo")
  // Browser-default marker copy since #78 (settings.modelsBrowserDefault).
  await expect(page.getByText("Standard auf diesem Browser", { exact: true })).toBeVisible()
  expect(external).toEqual([])
})

test("a favourite stays pinned and can be reapplied after a reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  await page.getByTestId("composer-options-trigger").click()
  await expect(page.getByTestId("model-select")).toBeVisible()
  await page.getByTestId("model-select").click()
  await page.getByRole("button", { name: "Add Fake Reasoner to favorites" }).click()
  await expect(page.getByTestId("model-option").first()).toContainText("Fake Reasoner")
  await page.reload()

  await page.getByTestId("composer-options-trigger").click()
  await expect(page.getByTestId("model-select")).toBeVisible()
  await page.getByTestId("model-select").click()
  await expect(page.getByTestId("model-option").first()).toContainText("Fake Reasoner")
  await page.getByTestId("model-option").first().click()
  await expect(page.getByTestId("model-select")).toContainText("Fake Reasoner")

  expect(external).toEqual([])
})
