import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Browser-level coverage of `/apps` against the fake backend's one inventory:
 * `filesystem` connected, `github` needs_auth, `postgres` failed, `notes`
 * disabled, `linear` pending, plus the `review` (autoinvoke) and `release`
 * skills.
 *
 * The fake's inventory is process-wide and Playwright runs four workers, so the
 * tests that look at the *pristine* inventory run in `describe.serial`:
 * the read-only walk comes first, the mutating connect/disconnect second,
 * then the #70 add/test/remove setup flows, which clean up after themselves
 * and leave the inventory at its five seeded rows. Tests after the serial
 * block never change the host and stay parallel.
 *
 * Every test presents its own forwarded client address: the BFF throttles
 * connect/disconnect at 10 per address per minute, and without it the parallel
 * workers would share one loopback budget — the same isolation two separate
 * users get in production. The E2E BFF runs with `TRUST_PROXY=1` for this
 * reason only (see `e2e/code.spec.ts`).
 */
async function asSeparateClient(page: Page, address: string): Promise<void> {
  const headers = (route: { request(): { headers(): Record<string, string> } }) => ({
    ...route.request().headers(),
    "x-forwarded-for": address,
  })
  await page.route("**/api/apps", (route) => route.continue({ headers: headers(route) }))
  await page.route("**/api/apps/**", (route) => route.continue({ headers: headers(route) }))
}

/** One server row, identified by its display title. */
function serverRow(page: Page, title: string) {
  return page.locator('[data-testid="apps-server"]', { hasText: title })
}

function statusOf(page: Page, title: string) {
  return serverRow(page, title).getByTestId("apps-server-status")
}

