import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"
import { seedPet, uniquePetName } from "./pets-fixture"

const MODEL = {
  id: "test-model", name: "Test Model", providerID: "test-provider",
  providerName: "Test Provider", variants: [], contextLimit: 128000,
  capabilities: { tools: true, reasoning: false, image: false },
  status: "active", default: true,
}

/** Compact JSON fulfillment for BFF route stubs. */
function json(data: unknown, status = 200) {
  return { status, contentType: "application/json", body: JSON.stringify(data) }
}

test("the shared-memory switch persists across a reload and is restored", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/agents")
  const toggle = page.getByTestId("memory-settings-shared")
  await expect(toggle).toHaveAttribute("aria-checked", "true")
  try {
    await toggle.click()
    await expect(page.getByTestId("memory-settings-status")).toHaveText("Memory setting saved.")
    await expect(toggle).toHaveAttribute("aria-checked", "false")

    await page.reload()
    await expect(page.getByTestId("memory-settings-shared")).toHaveAttribute(
      "aria-checked",
      "false",
    )
  } finally {
    // Restore even when an assertion above failed: the specs share this
    // memory directory, so a left-off switch would change their behaviour.
    await page.goto("/settings/agents")
    const restored = page.getByTestId("memory-settings-shared")
    await expect(restored).toBeVisible()
    if ((await restored.getAttribute("aria-checked")) !== "true") await restored.click()
    await expect(restored).toHaveAttribute("aria-checked", "true")
  }
  expect(external).toEqual([])
})

test("choosing and clearing a default model round-trips through the catalogue", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.route("**/api/models", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ models: [MODEL] }),
    }),
  )
  await page.route("**/api/models/default", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ model: MODEL }),
    }),
  )
  await page.goto("/")
  await login(page)
  await page.goto("/settings/models")

  await expect(page.getByTestId("settings-models")).toBeVisible()
  await expect(page.getByTestId("host-default-model")).toContainText("Test Model")
  await expect(page.getByTestId("model-row")).toContainText("Test Model")
  await expect(page.getByTestId("model-context")).toBeVisible()

  await page.getByTestId("model-set-default").click()
  await expect(page.getByText("Default on this browser", { exact: true })).toBeVisible()
  await expect(page.getByTestId("model-clear-default")).toBeVisible()

  // The browser-local completion choice survives a reload.
  await page.reload()
  await expect(page.getByText("Default on this browser", { exact: true })).toBeVisible()
  await page.getByTestId("model-clear-default").click()
  await expect(page.getByText("Default on this browser", { exact: true })).toHaveCount(0)
  await expect(page.getByTestId("model-clear-default")).toHaveCount(0)
  expect(external).toEqual([])
})

test("choosing and clearing a default agent re-renders the marker", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/agents")

  await expect(page.getByTestId("settings-agents")).toBeVisible()
  await expect(page.getByTestId("agents-status")).toBeVisible()
  await expect(page.getByTestId("agent-row").first()).toBeVisible()
  await expect(page.getByTestId("agent-set-default").first()).toBeVisible()
  await expect(
    page.getByRole("link", { name: "Pending approvals are reviewed in Approvals." }),
  ).toBeVisible()

  await page.getByTestId("agent-set-default").first().click()
  await expect(page.getByText("Default agent on this browser", { exact: true })).toBeVisible()
  await expect(page.getByTestId("agent-clear-default")).toBeVisible()

  await page.getByTestId("agent-clear-default").click()
  await expect(page.getByText("Default agent on this browser", { exact: true })).toHaveCount(0)
  await expect(page.getByTestId("agent-clear-default")).toHaveCount(0)
  expect(external).toEqual([])
})

test("instructions typing enables save, cancel reverts and save round-trips", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/agents")

  await expect(page.getByTestId("instructions-editor")).toBeVisible()
  await expect(
    page.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: /^Custom instructions for / }),
  ).toBeVisible()
  await expect(page.getByTestId("instructions-agent")).toBeVisible()
  await expect(page.getByTestId("instructions-status")).toBeVisible()
  await expect(page.getByText(/^\d+ \/ \d+$/)).toBeVisible()

  const field = page.getByTestId("instructions-text").locator("textarea")
  const save = page.getByTestId("instructions-save")
  const cancel = page.getByTestId("instructions-cancel")
  await expect(field).toBeVisible()
  const original = await field.inputValue()

  await expect(save).toHaveAttribute("aria-disabled", "true")
  await field.fill(`${original} native edit`)
  await expect(save).not.toHaveAttribute("aria-disabled", "true")
  await cancel.press("Enter")
  await expect(field).toHaveValue(original)

  try {
    await field.fill(`${original} native saved`)
    await save.press("Enter")
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible()
  } finally {
    const current = page.getByTestId("instructions-text").locator("textarea")
    if ((await current.inputValue()) !== original) {
      await current.fill(original)
      await page.getByTestId("instructions-save").press("Enter")
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible()
    }
  }
  expect(external).toEqual([])
})

