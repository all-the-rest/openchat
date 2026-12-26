import { expect, test } from "@playwright/test"
import {
  asSeparateClient,
  guardExternalRequests,
  issueExpiredSessionGoogleCallback,
  login,
  resetFakeGoogle,
  submitLogin,
  serverRow,
  statusOf,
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
 * walk here. Tests after the serial block never change the host and stay
 * parallel.
 *
 * Every test presents its own forwarded client address: the BFF throttles
 * connect/disconnect at 10 per address per minute, and without it the parallel
 * workers would share one loopback budget — the same isolation two separate
 * users get in production. The E2E BFF runs with `TRUST_PROXY=1` for this
 * reason only.
 */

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
    await expect(page.getByTestId("apps-notice")).toHaveText("Google connected.")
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

    const seed = async (body: Record<string, unknown>) => {
      const response = await page.request.post("/api/__fake/google", { data: body })
      expect(response.ok()).toBe(true)
    }
    try {
      await seed({ state: "needs_auth", sidecars: true })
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
      await seed({ state: "disconnected", sidecars: false })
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

    const seed = async (body: Record<string, unknown>) => {
      const response = await page.request.post("/api/__fake/google", { data: body })
      expect(response.ok()).toBe(true)
    }
    try {
      await seed({ state: "not_configured", sidecars: true })
      await page.goto("/apps")

      const card = page.getByTestId("apps-google-card")
      await expect(card).toBeVisible()
      await expect(
        card.getByRole("heading", { name: "Set up Google (admin, on the host)" }),
      ).toBeVisible()
      await expect(card).toContainText("Gmail and Calendar belong to this instance")
      await expect(card.getByTestId("apps-google-recheck")).toHaveText("Check again")
      await expect(card.getByTestId("apps-google-connect")).toHaveCount(0)
      await expect(card.getByTestId("apps-google-reconnect")).toHaveCount(0)
      await expect(card.getByTestId("apps-google-disconnect")).toHaveCount(0)

      // Check again re-reads the status without offering a connect action.
      const status = page.waitForResponse((response) =>
        response.url().endsWith("/api/auth/google/status") &&
        response.request().method() === "GET",
      )
      await card.getByTestId("apps-google-recheck").click()
      expect((await status).ok()).toBe(true)
      await expect(
        card.getByRole("heading", { name: "Set up Google (admin, on the host)" }),
      ).toBeVisible()

      // The host's sidecar transport reads `connected`; the UI must not treat
      // that as a Google setup or sign-in.
      const apps = (await (await page.request.get("/api/apps")).json()) as {
        servers: Array<{ name: string; status: string }>
      }
      for (const name of ["gmail-mcp", "calendar-mcp"]) {
        expect(apps.servers.find((server) => server.name === name)?.status).toBe("connected")
      }
      for (const title of ["Gmail (Google)", "Calendar (Google)"]) {
        const row = serverRow(page, title)
        await expect(row).toBeVisible()
        await expect(row.getByTestId("apps-server-status")).toHaveText("Needs auth")
        await expect(row.getByTestId("apps-server-google-note")).toContainText(
          "Google is not set up on this instance yet",
        )
        await expect(row.getByTestId("apps-tools-toggle")).toHaveCount(0)
        await expect(row.getByRole("button", { name: /Remove/ })).toHaveCount(0)
      }
    } finally {
      // Leave the shared fake pristine for the parallel tests after us.
      await seed({ state: "disconnected", sidecars: false })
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

    const seed = async (body: Record<string, unknown>) => {
      const response = await page.request.post("/api/__fake/google", { data: body })
      expect(response.ok()).toBe(true)
    }
    try {
      await seed({ state: "disconnected", sidecars: true })
      await page.goto("/apps")

      const card = page.getByTestId("apps-google-card")
      await expect(card.getByTestId("apps-google-connect")).toBeVisible()
      await expect(card).toContainText("Not connected.")

      const apps = (await (await page.request.get("/api/apps")).json()) as {
        servers: Array<{ name: string; status: string }>
      }
      for (const name of ["gmail-mcp", "calendar-mcp"]) {
        expect(apps.servers.find((server) => server.name === name)?.status).toBe("connected")
      }
      for (const title of ["Gmail (Google)", "Calendar (Google)"]) {
        const row = serverRow(page, title)
        await expect(row).toBeVisible()
        await expect(row.getByTestId("apps-server-status")).toHaveText("Needs auth")
        await expect(row.getByTestId("apps-server-google-note")).toContainText(
          "No Google sign-in yet",
        )
        await expect(row.getByTestId("apps-tools-toggle")).toHaveCount(0)
        await expect(row.getByRole("button", { name: /Remove/ })).toHaveCount(0)
      }
    } finally {
      await seed({ state: "disconnected", sidecars: false })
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
      await expect(page).toHaveURL(/\/apps\?google=connected$/)
      await expect(page.getByTestId("apps-notice")).toHaveText("Google connected.")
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
