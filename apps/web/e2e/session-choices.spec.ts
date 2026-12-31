import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

test("existing-session selection uses the offered catalogue and refreshes after a change", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await login(page)
  await expect(page.getByTestId("session-choices-trigger")).toHaveCount(0)
  const session = await startChat(page)
  let revision = 4
  let active = false
  let edits = 0
  await page.route(`**/api/sessions/${session}/capabilities`, async (route) => {
    if (route.request().method() === "PATCH") {
      expect(route.request().postDataJSON()).toEqual({ version: 1, expectedRevision: revision, activate: ["skill:sample"], suppress: [] })
      active = true
      edits++
      revision++
      await route.fulfill({ json: { version: 1, revision } })
      return
    }
    await route.fulfill({ json: { version: 1, supported: true, mode: "native", revision, activationIsIntent: true, catalog: [{ metadata: { id: "skill:sample", name: "Sample skill", description: "Synthetic", exposure: "onDemand", revision: 1 }, active, advertised: false, override: active ? "activate" : "inherit" }] } })
  })
  const trigger = page.getByTestId("session-choices-trigger")
  await trigger.press("Enter")
  const panel = page.getByTestId("session-choices-panel")
  await expect(panel.getByRole("button", { name: "Activate: Sample skill" })).toBeVisible()
  await panel.getByRole("button", { name: "Activate: Sample skill" }).press("Enter")
  await expect(panel.getByRole("button", { name: "Deactivate: Sample skill" })).toBeVisible()
  expect(edits).toBe(1)
  await page.reload()
  await page.getByTestId("session-choices-trigger").press("Enter")
  await expect(page.getByTestId("session-choices-panel").getByRole("button", { name: "Deactivate: Sample skill" })).toBeVisible()
  expect(external).toEqual([])
})

test("keyboard search and conflict refresh keep focus stable during pending operations", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await login(page)
  const session = await startChat(page)
  let revision = 2
  let active = false
  let unblockGet = () => {}
  let unblockPatch = () => {}
  const firstGet = new Promise<void>((resolve) => { unblockGet = resolve })
  const patch = new Promise<void>((resolve) => { unblockPatch = resolve })
  let getCount = 0
  let patchCount = 0
  await page.route(`**/api/sessions/${session}/capabilities`, async (route) => {
    if (route.request().method() === "PATCH") {
      patchCount++
      await patch
      revision++
      active = true
      await route.fulfill({ status: 409, json: { error: "conflict" } })
      return
    }
    if (getCount++ === 0) await firstGet
    await route.fulfill({ json: { version: 1, supported: true, mode: "native", revision, activationIsIntent: true, catalog: [{ metadata: { id: "skill:sample", name: "Sample skill", description: "Synthetic", exposure: "onDemand", revision: 1 }, active, advertised: false, override: active ? "activate" : "inherit" }] } })
  })
  const trigger = page.getByTestId("session-choices-trigger")
  await trigger.press("Enter")
  const panel = page.getByTestId("session-choices-panel")
  const search = panel.getByTestId("session-choices-search").locator("input, textarea")
  await expect.poll(() => getCount).toBe(1)
  await expect(panel).toBeVisible()
  await expect(search).toBeFocused()
  unblockGet()
  const activate = panel.getByRole("button", { name: "Activate: Sample skill" })
  await expect(activate).toBeVisible()
  await search.fill("no match")
  await expect(activate).toHaveCount(0)
  await search.fill("")
  await expect(activate).toBeVisible()
  await search.press("Tab")
  await expect(panel.getByRole("button", { name: "Refresh selection" })).toBeFocused()
  await activate.press("Enter")
  await expect.poll(() => patchCount).toBe(1)
  await expect(search).toBeFocused()
  const composer = page.getByTestId("composer").locator("input, textarea")
  await composer.focus()
  unblockPatch()
  await expect(panel.getByText("Selection changed elsewhere. Review the refreshed state before editing.")).toBeVisible()
  await expect(panel.getByRole("button", { name: "Deactivate: Sample skill" })).toBeVisible()
  await expect(composer).toBeFocused()
  await search.press("Escape")
  await expect(panel).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(patchCount).toBe(1)
  expect(external).toEqual([])
})
