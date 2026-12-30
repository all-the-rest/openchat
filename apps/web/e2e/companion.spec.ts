import { expect, test, type APIRequestContext, type Page } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Companion entry, profile, status helper line and first-run onboarding (#69)
 * against the fake backend. Companions are seeded through the real BFF and
 * matched by unique names because parallel workers share one backend. The
 * onboarding specs pin `GET /api/companions` empty until the setup dialog is
 * open, so the first-run card is deterministic on that shared backend; the
 * read after create reaches it normally.
 */
const BFF = "http://localhost:8787"

interface SeededCompanion {
  id: string
  sessionID: string
}

function uniqueCompanionName(prefix: string): string {
  return `${prefix} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

async function seedCompanion(request: APIRequestContext, name: string): Promise<SeededCompanion> {
  const response = await request.post(`${BFF}/api/companions`, {
    data: { displayName: name },
  })
  expect(response.ok()).toBe(true)
  return (await response.json()) as SeededCompanion
}

async function openApp(page: Page): Promise<void> {
  await page.goto("/")
  await login(page)
}

function companionRow(page: Page, name: string) {
  return page.getByTestId("companion-row").and(page.getByRole("link", { name, exact: true }))
}

/**
 * Answers the Companion list read with an empty inventory until the returned
 * release runs, so the first-run onboarding card is deterministic on the shared
 * backend. Release before the create request: its follow-up read must be real.
 */
async function pinCompanionListEmpty(page: Page): Promise<() => void> {
  let pinned = true
  await page.route(
    (url) => url.pathname === "/api/companions",
    async (route) => {
      if (pinned && route.request().method() === "GET") {
        await route.fulfill({ json: { companions: [] } })
        return
      }
      await route.fallback()
    },
  )
  return () => {
    pinned = false
  }
}

test("the helper line reports active, paused and waiting from the backend", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const activeName = uniqueCompanionName("Active")
  const pausedName = uniqueCompanionName("Paused")
  const waitingName = uniqueCompanionName("Waiting")
  const active = await seedCompanion(page.request, activeName)
  const paused = await seedCompanion(page.request, pausedName)
  const waiting = await seedCompanion(page.request, waitingName)
  // A plain chat makes the "rendered exactly once" check below meaningful:
  // its visible row proves the ordinary list has rendered.
  const plainResponse = await page.request.post(`${BFF}/api/sessions`, { data: {} })
  expect(plainResponse.ok()).toBe(true)
  const plain = (await plainResponse.json()) as { id: string }

  expect(
    (await page.request.post(`${BFF}/api/companions/${paused.id}/pause`, { data: {} })).ok(),
  ).toBe(true)
  const asked = await page.request.post(`${BFF}/api/__fake/permission`, {
    data: {
      sessionID: waiting.sessionID,
      tool: "bash",
      action: "E2E companion status probe",
    },
  })
  expect(asked.ok()).toBe(true)
  const approval = (await asked.json()) as { id: string }

  await page.reload()
  await expect(companionRow(page, activeName)).toHaveText(`${activeName} Active`)
  await expect(companionRow(page, pausedName)).toHaveText(`${pausedName} Paused`)
  await expect(companionRow(page, waitingName)).toHaveText(`${waitingName} Waiting for you`)

  // The Companion conversation is listed once, by its Companion row: wait for
  // a known ordinary row first, so an empty pre-render list cannot pass.
  await expect(page.locator(`[data-testid="session-item"][href="/c/${plain.id}"]`)).toBeVisible()
  await expect(
    page.locator(`[data-testid="session-item"][href="/c/${active.sessionID}"]`),
  ).toHaveCount(0)

  // Leave the shared backend as found: answer the seeded approval and remove
  // the seeded Companions (each delete also removes its long-lived session).
  expect(
    (
      await page.request.post(
        `${BFF}/api/sessions/${waiting.sessionID}/permissions/${approval.id}`,
        { data: { decision: "deny" } },
      )
    ).ok(),
  ).toBe(true)
  for (const companion of [active, paused, waiting]) {
    expect(
      (await page.request.delete(`${BFF}/api/companions/${companion.id}`, { data: {} })).ok(),
    ).toBe(true)
  }
  await page.request.delete(`${BFF}/api/sessions/${plain.id}`, { data: {} })
  expect(external).toEqual([])
})

test("the long-lived conversation survives a reload and opens its profile", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openApp(page)
  const name = uniqueCompanionName("Reload")
  await seedCompanion(page.request, name)
  await page.reload()

  await companionRow(page, name).press("Enter")
  await expect(page).toHaveURL(/\/agent\/[^/]+$/)
  const url = page.url()
  await expect(page.getByTestId("companion-header")).toBeVisible()

  await page.getByTestId("companion-header-profile").press("Enter")
  await expect(page.getByTestId("companion-profile")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("companion-profile")).toHaveCount(0)

  await page.reload()
  await expect(page).toHaveURL(url)
  await expect(page.getByTestId("companion-header")).toBeVisible()
  expect(external).toEqual([])
})

test("first-run onboarding completes with every step skipped", async ({ page }) => {
  const external = guardExternalRequests(page)
  const release = await pinCompanionListEmpty(page)
  await openApp(page)

  await expect(page.getByTestId("companion-onboarding-card")).toBeVisible()
  await page.getByTestId("companion-onboarding-start").press("Enter")
  release()
  await expect(page.getByTestId("companion-onboarding-intro")).toBeVisible()

  await page.getByTestId("companion-onboarding-skip-setup").press("Enter")
  await expect(page.getByTestId("companion-onboarding-summary")).toContainText("Companion")
  await page.getByTestId("companion-onboarding-create").press("Enter")

  await expect(page).toHaveURL(/\/agent\/[^/]+$/)
  await expect(page.getByTestId("companion-header")).toBeVisible()
  await expect(page.getByTestId("composer")).toBeVisible()
  await expect(page.getByTestId("companion-onboarding")).toHaveCount(0)
  expect(external).toEqual([])
})

test("onboarding keeps a typed name and creates one conversation", async ({ page }) => {
  const external = guardExternalRequests(page)
  const release = await pinCompanionListEmpty(page)
  await openApp(page)
  const name = uniqueCompanionName("Onboarded")

  await page.getByTestId("companion-onboarding-start").press("Enter")
  release()
  await expect(page.getByTestId("companion-onboarding-intro")).toBeVisible()
  await page.getByTestId("companion-onboarding-next").press("Enter")
  await page.getByTestId("companion-onboarding-name-input").locator("input, textarea").fill(name)
  await page.getByTestId("companion-onboarding-next").press("Enter")
  // The optional apps step appears when the backend reports the app surface.
  if (await page.getByTestId("companion-onboarding-apps").isVisible()) {
    await page.getByTestId("companion-onboarding-skip").press("Enter")
  }
  await page.getByTestId("companion-onboarding-create").press("Enter")

  await expect(page).toHaveURL(/\/agent\/[^/]+$/)
  await expect(companionRow(page, name)).toBeVisible()
  expect(external).toEqual([])
})
