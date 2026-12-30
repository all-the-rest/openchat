// Page-readiness predicates for the ui-review captures.
//
// Each route in `ui-review.config.ts` names one of these as
// `waitForContentReady`; the capture machinery calls it at every scroll
// position, so "ready" must be a visible marker that survives re-checking.
// They live here rather than in the manifest to keep the manifest to route data
// (and inside the 400-line budget).
//
// Native (Rune) contracts only: the transcript renders part text as plain
// paragraphs inside `message-assistant` (no Mermaid SVG, no tool-card
// disclosures, no island hosts), so readiness waits for the fake scenario's
// final rendered text instead of island mount states.

import { expect } from "@playwright/test"
import type { Page } from "@playwright/test"

/**
 * The rich scenario streams reasoning, then the Markdown body as raw text,
 * then one tool call whose output is the last part. Waiting for the tool
 * output covers the whole turn; the heading proves the body arrived.
 */
export const waitForRichChat = async (page: Page) => {
  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("## Fake backend overview", { timeout: 30_000 })
  await expect(assistant).toContainText("README contents")
}

/**
 * The tools scenario ends with the failing `read` call; its error text is
 * the last streamed part, so it proves both tool cards rendered.
 */
export const waitForToolOutput = async (page: Page) => {
  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("File not found: missing.txt", { timeout: 30_000 })
}

/**
 * The search page debounces 250 ms, asks the BFF and then renders; waiting for
 * the first hit covers both and fails loudly if the fixture stops matching.
 */
export const waitForSearchResults = async (page: Page) => {
  await page.locator('[data-testid="search-result"]').first().waitFor({ timeout: 30_000 })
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
 * The native command palette is open. The dialog is the marker of the state:
 * before the click it is absent, and a closed or unmounted palette fails
 * loudly instead of capturing the plain bar.
 */
export const waitForCommandPalette = async (page: Page) => {
  await expect(page.getByTestId("command-palette")).toBeVisible({ timeout: 30_000 })
}
