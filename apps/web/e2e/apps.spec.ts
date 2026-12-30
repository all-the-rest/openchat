import { expect, test, type Locator } from "./native-fixture"
import {
  asSeparateClient,
  guardExternalRequests,
  issueExpiredSessionGoogleCallback,
  login,
  resetFakeGoogle,
  submitLogin,
  serverRow,
  statusOf,
  expectUnsignedGoogleSidecars,
  expectGoogleSetupGuide,
  seedFakeGoogle,
} from "./helpers"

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
 * and leave the inventory at its five seeded rows; the #87 Google tests run
 * last and restore the disconnected status. The #71 tool-detail tests live
 * in `apps-tools.spec.ts` (file-length budget): they never change the row
 * inventory or skills, so their parallel file cannot disturb the pristine
 * walk here. The non-mutating checks after the serial block live in
 * `apps-readonly.spec.ts` (file-length budget) and stay parallel.
 *
 * Every test presents its own forwarded client address: the BFF throttles
 * connect/disconnect at 10 per address per minute, and without it the parallel
 * workers would share one loopback budget — the same isolation two separate
 * users get in production. The E2E BFF runs with `TRUST_PROXY=1` for this
 * reason only.
 */

/** Native single-selects are Kit comboboxes, not HTML `<select>` elements. */
async function chooseOption(scope: Locator, name: string, option: string) {
  await scope.getByRole("combobox", { name }).click()
  await scope.getByRole("option", { name: option, exact: true }).click()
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
    await expect(page.locator("h1", { hasText: "Apps" })).toBeVisible()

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
    // Contain, not exact: when WebGPU is unavailable the RuneSurface glue
    // writes its adapter-error text into the aria-hidden overlay inside the
    // badge host, so the host's exact textContent is longer than "Auto".
    await expect(skills.getByTestId("apps-skill-auto")).toContainText("Auto")
    await expect(skills.getByRole("button")).toHaveCount(0)

    // The fake host lists tools, so the collapsed detail's toggle exists;
    // the native tool panel is absent until expanded.
    await expect(page.getByTestId("apps-tools-panel")).toHaveCount(0)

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
    await expect(page.getByTestId("apps-announcer")).toHaveText("GitHub connected.")
    // Rune keeps an empty assertive live region mounted even on success.
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0)

    await github.getByRole("button", { name: "Disconnect GitHub", exact: true }).click()
    await expect(github.getByTestId("apps-server-status")).toHaveText("Pending")
    await expect(page.getByTestId("apps-announcer")).toHaveText("GitHub disconnected.")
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
    await dialog.getByTestId("apps-add-name").getByLabel("Name (required)").fill("e2e-docs")
    const url = dialog.getByTestId("apps-add-url")
    await url.getByLabel("Endpoint URL (required)").fill("https://example.test/mcp")
    await chooseOption(dialog, "Authentication", "Bearer token")
    const token = dialog.getByTestId("apps-add-authValue")
    await token.getByLabel("Token or header value (required)").fill("e2e-secret-token")
    await dialog.getByTestId("apps-add-ack").click()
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
    await serverRow(page, "e2e-docs").getByRole("button", { name: "Remove e2e-docs" }).press("Enter")
    const confirm = page.getByRole("alertdialog")
    await expect(confirm).toBeVisible()
    await expect(serverRow(page, "e2e-docs")).toBeVisible()
    await confirm.getByTestId("apps-remove-confirm").click()
    await expect(serverRow(page, "e2e-docs")).toHaveCount(0)
    await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(5)
    await expect(page.getByTestId("apps-announcer")).toHaveText("e2e-docs removed.")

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
    await dialog.getByTestId("apps-add-name").getByLabel("Name (required)").fill("e2e-broken")
    // The fake probe fails deterministically for an `unreachable` hostname.
    const url = dialog.getByTestId("apps-add-url")
    await url.getByLabel("Endpoint URL (required)").fill("https://unreachable.test/mcp")
    await dialog.getByTestId("apps-add-ack").click()
    await dialog.getByTestId("apps-add-submit").click()
    await expect(dialog.getByTestId("apps-add-tool")).toContainText("ping")

    await dialog.getByTestId("apps-add-test").click()
    await expect(dialog).toContainText("The test failed: the server is unavailable.")
    await dialog.getByTestId("apps-add-done").click()

    // The failed server stays in the list, disabled, with no upstream text.
    await expect(statusOf(page, "e2e-broken")).toHaveText("Disabled")
    await expect(page.locator("body")).not.toContainText("unreachable.test")

    const broken = serverRow(page, "e2e-broken")
    await broken.getByRole("button", { name: "Remove e2e-broken" }).press("Enter")
    await page.getByTestId("apps-remove-confirm").click()
    await expect(broken).toHaveCount(0)
    await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(5)

    expect(external).toEqual([])
  })

  // Runs last in the serial block: it drives the fake Google state machine
  // through the real BFF callback round trip (state-cookie binding included)
  // and leaves the status disconnected again for every later reader.
  test("google card walks connect → connected → disconnect → disconnected (#87)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.40")

    await page.goto("/")
    await login(page)
    await page.goto("/apps")

    const card = page.getByTestId("apps-google-card")
    await expect(card).toBeVisible()
    await expect(card).toContainText("Not connected.")

    // The fake login URL points back at the BFF callback, so the whole loop
    // (login-url → state cookie → callback → redirect) runs in-browser.
    await card.getByTestId("apps-google-connect").click()
    await expect(page.getByTestId("apps-announcer")).toHaveText("Google connected.")
    await expect(card.getByTestId("apps-google-disconnect")).toBeVisible()
    await expect(card).toContainText("Account: owner@example.com")
    await expect(card).toContainText("Gmail: read and modify mail")
    await expect(card).toContainText("Calendar: read and write events")
    // Neither the one-time pair nor any token-shaped material survives in
    // the settled page or its URL.
    await expect(page.locator("body")).not.toContainText("fake-state")
    await expect(page.locator("body")).not.toContainText("fake-code")
    expect(page.url()).not.toContain("fake-state")

    await card.getByTestId("apps-google-disconnect").click()
    const dialog = page.getByRole("alertdialog")
    await expect(dialog).toBeVisible()
    await dialog.getByTestId("apps-google-disconnect-confirm").click()

    await expect(card.getByTestId("apps-google-connect")).toBeVisible()
    await expect(card).toContainText("Google disconnected.")
    await expect(card).toContainText("Not connected.")

    expect(external).toEqual([])
  })

  test("google needs_auth offers reconnect and sidecar rows are host-owned (#87)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.41")

    await page.goto("/")
    await login(page)

    try {
      await seedFakeGoogle(page, { state: "needs_auth", sidecars: true })
      await page.goto("/apps")

      const card = page.getByTestId("apps-google-card")
      await expect(card.getByTestId("apps-google-reconnect")).toBeVisible()
      await expect(card).toContainText("Reconnect needed.")
      await expect(card).toContainText("Account: owner@example.com")

      // Operator-preconfigured rows: owner note shown, never a Remove.
      for (const title of ["Gmail (Google)", "Calendar (Google)"]) {
        const row = serverRow(page, title)
        await expect(row).toBeVisible()
        await expect(row).toContainText("Configured by the host operator.")
        await expect(row.getByRole("button", { name: /Remove/ })).toHaveCount(0)
      }
    } finally {
      // Leave the shared fake pristine for the parallel tests after us.
      await seedFakeGoogle(page, { state: "disconnected", sidecars: false })
    }

    expect(external).toEqual([])
  })

  // #288: no Google OAuth client on the instance shows the admin setup guide
  // instead of a dead Connect button, and the sidecar rows stay marked even
  // though the host reports their MCP transport as connected.
  test("google not_configured shows the setup guide and marks sidecar rows (#288)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.45")

    await page.goto("/")
    await login(page)

    try {
      await seedFakeGoogle(page, { state: "not_configured", sidecars: true })
      await page.goto("/apps")

      const card = page.getByTestId("apps-google-card")
      await expect(card).toBeVisible()
      await expect(
        card.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: "Set up Google (admin, on the host)" }),
      ).toBeVisible()
      await expect(card).toContainText("Gmail and Calendar belong to this instance")
      await expectGoogleSetupGuide(page, card)

      const recheck = card.getByTestId("apps-google-recheck")
      await expect(recheck).toHaveText("Check again")
      await expect(card.getByTestId("apps-google-connect")).toHaveCount(0)
      await expect(card.getByTestId("apps-google-reconnect")).toHaveCount(0)
      await expect(card.getByTestId("apps-google-disconnect")).toHaveCount(0)

      // Check again re-reads the status without offering a connect action.
      const status = page.waitForResponse((response) =>
        response.url().endsWith("/api/auth/google/status") &&
        response.request().method() === "GET",
      )
      await recheck.press("Enter")
      expect((await status).ok()).toBe(true)
      await expect(
        card.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: "Set up Google (admin, on the host)" }),
      ).toBeVisible()
      await expect(recheck).toBeEnabled()
      await expect(recheck).toBeFocused()

      await expectUnsignedGoogleSidecars(page, "Google is not set up on this instance yet")
    } finally {
      // Leave the shared fake pristine for the parallel tests after us.
      await seedFakeGoogle(page, { state: "disconnected", sidecars: false })
    }

    expect(external).toEqual([])
  })

  // #288: an unsigned-in Google state is not a transport state — with the
  // sidecars seeded on a `disconnected` Google status, their rows read
  // Needs auth even though the host's MCP handshake is connected.
  test("google disconnected sidecars read Needs auth despite connected transport (#288)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.46")

    await page.goto("/")
    await login(page)

    try {
      await seedFakeGoogle(page, { state: "disconnected", sidecars: true })
      await page.goto("/apps")

      const card = page.getByTestId("apps-google-card")
      await expect(card.getByTestId("apps-google-connect")).toBeVisible()
      await expect(card).toContainText("Not connected.")

      await expectUnsignedGoogleSidecars(page, "No Google sign-in yet")
    } finally {
      await seedFakeGoogle(page, { state: "disconnected", sidecars: false })
    }

    expect(external).toEqual([])
  })

  // F1 re-review: expired-session bounce → sign-in full-navigates to the
  // callback (no SPA route exists for it) → exchange → connected, pair
  // scrubbed from the final URL. Serial block only (one fake pending
  // pair); restores disconnected for later readers.
  test("google callback bounce re-hits through the full-navigation return (F1)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await asSeparateClient(page, "203.0.113.43")
    try {
      await page.goto("/")
      await login(page)
      const { callbackUrl, code, state } = await issueExpiredSessionGoogleCallback(page)
      await page.goto(callbackUrl)
      await expect(page).toHaveURL(/\/login\?from=/)
      expect(new URL(page.url()).searchParams.get("from")).toBe(callbackUrl)
      await expect(page.getByTestId("login-email")).toBeVisible()
      await submitLogin(page)
      // Native scrubs the `google`/`code` query params after parsing the outcome.
      await expect(page).toHaveURL(/\/apps$/)
      await expect(page.getByTestId("apps-announcer")).toHaveText("Google connected.")
      const card = page.getByTestId("apps-google-card")
      await expect(card.getByTestId("apps-google-disconnect")).toBeVisible()
      await expect(card).toContainText("Account: owner@example.com")
      const status = await page.request.get("/api/auth/google/status")
      expect(await status.json()).toMatchObject({ state: "connected", account: "owner@example.com" })
      expect(page.url()).not.toContain(code)
      expect(page.url()).not.toContain(state)
    } finally {
      await resetFakeGoogle(page)
    }
    expect(external).toEqual([])
  })
})
