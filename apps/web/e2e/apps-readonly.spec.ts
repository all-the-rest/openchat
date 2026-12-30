import { expect, test } from "./native-fixture"
import { asSeparateClient, guardExternalRequests, login, serverRow } from "./helpers"

/**
 * The non-mutating /apps checks that used to close `apps.spec.ts`: split
 * out for the file-length budget (like `apps-tools.spec.ts`). They never
 * change the host state, so they stay parallel-safe next to the serial
 * inventory block in `apps.spec.ts`.
 */

test("the add dialog fits a 390px viewport", async ({ page }) => {
  const external = guardExternalRequests(page)
  await asSeparateClient(page, "203.0.113.37")
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto("/")
  await login(page)
  await page.goto("/apps")

  await page.getByRole("button", { name: "Add server" }).click()
  const dialog = page.getByRole("dialog", { name: "Add MCP server" })
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)

  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  expect(external).toEqual([])
})

test("a failing action keeps the row and never prints the upstream text", async ({ page }) => {
  const external = guardExternalRequests(page)
  await asSeparateClient(page, "203.0.113.33")

  // A string that could only come from the host: a private address and a token.
  const upstreamText = "connect failed for 10.42.7.9 with token=not-for-the-browser"
  await page.route("**/api/apps/postgres/connect", (route) =>
    route.fulfill({
      status: 502,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "apps_unavailable", message: upstreamText },
      }),
    }),
  )

  await page.goto("/")
  await login(page)
  await page.goto("/apps")

  const postgres = serverRow(page, "Postgres")
  await expect(postgres.getByTestId("apps-server-status")).toHaveText("Failed")
  // Postgres can be below the fold. Playwright cannot scroll Rune's canvas via the DOM mirror.
  await postgres.getByRole("button", { name: "Connect Postgres", exact: true }).press("Enter")

  // The banner is the localised "host did not answer", keyed by the 502 code.
  const banner = page.getByRole("alert").and(page.getByTestId("apps-banner"))
  await expect(banner).toBeVisible()
  await expect(banner).toHaveText(/The host did not answer\./)
  await expect(banner).not.toContainText("apps_unavailable")

  // The row survives the failure with its status and a usable action.
  await expect(postgres.getByTestId("apps-server-status")).toHaveText("Failed")
  await expect(postgres.getByRole("button", { name: "Connect Postgres", exact: true })).toBeEnabled()
  // No global row count here: this test runs parallel to the serial block,
  // which temporarily holds a sixth (user-added) row.

  // The upstream message is in the intercepted response body and nowhere else.
  await expect(page.getByText(upstreamText)).toHaveCount(0)
  await expect(page.locator("body")).not.toContainText("token=not-for-the-browser")
  await expect(page.locator("body")).not.toContainText("10.42.7.9")

  expect(external).toEqual([])
})

test("a deep link lands on the page inside the app shell", async ({ page }) => {
  const external = guardExternalRequests(page)
  await asSeparateClient(page, "203.0.113.34")

  await page.goto("/")
  await login(page)

  // No sidebar click: the URL alone must reach the surface.
  await page.goto("/apps")
  await expect(page).toHaveURL(/\/apps$/)
  await expect(page.locator("h1", { hasText: "Apps" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Servers" })).toBeVisible()

  // It renders inside the native shell: sidebar navigation and its Apps entry.
  await expect(page.getByRole("navigation", { name: "Chat sessions" })).toBeVisible()
  await expect(page.getByTestId("nav-apps")).toBeVisible()

  expect(external).toEqual([])
})
