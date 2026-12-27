import { expect, type Locator, type Page } from "@playwright/test"

/** Hosts the app itself uses in the E2E run (BFF on 8787, Vite on 5173). */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

/**
 * Records every HTTP(S) request to a non-local host. The caller asserts the
 * returned array is empty at the end of its test.
 */
export function guardExternalRequests(page: Page): string[] {
  const external: string[] = []
  page.on("request", (request) => {
    const raw = request.url()
    if (!/^https?:/i.test(raw)) return
    const host = new URL(raw).hostname
    if (!LOCAL_HOSTS.has(host)) external.push(raw)
  })
  return external
}

/** The fixed fake-backend login the e2e harness seeds. */
export const E2E_EMAIL = "owner@localhost"

/**
 * The account-scoped `localStorage` key the web app writes once signed in
 * (#94): `openchat.user:<email>:<key>`. Specs that inspect storage directly
 * must use it, never the bare key.
 */
export function storedKey(key: string, email: string = E2E_EMAIL): string {
  return `openchat.user:${email}:${key}`
}

/**
 * Fills and submits the login form until the server accepts it. The login
 * concurrency gate answers 429 while two bcrypt checks are in flight, which
 * four parallel workers routinely hit - only a 429 is retried.
 */
export async function submitLogin(
  page: Page,
  credentials: { email: string; password: string } = {
    email: "owner@localhost",
    password: "test-password",
  },
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    await page.getByTestId("login-email").fill(credentials.email)
    await page.getByTestId("login-password").fill(credentials.password)
    const response = page.waitForResponse(
      (candidate) =>
        candidate.url().endsWith("/api/auth/login") &&
        candidate.request().method() === "POST",
    )
    await page.getByTestId("login-submit").click()
    const status = (await response).status()
    if (status === 200) return
    if (status !== 429 || attempt >= 10) {
      throw new Error(`login failed with HTTP ${status}`)
    }
    await page.waitForTimeout(250 * attempt)
  }
}

/** Signs in with the fixed fake-backend credentials and waits for the landing page. */
export async function login(page: Page): Promise<void> {
  await submitLogin(page)
  await expect(page).toHaveURL(/\/$/)
}

/** Checks the accessible setup fallback and its hidden Rune overlay at wide and sidebar widths. */
export async function expectGoogleSetupGuide(page: Page, card: Locator): Promise<void> {
  const guide = card.getByTestId("apps-google-setup-copy")
  await expect(guide.getByRole("listitem")).toHaveCount(4)
  await expect(
    guide.getByText(`${new URL(page.url()).origin}/api/auth/google/callback`),
  ).toBeVisible()
  const island = card.locator(
    '[data-testid="rune-surface"][data-rune-island="openchat-google-setup-guide"]',
  )
  await expect(island).toHaveCount(1)
  await expect(island.locator("xpath=..")).toHaveAttribute("aria-hidden", "true")
  const expectFits = async () => {
    await expect(island).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
    await expect.poll(() =>
      guide.evaluate((element) => {
        const bounds = element.getBoundingClientRect()
        const content = element.querySelectorAll("p, h3, ol, li")
        return (
          content.length === 7 &&
          [...content].every((child) => {
            const rect = child.getBoundingClientRect()
            return (
              rect.top >= bounds.top + 7 &&
              rect.right <= bounds.right - 7 &&
              rect.bottom <= bounds.bottom + 1
            )
          })
        )
      }),
    ).toBe(true)
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await expectFits()
  const wideWidth = await guide.evaluate((element) => element.clientWidth)
  await page.setViewportSize({ width: 1024, height: 900 })
  await expect(page.locator("#app-sidebar")).toBeVisible()
  await expect.poll(() => guide.evaluate((element) => element.clientWidth)).toBeLessThan(wideWidth)
  await expectFits()
}

/**
 * Creates a chat and waits for it to become the active route. The shared fake
 * backend already holds chats from parallel tests, so the active sidebar entry
 * (`aria-current="page"`) identifies the one this test just created.
 */
export async function startChat(page: Page): Promise<string> {
  // The initial transcript load replaces the message list when it resolves
  // (useChatSession). A message sent before that would vanish from the store,
  // so wait for the response before the test types.
  const transcript = page.waitForResponse((response) =>
    /\/api\/sessions\/[^/]+\/messages$/.test(new URL(response.url()).pathname),
  )
  await page.getByTestId("new-chat").click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)

  const sessionID = new URL(page.url()).pathname.split("/").pop() ?? ""
  await expect(
    page.locator('[data-testid="session-item"][aria-current="page"]'),
  ).toHaveAttribute("href", `/c/${sessionID}`)
  await transcript
  return sessionID
}

