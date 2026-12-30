// Page-level helpers for the ui-review captures: login, navigation, variant
// application and the settle-then-capture sequence.
//
// Theme and locale variants are seeded through `addInitScript` (which runs
// before the app mounts on every navigation), so the first paint already shows
// the requested state and no UI has to be clicked through. Each Playwright test
// gets a fresh context, so variants cannot leak into each other; the sessions
// come from the seed file that the `seed` project wrote once for the whole run.

import { expect } from "@playwright/test"
import type { Page } from "@playwright/test"
import { runeInit, submitLogin } from "../e2e/helpers"
import { LOCALE_STORAGE_KEY } from "../src/i18n"
import { THEME_STORAGE_KEY } from "../src/theme/provider"
import { captureSections } from "./capture"
import { uiReviewConfig, uiReviewPassword, uiReviewUser } from "./ui-review.config"
import type {
  UiReviewNavStep,
  UiReviewRoute,
  UiReviewState,
  UiReviewVariant,
  UiReviewViewport,
} from "./ui-review.config"

/** Long enough for the dictation clock to leave `0:00` and the meter to move. */
const DICTATION_SETTLE_MS = 1200

function resolvePath(pattern: string, params: Record<string, unknown>): string {
  return pattern.replace(/:([A-Za-z]+)/g, (_match, key: string) => {
    const value = params[key]
    if (value === undefined || value === null) {
      throw new Error(`Route param "${key}" was not resolved by the seed for "${pattern}"`)
    }
    return String(value)
  })
}

function resolveUrl(routePath: string, origin: string): string {
  return new URL(routePath, origin).toString()
}

/**
 * Post-probe settle marker for every screen class. The auth boot view
 * (`role="main"`, spinner/loading) is deliberately NOT a marker: it only
 * exists while the auth probe is blocked, so it cannot prove settle. After
 * the probe the view dispatch mounts exactly one of: the protected shell's
 * `app-bar` banner (palette shell, all authenticated routes), the
 * `login-page` screen, or the `accept-invite` screen — the latter two are
 * unprotected, so they render without the palette shell after the probe.
 */
export function settledShell(page: Page) {
  return page
    .locator('[data-testid="app-bar"], [data-testid="login-page"], [data-testid="accept-invite"]')
    .first()
}

/** Let the SPA + i18n settle so later clicks never race a layout shift. */
export async function waitForAppSettled(page: Page): Promise<void> {
  // No `networkidle`: the authenticated app holds an SSE connection open.
  await page.waitForLoadState("domcontentloaded")
  await settledShell(page).waitFor({ state: "visible" })
  await page.waitForTimeout(300)
}

/** Temporarily disable CSS smooth scrolling while screenshots are positioned. */
async function withInstantScrollBehavior(page: Page, capture: () => Promise<void>): Promise<void> {
  const override = await page.addStyleTag({
    content: "html, body, * { scroll-behavior: auto !important; }",
  })
  try {
    await capture()
  } finally {
    await override.evaluate((style) => (style as Element).remove())
  }
}

/** UI login through the real form: username and password, then a redirect to `/`. */
async function loginViaUi(page: Page, origin: string, landing: RegExp): Promise<void> {
  // captureRoute already booted at `/` and settled on the login form (the
  // unauthenticated boot replaces the URL with /login). Reuse that rendered
  // form instead of reloading /login: a second cold boot only re-probes auth,
  // which under parallel-worker load can stall past the capture timeout
  // (CI run 52730371406: accounts-invite mobile sat in the boot probe for 120s).
  if (!/\/login$/.test(page.url())) {
    await page.goto(`${origin}/login`)
  }
  await expect(page).toHaveURL(/\/login$/)
  await waitForAppSettled(page)
  // Same bounded 429 retry as the e2e specs: the bcrypt concurrency gate is
  // routinely hit under the parallel workers.
  await submitLogin(page, { email: uiReviewUser, password: uiReviewPassword })
  await expect(page).toHaveURL(landing)
  await waitForAppSettled(page)
}

