// Page-readiness predicates for the ui-review captures.
//
// Each route in `ui-review.config.ts` names one of these as
// `waitForContentReady`; the capture machinery calls it at every scroll
// position, so "ready" must be a visible marker that survives re-checking.
// They live here rather than in the manifest to keep the manifest to route data
// (and inside the 400-line budget).

import { expect } from "@playwright/test"
import type { Page } from "@playwright/test"

export const waitForMermaid = async (page: Page) => {
  await page.locator('[data-testid="mermaid"] svg').first().waitFor({ timeout: 30_000 })
}

export const waitForToolCards = async (page: Page) => {
  // ToolCard is the `openchat-tool-card` Rune island (#165, #261): its a11y
  // mirror exposes disclosure buttons, not the React `data-testid="tool-card"`
  // DOM node. Wait for the first mirror toggle inside a ready island.
  await page
    .locator('[data-rune-island="openchat-tool-card"][data-rune-status="ready"] button[aria-expanded]')
    .first()
    .waitFor({ timeout: 30_000 })
}

/**
 * Wait for each expected, visible Rune island host to finish mounting. Checking
 * `data-rune-status` proves the Rune runtime mounted the island; the host alone
 * also exists when the runtime is still loading or unavailable.
 */
export const waitForRuneIslands = async (page: Page, islands: readonly string[]) => {
  for (const island of islands) {
    const selector = `[data-testid="rune-surface"][data-rune-island="${island}"]:visible`
    await expect
      .poll(
        async () =>
          page.locator(selector).evaluateAll(
            (elements) => {
              const statuses = elements.map((element) => element.getAttribute("data-rune-status"))
              return statuses.length > 0 && statuses.every((status) => status === "ready")
                ? "ready"
                : JSON.stringify(statuses)
            },
          ),
        {
          timeout: 30_000,
          message: `Expected visible Rune island selector ${selector} to be ready`,
        },
      )
      .toBe("ready")
  }
}

/**
 * The search page debounces 250 ms, asks the BFF and then renders; waiting for
 * the first hit covers both and fails loudly if the fixture stops matching.
 */
export const waitForSearchResults = async (page: Page) => {
  await page.locator("[data-search-result]").first().waitFor({ timeout: 30_000 })
}

/**
 * `/apps` reads `/api/apps` after mount. Both lists come from the fake's fixed
 * inventory, so waiting for every row covers the whole page; a missing row
 * fails loudly instead of capturing the loading state.
 */
export const waitForAppsInventory = async (page: Page) => {
  await expect(page.locator('[data-testid="apps-server"]')).toHaveCount(5, { timeout: 30_000 })
  await expect(page.locator('[data-testid="apps-skill"]')).toHaveCount(2, { timeout: 30_000 })
}

/**
 * The app bar's overflow menu is open. The panel is the marker of the state:
 * before the click it is absent, and a closed or unmounted menu fails loudly
 * instead of capturing the plain bar.
 */
export const waitForAppBarMenu = async (page: Page) => {
  await expect(page.getByTestId("app-bar-menu-panel")).toBeVisible({ timeout: 30_000 })
}
