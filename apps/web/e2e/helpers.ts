import { expect, type Page } from "@playwright/test"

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

/**
 * Creates a chat and waits for it to become the active route. The shared fake
 * backend already holds chats from parallel tests. Use the actual create
 * response to identify the new chat, even if the previous route is also a chat.
 * On phones the closed drawer is unmounted; create through the visible app bar.
 */
export async function startChat(page: Page): Promise<string> {
  const wide = await page.evaluate(() => window.matchMedia("(min-width: 1024px)").matches)
  const created = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/sessions",
  ).then(async (response) => {
    expect(response.ok()).toBe(true)
    const { id } = (await response.json()) as { id: string }
    expect(id).toBeTruthy()
    return id
  })
  // Arm both waiters before clicking. Only the new chat's initial transcript
  // may satisfy readiness, never an old chat's background page refresh.
  const transcript = page.waitForResponse(async (response) => {
    const path = new URL(response.url()).pathname
    if (response.request().method() !== "GET" || !/\/api\/sessions\/[^/]+\/messages\/page$/.test(path)) return false
    return path === `/api/sessions/${encodeURIComponent(await created)}/messages/page`
  })
  if (wide) {
    await page.getByTestId("new-chat").click()
  } else {
    await page.getByTestId("app-bar-menu").click()
    await page.getByTestId("app-bar-menu-panel").getByRole("menuitem", { name: "New chat" }).click()
  }
  const sessionID = await created
  await expect(page).toHaveURL(new URL(`/c/${encodeURIComponent(sessionID)}`, page.url()).href)

  // The narrow drawer closes on navigation; opening it would hide the composer.
  if (wide) {
    await expect(
      page.locator('a[data-testid="session-item"][aria-current="page"]'),
    ).toHaveAttribute("href", `/c/${sessionID}`)
  }
  expect((await transcript).ok()).toBe(true)
  return sessionID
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
