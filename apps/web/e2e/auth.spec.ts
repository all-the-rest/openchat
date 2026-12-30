import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

test("anonymous access requires login and lands on the empty landing page", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByTestId("login-email")).toBeVisible()
  await expect(page.getByTestId("login-password")).toBeVisible()

  await login(page)
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible()
  await expect(page.getByTestId("composer")).toBeVisible()

  // The landing page is shared state, so this test also creates its own chat;
  // nothing here depends on which chats the other workers already made.
  await startChat(page)

  expect(external).toEqual([])
})

test("login and landing mount one native app without React modules or islands", async ({ page }) => {
  const requests: string[] = []
  let instances = 0
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    requests.push(pathname)
    if (pathname.endsWith("/app_bg.wasm")) instances++
  })

  await page.goto("/")
  await expect(page.getByTestId("login-email")).toBeVisible()
  await login(page)
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible()

  await expect(page.locator("#root")).toHaveAttribute("data-rune-boot", "mounted")
  await expect(page.locator("canvas").first()).toBeVisible()
  await expect(page.locator("[data-rune-island]")).toHaveCount(0)
  expect(requests.filter((path) => path.startsWith("/src/") && path.endsWith(".tsx"))).toEqual([])
  expect(instances).toBe(1)
})