test("the inline rule delete confirmation opens and cancels", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  // Seed one rule through the real BFF, so the row and its confirm exist.
  const created = await page.request.post("/api/rules", {
    data: { actionPattern: { tool: "native_probe" }, mode: "ask", note: "Native e2e" },
  })
  expect(created.ok()).toBeTruthy()
  const rule = (await created.json()) as { id: string }
  try {
    await page.goto("/settings/agents")
    await expect(page.getByTestId("rules-editor")).toBeVisible()
    await expect(page.getByTestId("rules-status")).toBeVisible()
    await expect(page.getByTestId("rule-row").first()).toBeVisible()
    await page.getByTestId("rule-delete").first().press("Enter")
    await expect(page.getByTestId("rule-delete-confirm-button")).toBeVisible()
    await expect(page.getByTestId("rule-delete-cancel")).toBeVisible()
    await page.getByTestId("rule-delete-cancel").press("Enter")
    await expect(page.getByTestId("rule-delete-confirm-button")).toHaveCount(0)
  } finally {
    await page.request.delete(`/api/rules/${rule.id}`)
  }
  expect(external).toEqual([])
})

test("the auto rule mode previews and an empty save reports the field error", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/agents")
  await expect(page.getByTestId("rule-form")).toBeVisible()
  await expect(page.getByTestId("rule-mode")).toBeVisible()

  await page.getByRole("radio", { name: "Act freely (auto)" }).press("Space")
  await expect(page.getByTestId("rule-auto-any-resource")).toBeVisible()

  // The tool is required: saving an empty draft reports the field error.
  await page.getByTestId("rule-save").press("Enter")
  await expect(page.getByText("Enter a tool name.", { exact: true })).toBeVisible()
  expect(external).toEqual([])
})

test("data export downloads a Markdown transcript and the delete gate starts closed", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  // Ensure at least one session exists in the shared fake backend.
  await startChat(page)
  await page.goto("/settings/data")

  await expect(page.getByTestId("settings-data")).toBeVisible()
  await expect(page.getByTestId("data-export-all")).toBeVisible()
  await expect(page.getByTestId("data-session-row").first()).toBeVisible()
  await expect(page.getByTestId("data-note")).toBeVisible()
  await expect(page.getByTestId("data-delete-section")).toBeVisible()
  await expect(page.getByTestId("data-delete-confirm")).toBeVisible()
  await expect(page.getByTestId("data-delete-memory-link")).toBeVisible()
  await expect(page.getByTestId("data-delete-button")).toHaveAttribute("aria-disabled", "true")

  const download = page.waitForEvent("download", { timeout: 30_000 })
  await page.getByTestId("data-export-session").first().click()
  expect((await download).suggestedFilename()).toMatch(/\.md$/)
  await expect(page.getByTestId("data-status")).toHaveText("Export downloaded.", {
    timeout: 30_000,
  })
  expect(external).toEqual([])
})

test("the accounts list renders the signed-in owner", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/accounts")

  await expect(page.getByTestId("accounts-settings")).toBeVisible()
  await expect(page.getByTestId("accounts-list")).toBeVisible()
  await expect(page.getByTestId("account-row-owner@localhost")).toBeVisible()
  await expect(page.getByTestId("account-status-owner@localhost")).toHaveText("Active")
  expect(external).toEqual([])
})

test("the cleared pet preset is selected and an owner pet can be edited", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/pets")

  await expect(page.getByTestId("settings-pets")).toBeVisible()
  await expect(page.getByTestId("pet-preset-row")).toBeVisible()
  await expect(page.getByTestId("pet-preset-radio")).toHaveAttribute("aria-checked", "true")

  const name = uniquePetName("Native edit")
  await seedPet(page.request, name)
  await page.reload()
  const row = page.getByTestId("pet-row").filter({ hasText: name })
  await expect(row).toBeVisible()
  await row.getByTestId("pet-row-edit").click()

  await expect(page.getByTestId("pet-edit-form")).toBeVisible()
  await page.getByTestId("pet-edit-name").locator("input").fill(`${name} edited`)
  await page.getByTestId("pet-edit-save").click()
  await expect(page.getByTestId("pet-edit-form")).toHaveCount(0)
  await expect(
    page.getByTestId("pet-row").filter({ hasText: `${name} edited` }),
  ).toBeVisible()
  expect(external).toEqual([])
})

test("personalization lives at /settings/agents and the legacy anchor lands there", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.goto("/settings#custom-rules")
  await expect(page).toHaveURL(/\/settings\/agents#custom-rules$/)
  await expect(page.getByTestId("rules-editor")).toBeAttached()
  await expect(page.getByTestId("instructions-editor")).toBeVisible()
  expect(external).toEqual([])
})