/**
 * Prepares the Rune runtime before the page mounts. The composer's attachment
 * strip is a Rune island (#165) and headless CI has no usable GPU, so ask for
 * the CPU rasterizer; `automation` additionally lets Playwright press mirrored
 * controls like normal DOM elements.
 */
export async function runeInit(
  page: Page,
  options: { automation?: boolean } = {},
): Promise<void> {
  await page.addInitScript((automation: boolean) => {
    const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
    host.RUNE_CPU_FIRST = "only"
    if (automation) host.RUNE_AUTOMATION = true
  }, options.automation ?? false)
}

/** The composer attachment strip's island host. */
export function attachmentChips(page: Page): Locator {
  return page.locator(
    '[data-testid="rune-surface"][data-rune-island="openchat-attachment-chips"]',
  )
}

/**
 * Waits for the strip island to render the chip for `name` and for its upload
 * to settle (uploading is `aria-busy`, rejected is `aria-invalid`). The island
 * replaces the old React chip DOM, so role, name and text are the contract now.
 */
export async function readyAttachmentChip(page: Page, name: string): Promise<Locator> {
  const host = attachmentChips(page)
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  const chip = host.getByRole("listitem").filter({ hasText: name })
  await expect(chip).toBeVisible()
  // Ready is neither busy (uploading) nor invalid (rejected): without both
  // checks an error chip would satisfy a readiness wait.
  await expect(chip).not.toHaveAttribute("aria-busy", "true")
  await expect(chip).not.toHaveAttribute("aria-invalid", "true")
  return chip
}

export async function asSeparateClient(page: Page, address: string): Promise<void> {
  const headers = (route: { request(): { headers(): Record<string, string> } }) => ({
    ...route.request().headers(),
    "x-forwarded-for": address,
  })
  await page.route("**/api/apps", (route) => route.continue({ headers: headers(route) }))
  await page.route("**/api/apps/**", (route) => route.continue({ headers: headers(route) }))
  // Google routes throttle per address too (login-url/disconnect/callback):
  // without a per-client header, parallel workers would share one budget.
  await page.route("**/api/auth/google/**", (route) =>
    route.continue({ headers: headers(route) }),
  )
}

/** One server row, identified by its display title. */
export function serverRow(page: Page, title: string) {
  return page.locator('[data-testid="apps-server"]', { hasText: title })
}

export function statusOf(page: Page, title: string) {
  return serverRow(page, title).getByTestId("apps-server-status")
}

/**
 * Mints a fake Google pair + binding cookie through the real BFF (the
 * browser jar keeps `oc_google_state`), then expires only the session
 * cookie — the mid-flow expiry the callback bounce exists for. Returns
 * the callback path and the issued pair (counter values vary per run).
 */
export async function issueExpiredSessionGoogleCallback(page: Page): Promise<{
  callbackUrl: string
  code: string
  state: string
}> {
  const issued = await page.request.post("/api/auth/google/login-url", { data: {} })
  expect(issued.ok()).toBe(true)
  const { url: callbackUrl } = (await issued.json()) as { url: string }
  const pair = new URL(callbackUrl, "http://localhost").searchParams
  const code = pair.get("code") ?? ""
  const state = pair.get("state") ?? ""
  expect(code).toBeTruthy()
  expect(state).toBeTruthy()
  const cookies = await page.context().cookies()
  expect(cookies.some((cookie) => cookie.name === "oc_google_state")).toBe(true)
  await page.context().clearCookies({ name: "oc_session" })
  const afterClear = await page.context().cookies()
  expect(afterClear.some((cookie) => cookie.name === "oc_session")).toBe(false)
  expect(afterClear.some((cookie) => cookie.name === "oc_google_state")).toBe(true)
  return { callbackUrl, code, state }
}

/** Restores the shared fake Google status to disconnected (best effort). */
export async function resetFakeGoogle(page: Page): Promise<void> {
  await page.request
    .post("/api/__fake/google", { data: { state: "disconnected", sidecars: false } })
    .catch(() => undefined)
}

/** Seeds the shared fake's Google state/sidecars through its control route. */
export async function seedFakeGoogle(
  page: Page,
  body: Record<string, unknown>,
): Promise<void> {
  const response = await page.request.post("/api/__fake/google", { data: body })
  expect(response.ok()).toBe(true)
}

/**
 * The seeded Google sidecars against a not-signed-in Google state (#288):
 * the host transport reads `connected`, but the rows must read Needs auth
 * with the given note and offer neither tools nor Remove.
 */
export async function expectUnsignedGoogleSidecars(
  page: Page,
  note: string,
): Promise<void> {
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
    await expect(row.getByTestId("apps-server-google-note")).toContainText(note)
    await expect(row.getByTestId("apps-tools-toggle")).toHaveCount(0)
    await expect(row.getByRole("button", { name: /Remove/ })).toHaveCount(0)
  }
}
