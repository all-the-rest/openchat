import { expect, test, type Locator, type Page } from "./native-fixture"
import {
  asSeparateClient,
  guardExternalRequests,
  login,
  serverRow,
} from "./helpers"

/**
 * The #71 tool-detail flows, split from `apps.spec.ts` for the file-length
 * budget. They run in their own serial block (the second test depends on the
 * first test's refresh/approval outcome) in a parallel worker file: neither
 * test adds/removes inventory rows or skills, so the pristine-inventory walk
 * in `apps.spec.ts` is unaffected by the concurrency.
 */
/** Native policy rows carry `data-testid="apps-tool"` instead of `data-tool-name`. */
function toolRow(fs: Locator, name: string): Locator {
  return fs.getByTestId("apps-tool").filter({ hasText: name })
}

/** Native permission selects are Kit comboboxes with labelled options. */
async function chooseMode(page: Page, row: Locator, label: string, option: string) {
  await row.getByRole("combobox", { name: label }).press("Enter")
  await page.getByRole("option", { name: option, exact: true }).press("Enter")
}

test.describe.serial("tool detail (#71)", () => {
  test("tool detail: inventory, toggle, refresh review and approval (#71)", async ({ page }) => {
    // Keep the expanded review and its controls in the canvas viewport:
    // Playwright cannot auto-scroll Rune through the DOM mirror.
    await page.setViewportSize({ width: 1280, height: 1600 })
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.38")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    const fs = serverRow(page, "Filesystem")
    const tool = (name: string) => toolRow(fs, name)
    await fs.getByRole("button", { name: "Tools for Filesystem" }).click()
    const panel = fs.getByTestId("apps-tools-panel")
    await expect(panel).toBeVisible()
    await expect(tool("read_file")).toContainText("Read a workspace file.")
    await expect(tool("read_file").getByText("read", { exact: true })).toBeVisible()
    await expect(tool("write_file")).toContainText("asks before acting")
    await expect(tool("stat_file")).toBeVisible()

    // Toggling follows the host answer, off and back on. `click` + polling
    // expect, not check/uncheck: the box only changes when the host answers.
    await tool("read_file").getByRole("checkbox", { name: "read_file Enabled" }).click()
    await expect(tool("read_file").getByRole("checkbox", { name: "read_file Disabled" })).not.toBeChecked()
    await tool("read_file").getByRole("checkbox", { name: "read_file Disabled" }).click()
    await expect(tool("read_file").getByRole("checkbox", { name: "read_file Enabled" })).toBeChecked()

    // The first fake refresh discovers list_directory, changes write_file
    // and drops stat_file; the review prompt groups all three.
    await panel.getByRole("button", { name: "Refresh tools" }).click()
    const review = panel.getByTestId("apps-tools-review")
    await expect(review).toBeVisible()
    await expect(review.getByText("Added", { exact: true })).toBeVisible()
    await expect(review.getByText("Changed", { exact: true })).toBeVisible()
    await expect(review.getByText("Removed", { exact: true })).toBeVisible()
    await expect(tool("list_directory")).toBeVisible()
    await expect(tool("stat_file")).toHaveCount(0)
    await expect(tool("write_file").getByTestId("apps-tool-pending")).toBeVisible()
    await expect(tool("write_file").getByRole("checkbox", { name: "write_file Disabled" })).toBeDisabled()

    // Approval clears the pending flags but does not enable anything.
    await review.getByRole("button", { name: "Approve all pending" }).click()
    await expect(panel.getByTestId("apps-tools-review")).toHaveCount(0)
    await expect(tool("write_file").getByRole("checkbox", { name: "write_file Disabled" })).not.toBeChecked()
    await tool("write_file").getByRole("checkbox", { name: "write_file Disabled" }).click()
    await expect(tool("write_file").getByRole("checkbox", { name: "write_file Enabled" })).toBeChecked()

    expect(external).toEqual([])
  })

  test("tool detail: ask permission, run a read tool, blocked write runs nothing (#71)", async ({ page }) => {
    const external = guardExternalRequests(page)
    // Runs after the test above in the serial block; from the pristine
    // fixture the same steps also hold (write_file starts enabled/ask).
    await asSeparateClient(page, "203.0.113.39")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    const fs = serverRow(page, "Filesystem")
    const tool = (name: string) => toolRow(fs, name)
    await fs.getByRole("button", { name: "Tools for Filesystem" }).press("Enter")
    await expect(fs.getByTestId("apps-tools-panel")).toBeVisible()

    // Permission change shows the exact resulting rule, both ways.
    await chooseMode(page, tool("read_file"), "Permission for read_file", "Ask first")
    await expect(tool("read_file").getByTestId("apps-tool-rule")).toContainText(
      "asks before acting",
    )
    await chooseMode(page, tool("read_file"), "Permission for read_file", "Allow")
    await expect(tool("read_file").getByTestId("apps-tool-rule")).toContainText(
      "Always allow: read_file on any resource",
    )

    // Running the allow-mode read tool renders the host's plain result.
    await tool("read_file").getByRole("button", { name: "Run read_file" }).press("Enter")
    await tool("read_file").getByRole("textbox", { name: "path" }).fill("src/a.ts")
    await tool("read_file")
      .getByTestId("apps-tool-run-form")
      .getByRole("button", { name: "Run read_file" })
      .press("Enter")
    await expect(tool("read_file").getByTestId("apps-tool-run-result")).toContainText("src/a.ts")

    // A blocked write tool is refused by the host policy: nothing runs.
    await chooseMode(page, tool("write_file"), "Permission for write_file", "Block")
    await expect(tool("write_file").getByTestId("apps-tool-rule")).toContainText("never runs")
    await tool("write_file").getByRole("button", { name: "Run write_file" }).press("Enter")
    await tool("write_file").getByRole("textbox", { name: "path" }).fill("notes.txt")
    await tool("write_file")
      .getByTestId("apps-tool-run-form")
      .getByRole("button", { name: "Run write_file" })
      .press("Enter")
    await expect(tool("write_file").getByTestId("apps-tool-run-error")).toContainText(
      "blocked by its permission",
    )
    await expect(tool("write_file").getByTestId("apps-tool-run-result")).toHaveCount(0)

    expect(external).toEqual([])
  })
})

test("google card with long account and scope fits a 390px viewport", async ({ page }) => {
  const external = guardExternalRequests(page)
  await asSeparateClient(page, "203.0.113.42")
  await page.setViewportSize({ width: 390, height: 844 })

  const account = "averyverylongunbrokenaccountname@averyverylongunbrokendomain.example"
  const scope = `https://www.googleapis.com/auth/${"s".repeat(72)}`
  await page.route("**/api/auth/google/status", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ state: "connected", account, scopes: [scope] }),
    }),
  )

  await page.goto("/")
  await login(page)
  await page.goto("/apps")

  const card = page.getByTestId("apps-google-card")
  await expect(card).toBeVisible()
  await expect(card).toContainText(account)
  await expect(card).toContainText(scope)
  await expect(card.getByTestId("apps-google-disconnect")).toBeVisible()

  const box = await card.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)

  expect(external).toEqual([])
})
