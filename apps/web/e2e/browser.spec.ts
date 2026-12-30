import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Browser pane lifecycle against the deterministic fake backend (#221): a
 * viewer watches the static frame without input controls, a controller gets
 * the input surface and the control lease, and closing the pane unmounts it.
 * No real Chromium exists in the fake.
 */
// Residual: the native app has no Hans browser pane or control lease yet.
test.skip("a viewer watches, a controller drives and the pane closes", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  await page.getByTestId("browser-toggle").click()
  const pane = page.getByTestId("browser-pane")
  await expect(pane).toBeVisible()

  // Viewer: the fake pushes one frame, but no input controls exist.
  await page.getByTestId("browser-attach-viewer").click()
  await expect(page.getByTestId("browser-role")).toContainText("Watching as viewer")
  await expect(page.getByTestId("browser-frame")).toBeVisible()
  await expect(page.getByTestId("browser-control-toggle")).toHaveCount(0)
  await expect(page.getByTestId("browser-signin")).toHaveCount(0)

  await page.getByTestId("browser-detach").click()
  await expect(page.getByTestId("browser-attach-viewer")).toBeVisible()

  // Controller: takes the lease and gets fill/Enter/scroll plus sign-in.
  await page.getByTestId("browser-attach-controller").click()
  await expect(page.getByTestId("browser-control-toggle")).toBeVisible()
  await page.getByTestId("browser-control-toggle").click()
  await expect(page.getByTestId("browser-control")).toContainText("You hold control.")
  await expect(page.getByTestId("browser-signin")).toBeVisible()

  await page.getByTestId("browser-close").click()
  await expect(pane).toHaveCount(0)
  expect(external).toEqual([])
})
