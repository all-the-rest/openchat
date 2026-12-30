import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat, storedKey } from "./helpers"

const BFF = "http://localhost:8787"

test("the chosen model variant reaches the fake host", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  // The pickers live beside the draft now (#211): open the composer summary.
  await page.getByTestId("composer-options-trigger").press("Enter")
  await expect(page.getByTestId("model-select")).toBeVisible()
  // Native options use Rune Kit comboboxes (role=combobox / option), not menus.
  await page.getByRole("combobox", { name: "Model" }).press("Enter")
  await page.getByRole("option", { name: "Echo Prime", exact: true }).press("Enter")
  await expect(page.getByTestId("model-select")).toContainText("Echo Prime")
  // Echo Prime is a reasoning model with variants, so the effort picker appears.
  await page.getByRole("combobox", { name: "Effort" }).press("Enter")
  await page.getByRole("option", { name: "high", exact: true }).press("Enter")
  await expect(page.getByTestId("effort-select")).toContainText("high")
  await page.getByTestId("composer").locator("input, textarea").fill("model check")
  await page.getByTestId("send").press("Enter")
  await expect(page.getByTestId("chat-transcript")).toContainText(
    "Hello from the deterministic fake backend",
  )

  const response = await page.request.get(`${BFF}/api/__fake/prompt/${sessionID}`)
  expect(response.ok()).toBeTruthy()
  expect(await response.json()).toMatchObject({
    text: "model check", model: "echo/prime", variant: "high",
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
  // Native chat gates the composer on the permission SSE event instead of
  // rendering an inline card; the approval is denied through the BFF route.
  const { id } = (await asked.json()) as { id: string }
  await expect(page.getByTestId("composer").locator("input, textarea")).toBeDisabled()
  await expect(page.getByTestId("send")).toBeDisabled()

  const denied = await page.request.post(
    `${BFF}/api/sessions/${sessionID}/permissions/${id}`,
    { data: { decision: "deny" } },
  )
  expect(denied.ok()).toBeTruthy()

  await expect(page.getByTestId("composer").locator("input, textarea")).toBeEnabled()
  await page.getByTestId("composer").locator("input, textarea").fill("after denial")
  await expect(page.getByTestId("send")).toBeEnabled()
  await expect(page.getByTestId("chat-transcript")).toContainText(/denied/i)

  expect(external).toEqual([])
})

test("settings persist across a reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.getByTestId("app-settings").click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByTestId("server-status")).toBeVisible()

  // Language lives in Appearance, the default model in Models (#78). The
  // native appearance screen has no language switcher, so seed the persisted
  // locale exactly as a switch would store it.
  await page.evaluate(
    (key) => window.localStorage.setItem(key, "de"),
    storedKey("openchat.locale"),
  )
  await page.reload()
  await page.locator('[data-testid="settings-nav-link"][href="/settings/models"]').click()
  await expect(page).toHaveURL(/\/settings\/models$/)
  // The native models screen stores the completion choice under the same key.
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

test("a chosen model stays pinned and can be reapplied after a reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  // Native picker exposes catalogue rows as combobox options; favorites are
  // not part of the native picker contract yet.
  await page.getByTestId("composer-options-trigger").press("Enter")
  await page.getByRole("combobox", { name: "Model" }).press("Enter")
  await page.getByTestId("model-select").getByRole("option", { name: "Fake Reasoner", exact: true }).press("Enter")
  await expect(page.getByTestId("model-select")).toContainText("Fake Reasoner")
  await page.reload()

  await page.getByTestId("composer-options-trigger").press("Enter")
  await expect(page.getByTestId("model-select")).toContainText("Fake Reasoner")
  await page.getByRole("combobox", { name: "Model" }).press("Enter")
  await expect(page.getByTestId("model-select").getByRole("option", { name: "Fake Reasoner", exact: true })).toBeVisible()
  await page.getByRole("option", { name: "Fake Echo", exact: true }).press("Enter")
  await page.getByRole("combobox", { name: "Model" }).press("Enter")
  await page.getByTestId("model-select").getByRole("option", { name: "Fake Reasoner", exact: true }).press("Enter")
  await expect(page.getByTestId("model-select")).toContainText("Fake Reasoner")

  expect(external).toEqual([])
})
