import { expect, test } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"

test("groups a subagent under its parent and opens the child chat", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)

  // The fake backend seeds one deterministic parent/child pair. Native
  // history keys children by `session-children-<parent>` and renders the
  // child as a real `session-item` anchor (href contract).
  const toggle = page.getByTestId("session-children-ses_subagent_parent")
  const child = page.locator('a[data-testid="session-item"][href="/c/ses_subagent_child"]')

  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(toggle).toHaveAttribute("aria-label", /Subagent chats \(1\)/)
  await expect(child).toBeHidden()

  await toggle.press("Enter")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(child).toBeVisible()

  await child.press("Enter")
  await expect(page).toHaveURL(/\/c\/ses_subagent_child$/)
  await expect(
    page.locator("h1", { hasText: "Agent: check the figures" }),
  ).toBeVisible()

  // Residual: native chat_screen/view.rs has no `parent-link` breadcrumb yet.

  expect(external).toEqual([])
})
