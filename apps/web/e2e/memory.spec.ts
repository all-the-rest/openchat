import { expect, test } from "./native-fixture"
import { E2E_MEMORY_BFF_ORIGIN, E2E_MEMORY_TOKEN } from "./memory-fixture"
import { expectRuneFocus, guardExternalRequests, login } from "./helpers"

/**
 * Memory archive parity (issue #74) and follow-up #102 against the fake
 * stack: facts are seeded through the internal memory route (the only write
 * path), then `/memory` must show the three distinction cards, find the
 * superseded row through the archive filter, follow the supersession chain,
 * search the full archive on the server, preview prune candidates with
 * reasons and apply a confirmed prune.
 */

interface OpResult {
  ok: boolean
  ids?: string[]
  facts?: Array<{ id: string; supersedes: string[] }>
}

async function memoryOp(body: Record<string, unknown>): Promise<OpResult> {
  const response = await fetch(`${E2E_MEMORY_BFF_ORIGIN}/internal/memory`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${E2E_MEMORY_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  })
  if (response.status !== 200) {
    throw new Error(`internal memory op failed: ${response.status}`)
  }
  return (await response.json()) as OpResult
}

test("memory archive: cards, superseded filter, chain jump and prune preview", async (
  { page },
  testInfo,
) => {
  const external = guardExternalRequests(page)
  const suffix = `${testInfo.workerIndex}-${Date.now()}`
  const oldText = `Prefers tea ${suffix}`
  const newText = `Prefers coffee ${suffix}`

  const written = await memoryOp({
    op: "write",
    inputs: [{
      kind: "preference", text: oldText, topic: "drinks", tags: ["drink"],
      trust: "explicit", source: { sessionID: "e2e-session", messageID: "e2e-message" },
    }],
    actor: "agent",
  })
  const oldID = written.ids?.[0] ?? ""
  expect(oldID).toMatch(/^mem_/)

  const updated = await memoryOp({
    op: "update",
    updates: [{ id: oldID, text: newText }],
    actor: "owner",
  })
  const newID = updated.facts?.[0]?.id ?? ""
  expect(updated.facts?.[0]?.supersedes).toContain(oldID)

  await page.goto("/")
  await login(page)
  await page.goto("/memory")

  await expect(page.getByTestId("memory-shared-card")).toContainText("Shared memory")
  await expect(page.getByTestId("memory-own-notes-card")).toContainText("Agent's own notes")
  await expect(page.getByTestId("memory-context-card")).toContainText("Conversation context")
  await expect(page.getByTestId("memory-context-search")).toHaveAttribute(
    "href", "/search?scope=all",
  )

  // Internal-route writes are own-scoped, so the read-only own-notes section
  // presents them next to the archive table (two views of the same facts).
  await expect(page.getByTestId("memory-own-notes")).toBeVisible()

  // The superseded row is findable through the archive status combobox.
  await page.getByRole("combobox", { name: "Status" }).press("Enter")
  await page.getByRole("option", { name: "Superseded", exact: true }).press("Enter")
  const supersededRow = page.locator('[data-testid="memory-row"]', {
    hasText: oldText,
  })
  await expect(supersededRow).toBeVisible()
  await expect(supersededRow.getByTestId("memory-actor")).toHaveText("Agent")

  // The chain jumps from the old row to the fact that superseded it.
  await supersededRow.getByTestId("memory-chain-link").press("Enter")
  await expect(page.locator('[data-testid="memory-row"]', { hasText: newText })).toBeVisible()
  await expect(page.locator('[data-testid="memory-row"]', { hasText: oldText })).toHaveCount(0)

  // Full archive search queries the server with the current filter and exits
  // back to the loaded window.
  await page.getByTestId("memory-search-full").press("Enter")
  await expect(page.getByTestId("memory-search-exit")).toBeVisible()
  await expect(page.getByTestId("memory-showing")).toContainText(
    "matching facts in the full archive",
  )
  await expect(page.locator('[data-testid="memory-row"]', { hasText: newText })).toBeVisible()
  await page.getByTestId("memory-search-exit").press("Enter")
  await expect(page.getByTestId("memory-search-exit")).toHaveCount(0)

  // Prune preview lists the superseded row with its reason and changes nothing.
  await page.getByTestId("memory-prune-preview").press("Enter")
  const candidate = page.locator('[data-testid="memory-prune-candidate"]', {
    hasText: oldID,
  })
  await expect(candidate).toBeVisible()
  await expect(candidate).toContainText("Superseded")

  // Owner-confirmed apply posts literal confirm:true and settles from the
  // server response only after the inline confirmation.
  await page.getByTestId("memory-prune-apply").press("Enter")
  await expect(page.getByTestId("memory-prune-apply-panel")).toContainText(
    "Applying removes every prune candidate (1 fact)",
  )
  await expectRuneFocus(page.getByTestId("memory-prune-apply-confirm"))
  await page.getByTestId("memory-prune-apply-confirm").press("Enter")
  await expect(page.getByTestId("memory-prune-result")).toHaveText(
    "Prune applied: 1 fact removed.",
  )
  await expect(page.getByTestId("memory-prune-candidate")).toHaveCount(0)

  // The delete-all warning links to the native data settings view.
  await expect(page.getByTestId("memory-data-notice")).toContainText(
    "also erases memory",
  )
  await page.getByTestId("memory-data-settings-link").press("Enter")
  await expect(page).toHaveURL(/\/settings\/data$/)
  await expect(page.getByTestId("settings-data")).toBeVisible()

  expect(external).toEqual([])
})

test("memory archive at 390px: labelled scroll region, no page overflow", async (
  { page },
  testInfo,
) => {
  const external = guardExternalRequests(page)
  await memoryOp({
    op: "write",
    inputs: [{
      kind: "preference",
      text: `Mobile fact ${testInfo.workerIndex}-${Date.now()}`,
      topic: "mobile", trust: "explicit",
    }],
    actor: "agent",
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await login(page)
  await page.goto("/memory")

  const region = page.getByTestId("memory-archive-region")
  await expect(region).toBeVisible()
  await expect(region).toHaveAttribute("aria-label", "Archive")
  // Tab through Rune: the mirrored section itself has no DOM tabindex.
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Tab")
    if (await page.evaluate(() => {
      const id = document.querySelector("canvas[aria-activedescendant]")?.getAttribute("aria-activedescendant")
      return id && document.getElementById(id)?.getAttribute("aria-label") === "Archive"
    })) break
  }
  await expectRuneFocus(region)

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow).toBeLessThanOrEqual(0)

  expect(external).toEqual([])
})