test.describe.serial("the fake inventory and its actions", () => {
  test("the sidebar entry opens the surface with every server and the skills", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.31")

    await page.goto("/")
    await expect(page).toHaveURL(/\/login$/)
    await login(page)

    await page.getByTestId("nav-apps").click()
    await expect(page).toHaveURL(/\/apps$/)
    await expect(page.getByRole("heading", { level: 1, name: "Apps" })).toBeVisible()

    const servers = page.getByRole("region", { name: "Servers" })
    await expect(servers).toBeVisible()
    // The fixture's whole inventory, one row per status.
    await expect(servers.locator('[data-testid="apps-server"]')).toHaveCount(5)

    await expect(statusOf(page, "Filesystem")).toHaveText("Connected")
    await expect(statusOf(page, "GitHub")).toHaveText("Needs auth")
    await expect(statusOf(page, "Postgres")).toHaveText("Failed")
    await expect(statusOf(page, "Notes")).toHaveText("Disabled")
    await expect(statusOf(page, "Linear")).toHaveText("Pending")

    // The host's bounded error text is what a failed row shows.
    await expect(serverRow(page, "GitHub")).toContainText(
      "The OAuth token is missing or expired.",
    )
    await expect(serverRow(page, "Postgres")).toContainText("Connection refused after 3 attempts.")
    await expect(page.getByRole("button", { name: "Connect Postgres", exact: true })).toBeVisible()

    // `disabled` is host configuration: no lifecycle action, and the note
    // says so. The only button left is the #71 tools inventory toggle.
    const notes = serverRow(page, "Notes")
    await expect(notes.getByRole("button")).toHaveCount(1)
    await expect(notes.getByRole("button", { name: "Tools for Notes" })).toBeVisible()
    await expect(notes).toContainText("Disabled in the host configuration.")

    // Skills carry the Auto badge and nothing to connect.
    const skills = page.getByRole("region", { name: "Skills" })
    await expect(skills).toBeVisible()
    await expect(skills.getByTestId("apps-skill")).toHaveCount(2)
    await expect(skills.getByText("Review", { exact: true })).toBeVisible()
    await expect(skills.getByText("Release", { exact: true })).toBeVisible()
    await expect(skills.getByTestId("apps-skill-auto")).toHaveCount(1)
    await expect(skills.getByTestId("apps-skill-auto")).toHaveText("Auto")
    await expect(skills.getByRole("button")).toHaveCount(0)

    // The fake host lists tools, so the collapsed detail's toggle exists;
    // the region itself is absent until expanded.
    await expect(page.getByRole("region", { name: "Tools" })).toHaveCount(0)

    expect(external).toEqual([])
  })

  test("connect and disconnect follow the host's next read", async ({ page }) => {
    const external = guardExternalRequests(page)
    // Only this test mutates the shared inventory; it runs after the pristine
    // walk above and leaves `github` as `pending`, which no other test asserts.
    await asSeparateClient(page, "203.0.113.32")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    const github = serverRow(page, "GitHub")
    await expect(github.getByTestId("apps-server-status")).toHaveText("Needs auth")
    await expect(github).toContainText("The OAuth token is missing or expired.")
    const connect = github.getByRole("button", { name: "Connect GitHub", exact: true })
    await expect(connect).toBeVisible()

    await connect.click()
    // The row shows the host's answer, not an optimistic client guess.
    await expect(github.getByTestId("apps-server-status")).toHaveText("Connected")
    await expect(github.getByRole("button", { name: "Disconnect GitHub", exact: true })).toBeVisible()
    await expect(page.getByTestId("apps-notice")).toHaveText("GitHub connected.")
    await expect(page.getByRole("alert")).toHaveCount(0)

    await github.getByRole("button", { name: "Disconnect GitHub", exact: true }).click()
    await expect(github.getByTestId("apps-server-status")).toHaveText("Pending")
    await expect(page.getByTestId("apps-notice")).toHaveText("GitHub disconnected.")
    // A disconnect never removes the row or the other servers.
    await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(5)

    expect(external).toEqual([])
  })

  test("add a server, preview its tools, test to connected, then remove it", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.35")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    await page.getByRole("button", { name: "Add server" }).click()
    const dialog = page.getByRole("dialog", { name: "Add MCP server" })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel("Name").fill("e2e-docs")
    await dialog.getByLabel("Endpoint URL").fill("https://example.test/mcp")
    await dialog.getByLabel("Authentication").selectOption("bearer")
    await dialog.getByLabel("Token or header value").fill("e2e-secret-token")
    await dialog.getByTestId("apps-add-ack").check()
    await dialog.getByTestId("apps-add-submit").click()

    // The discovered tool is previewed read-only; the secret is gone already.
    await expect(dialog.getByTestId("apps-add-tool")).toContainText("ping")
    await expect(page.locator("body")).not.toContainText("e2e-secret-token")

    await dialog.getByTestId("apps-add-test").click()
    await expect(dialog.getByTestId("apps-add-test-ready")).toContainText(
      "The server answered. It is now connected.",
    )
    await dialog.getByTestId("apps-add-done").click()
    await expect(dialog).toBeHidden()

    // The row shows the host's connected status, not an optimistic guess.
    await expect(statusOf(page, "e2e-docs")).toHaveText("Connected")
    await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(6)

    // Removal is confirmation-gated and returns the inventory to five rows.
    await serverRow(page, "e2e-docs").getByRole("button", { name: "Remove e2e-docs" }).click()
    const confirm = page.getByRole("alertdialog")
    await expect(confirm).toBeVisible()
    await expect(serverRow(page, "e2e-docs")).toBeVisible()
    await confirm.getByTestId("apps-remove-confirm").click()
    await expect(serverRow(page, "e2e-docs")).toHaveCount(0)
    await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(5)
    await expect(page.getByTestId("apps-notice")).toHaveText("e2e-docs removed.")

    expect(external).toEqual([])
  })

  test("a failed test keeps the added row with only the fixed wording", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.36")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    await page.getByRole("button", { name: "Add server" }).click()
    const dialog = page.getByRole("dialog", { name: "Add MCP server" })
    await dialog.getByLabel("Name").fill("e2e-broken")
    // The fake probe fails deterministically for an `unreachable` hostname.
    await dialog.getByLabel("Endpoint URL").fill("https://unreachable.test/mcp")
    await dialog.getByTestId("apps-add-ack").check()
    await dialog.getByTestId("apps-add-submit").click()
    await expect(dialog.getByTestId("apps-add-tool")).toContainText("ping")

    await dialog.getByTestId("apps-add-test").click()
    await expect(dialog).toContainText("The test failed: the server is unavailable.")
    await dialog.getByTestId("apps-add-done").click()

    // The failed server stays in the list, disabled, with no upstream text.
    await expect(statusOf(page, "e2e-broken")).toHaveText("Disabled")
    await expect(page.locator("body")).not.toContainText("unreachable.test")

    await serverRow(page, "e2e-broken").getByRole("button", { name: "Remove e2e-broken" }).click()
    await page.getByTestId("apps-remove-confirm").click()
    await expect(serverRow(page, "e2e-broken")).toHaveCount(0)
    await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(5)

    expect(external).toEqual([])
  })

  test("tool detail: inventory, toggle, refresh review and approval (#71)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.38")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    const fs = serverRow(page, "Filesystem")
    const tool = (name: string) => fs.locator(`[data-tool-name="${name}"]`)
    await fs.getByRole("button", { name: "Tools for Filesystem" }).click()
    const panel = fs.getByTestId("apps-tools-panel")
    await expect(panel).toBeVisible()
    await expect(tool("read_file")).toContainText("Read a workspace file.")
    await expect(tool("read_file").getByText("read", { exact: true })).toBeVisible()
    await expect(tool("write_file")).toContainText("asks before acting")
    await expect(tool("stat_file")).toBeVisible()

    // Toggling follows the host answer, off and back on. `click` + polling
    // expect, not check/uncheck: the box only changes when the host answers.
    await tool("read_file").getByLabel("read_file Enabled").click()
    await expect(tool("read_file").getByLabel("read_file Disabled")).not.toBeChecked()
    await tool("read_file").getByLabel("read_file Disabled").click()
    await expect(tool("read_file").getByLabel("read_file Enabled")).toBeChecked()

    // The first fake refresh discovers list_directory, changes write_file
    // and drops stat_file; the review prompt groups all three.
    await panel.getByRole("button", { name: "Refresh tools" }).click()
    const review = panel.getByTestId("apps-tools-review")
    await expect(review).toBeVisible()
    await expect(review.getByText("Added", { exact: true })).toBeVisible()
    await expect(review.getByText("Changed", { exact: true })).toBeVisible()
    await expect(review.getByText("Removed", { exact: true })).toBeVisible()
    await expect(tool("list_directory")).toBeVisible()
    await expect(fs.locator('[data-tool-name="stat_file"]')).toHaveCount(0)
    await expect(tool("write_file").getByTestId("apps-tool-pending")).toBeVisible()
    await expect(tool("write_file").getByLabel("write_file Disabled")).toBeDisabled()

    // Approval clears the pending flags but does not enable anything.
    await review.getByRole("button", { name: "Approve all pending" }).click()
    await expect(panel.getByTestId("apps-tools-review")).toHaveCount(0)
    await expect(tool("write_file").getByLabel("write_file Disabled")).not.toBeChecked()
    await tool("write_file").getByLabel("write_file Disabled").click()
    await expect(tool("write_file").getByLabel("write_file Enabled")).toBeChecked()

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
    const tool = (name: string) => fs.locator(`[data-tool-name="${name}"]`)
    await fs.getByRole("button", { name: "Tools for Filesystem" }).click()
    await expect(fs.getByTestId("apps-tools-panel")).toBeVisible()

    // Permission change shows the exact resulting rule, both ways.
    await tool("read_file").getByLabel("Permission for read_file").selectOption("ask")
    await expect(tool("read_file").getByTestId("apps-tool-rule")).toContainText(
      "asks before acting",
    )
    await tool("read_file").getByLabel("Permission for read_file").selectOption("allow")
    await expect(tool("read_file").getByTestId("apps-tool-rule")).toContainText(
      "runs without asking",
    )

    // Running the allow-mode read tool renders the host's plain result.
    await tool("read_file").getByRole("button", { name: "Run read_file" }).click()
    await tool("read_file").getByLabel(/path/).fill("src/a.ts")
    await tool("read_file")
      .getByTestId("apps-tool-run-form")
      .getByRole("button", { name: "Run read_file" })
      .click()
    await expect(tool("read_file").getByTestId("apps-tool-run-result")).toContainText("src/a.ts")

    // A blocked write tool is refused by the host policy: nothing runs.
    await tool("write_file").getByLabel("Permission for write_file").selectOption("block")
    await expect(tool("write_file").getByTestId("apps-tool-rule")).toContainText("never runs")
    await tool("write_file").getByRole("button", { name: "Run write_file" }).click()
    await tool("write_file").getByLabel(/path/).fill("notes.txt")
    await tool("write_file")
      .getByTestId("apps-tool-run-form")
      .getByRole("button", { name: "Run write_file" })
      .click()
    await expect(tool("write_file").getByTestId("apps-tool-run-error")).toContainText(
      "blocked by its permission",
    )
    await expect(tool("write_file").getByTestId("apps-tool-run-result")).toHaveCount(0)

    expect(external).toEqual([])
  })
})