async function applyNavStep(
  page: Page,
  step: UiReviewNavStep,
  seed: Record<string, unknown>,
  origin: string,
): Promise<void> {
  if (step.kind === "goto") {
    await page.goto(resolveUrl(resolvePath(step.path, seed), origin))
    return
  }

  const region = step.scope === "page" ? page : page.getByRole(step.scope)
  let locator =
    step.testid !== undefined
      ? region.getByTestId(step.testid)
      : region.getByRole(
          step.role,
          step.name !== undefined ? { name: step.name, exact: true } : undefined,
        )
  if (step.within !== undefined) {
    locator = region
      .locator("article", { hasText: String(seed[step.within]) })
      .getByRole(step.role, { name: step.name, exact: true })
  }
  await locator.first().click()
  await waitForAppSettled(page)
}

/**
 * Persist theme/locale before the app boots. The keys are the app's own
 * `THEME_STORAGE_KEY` and `LOCALE_STORAGE_KEY`; `Theme` is `dark | light`,
 * `Locale` is `en | de`. Storage may be unavailable on the initial empty
 * document, hence the guard: the script runs again on the real navigation.
 */
async function applyVariantSettings(page: Page, variant?: UiReviewVariant): Promise<void> {
  if (!variant?.theme && !variant?.locale) return
  await page.addInitScript(
    ({ keys, values }) => {
      try {
        if (values.theme) window.localStorage.setItem(keys.theme, values.theme)
        if (values.locale) window.localStorage.setItem(keys.locale, values.locale)
      } catch {
        // Storage can be unavailable before an origin exists.
      }
    },
    {
      keys: { theme: THEME_STORAGE_KEY, locale: LOCALE_STORAGE_KEY },
      values: { theme: variant.theme ?? null, locale: variant.locale ?? null },
    },
  )
}

/** Post-load variant: start dictation. (Drawer/tool-expand variants are gone: the native shell renders the session panel inline at narrow widths and tool parts always expanded.) */
async function applyVariantAction(page: Page, variant?: UiReviewVariant): Promise<void> {
  if (variant?.action === "start-dictation") {
    // The control only exists when `/api/info` advertises a configured STT
    // service, so a missing button is a real failure, not an empty state.
    await page.getByTestId("dictation").click()
    await expect(page.getByTestId("dictation-pill")).toBeVisible()
    await page.waitForTimeout(DICTATION_SETTLE_MS)
  }
}

async function settleAndCapture(
  page: Page,
  route: UiReviewRoute,
  state: UiReviewState,
  viewport: UiReviewViewport,
  variant?: UiReviewVariant,
): Promise<void> {
  await waitForAppSettled(page)
  // Native document titles are the localized route titles, so the German
  // variant legitimately carries the German title.
  const titles = [route.expectedTitle, route.expectedTitleDe ?? route.expectedTitle]
  await expect
    .poll(async () => titles.includes(await page.title()), {
      timeout: 30_000,
      message: `Expected document title to be one of ${titles.join(" / ")}`,
    })
    .toBe(true)
  await expect(settledShell(page)).toBeVisible()
  await applyVariantAction(page, variant)
  await withInstantScrollBehavior(page, () =>
    captureSections(page, state, viewport, route, variant),
  )
}

/** Full flow for one matrix cell: seed, variant, login, nav, capture. */
export async function captureRoute(
  page: Page,
  route: UiReviewRoute,
  state: UiReviewState,
  viewport: UiReviewViewport,
  variant?: UiReviewVariant,
): Promise<void> {
  const origin = uiReviewConfig.primaryOrigin
  const seed = route.seeds?.[state] ? await route.seeds[state]() : {}

  // Screenshots run under their own config, outside the E2E context fixture.
  await runeInit(page)
  await applyVariantSettings(page, variant)
  await page.goto(`${origin}/`)
  await waitForAppSettled(page)

  if (route.auth === "user") {
    await loginViaUi(page, origin, /\/$/)
  }

  for (const step of route.nav ?? []) {
    await applyNavStep(page, step, seed, origin)
  }

  await settleAndCapture(page, route, state, viewport, variant)
}
