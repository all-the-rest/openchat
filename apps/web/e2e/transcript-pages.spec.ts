import { expect, test } from "./native-fixture"
import { login, startChat } from "./helpers"

test("large fake history opens the latest bounded page and fetches older turns on demand", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/")
  await login(page)
  const id = await startChat(page)
  // 500 rows per deterministic fixture call; no provider requests or UI inserts.
  for (let i = 0; i < 32; i++) {
    const seeded = await page.request.post("/api/__fake/transcript", { data: { sessionID: id, count: 500 } })
    expect(seeded.ok()).toBe(true)
  }
  const route = `/api/sessions/${id}/messages`
  const full = await page.request.get(route)
  expect(full.ok()).toBe(true)
  expect((await full.body()).byteLength).toBeGreaterThan(4 * 1024 * 1024)

  const legacy: string[] = []
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === route) legacy.push(req.url())
  })
  const first = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `${route}/page` && !new URL(response.url()).searchParams.has("before"))
  await page.reload()
  const response = await first
  expect(response.ok()).toBe(true)
  const paged = await response.json() as { messages: unknown[]; nextBefore: string }
  expect(paged.messages).toHaveLength(40)
  expect(paged.nextBefore).toBeTruthy()
  await expect(page.getByTestId("composer")).toBeVisible()
  const old = page.waitForResponse((r) =>
    new URL(r.url()).pathname === `${route}/page` && new URL(r.url()).searchParams.get("before") === paged.nextBefore)
  // Cold history scrolls to the latest message. Scroll the actual Rune
  // canvas viewport back to the older-message affordance.
  await page.mouse.move(1100, 340)
  await page.mouse.wheel(0, -100_000)
  await page.getByTestId("chat-history-older").press("Enter")
  expect((await old).ok()).toBe(true)
  await expect(page.getByTestId("chat-history-older")).toBeEnabled()
  await expect(page.getByTestId("composer")).toBeVisible()
  expect(legacy).toEqual([])
})
