import { expect, test } from "./native-fixture"
import { E2E_EMAIL, storedKey } from "./helpers"

for (const path of [
  "/", "/c/cold", "/settings/appearance", "/login", "/accept-invite",
  "/shared/invalid", "/share?text=test", "/agent/cold", "/unknown",
]) {
  test(`cold native entry: ${path}`, async ({ page }) => {
    let instances = 0
    const glue = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/app.js"))
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/app_bg.wasm")) instances++
    })
    await page.goto(path)
    const moduleResponse = await glue
    expect(new URL(moduleResponse.url()).searchParams.has("import")).toBe(false)
    expect(moduleResponse.status()).toBe(200)
    await expect(page.locator("#root")).toHaveAttribute("data-rune-boot", "mounted")
    await expect(page.locator("canvas").first()).toBeVisible()
    if (path === "/accept-invite") {
      await expect(page.getByTestId("accept-invite")).toBeVisible()
    } else if (path.startsWith("/shared/")) {
      await expect(page.getByTestId("shared-chat-unavailable")).toBeVisible()
    } else {
      await expect(page.getByTestId("login-page")).toBeVisible()
    }
    await expect(page.locator("[data-rune-island]")).toHaveCount(0)
    expect(instances).toBe(1)
  })
}

test("scoped language and title survive a blocked probe, failure and retry", async ({ page }) => {
  await page.addInitScript(({ user, key }) => {
    localStorage.setItem("openchat.lastUser", user)
    localStorage.setItem(key, "de")
  }, { user: E2E_EMAIL, key: storedKey("openchat.locale") })
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let probes = 0
  await page.route("**/api/auth/me", async (route) => {
    const attempt = ++probes
    await (attempt === 1 ? first.promise : second.promise)
    await route.fulfill({ status: attempt === 1 ? 503 : 401, json: {} })
  })
  try {
    await page.goto("/c/private")
    await expect.poll(() => probes).toBe(1)
    await expect(page.locator("html")).toHaveAttribute("lang", "de")
    await expect(page).toHaveTitle("Wird geladen…")
    await expect(page.getByTestId("new-chat")).toHaveCount(0)
    first.resolve()
    await expect(page).toHaveTitle("Die App konnte den Server nicht erreichen.")
    await expect(page.locator("html")).toHaveAttribute("lang", "de")
    await page.getByRole("button", { name: "Erneut versuchen" }).click()
    await expect.poll(() => probes).toBe(2)
    await expect(page).toHaveTitle("Wird geladen…")
    second.resolve()
    await expect(page.getByTestId("login-page")).toBeVisible()
  } finally {
    first.resolve()
    second.resolve()
  }
})