test("the add dialog fits a 390px viewport", async ({ page }) => {
  const external = guardExternalRequests(page)
  await asSeparateClient(page, "203.0.113.37")
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto("/")
  await login(page)
  await page.goto("/apps")

  await page.getByRole("button", { name: "Add server" }).click()
  const panel = page.getByTestId("apps-add-dialog").locator("div").first()
  const box = await panel.boundingBox()
  expect(box).not.toBeNull()
  expect(box?.x).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)

  await page.keyboard.press("Escape")
  await expect(page.getByTestId("apps-add-dialog")).toHaveCount(0)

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
  await postgres.getByRole("button", { name: "Connect Postgres", exact: true }).click()

  // The banner is the localised "host did not answer", keyed by the 502 code.
  const banner = page.getByRole("alert")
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
  await expect(page.getByRole("heading", { level: 1, name: "Apps" })).toBeVisible()
  await expect(page.getByRole("region", { name: "Servers" })).toBeVisible()

  // It renders inside the shell: sidebar, app bar, and the entry marked current.
  await expect(page.getByRole("complementary")).toBeVisible()
  await expect(page.getByTestId("app-bar")).toBeVisible()
  await expect(page.getByTestId("nav-apps")).toHaveAttribute("aria-current", "page")

  expect(external).toEqual([])
})
