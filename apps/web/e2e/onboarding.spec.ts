import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"
import { ONBOARDING_BFF_REQUEST_ORIGIN, ONBOARDING_WEB_ORIGIN } from "./onboarding-fixture"

const KEY = "first-run-api-key-123"

/**
 * The whole first-run path against a fake host that starts with no model:
 * card → key connect → catalogue refresh → pick a default → send a prompt.
 * The route's response and the fake host's record must never carry the key.
 */
test.use({ baseURL: ONBOARDING_WEB_ORIGIN })

test("a fresh host is connected, verified and used for the first prompt", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  const card = page.getByTestId("first-run-card")
  await expect(card).toBeVisible()
  await expect(card).toContainText("Connect a provider")
  await expect(card).toContainText("opencode auth login")
  await expect(page.getByTestId("composer")).toHaveCount(0)

  // Native method and region fields are ARIA radios, not <select>/checkbox inputs.
  await page.getByTestId("provider-method-fake-cloud-api-key").press("Space")
  await page.getByTestId("provider-key-input").locator("input, textarea").fill(KEY)
  await page.getByTestId("provider-field-region-1").press("Space")

  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/providers/fake-cloud/connect/key") &&
      response.request().method() === "POST",
  )
  await page.getByTestId("provider-connect-submit").press("Enter")
  const response = await responsePromise
  expect(response.ok()).toBe(true)
  const body = await response.text()
  expect(body).not.toContain(KEY)

  // Home has a draft field; the model picker lives in a session.
  await expect(card).toHaveCount(0)
  await startChat(page)
  await expect(page.getByTestId("composer")).toBeVisible()

  const status = await page.request.get(`${ONBOARDING_BFF_REQUEST_ORIGIN}/api/providers/status`)
  // The provider catalogue is the picker catalogue: the connect step must hand
  // the UI a full ModelInfo, not a bare id, or the default picker has nothing
  // to select.
  expect(await status.json()).toEqual({
    models: [
      {
        id: "fake/echo",
        name: "Fake Echo",
        providerID: "fake",
        providerName: "Fake Provider",
        variants: ["fast", "thorough"],
        contextLimit: 128_000,
        capabilities: { tools: true, reasoning: false, image: false },
        status: "active",
        default: true,
      },
    ],
  })

  const recorded = await page.request.get(`${ONBOARDING_BFF_REQUEST_ORIGIN}/api/__fake/providers`)
  const record = await recorded.json()
  expect(record.connects).toHaveLength(1)
  expect(record.connects[0]).toMatchObject({
    providerID: "fake-cloud",
    methodID: "api-key",
    keyLength: KEY.length,
  })
  expect(JSON.stringify(record)).not.toContain(KEY)

  // Model choice is the native combobox: open the composer summary, then the
  // Model picker, and take the Fake Echo row.
  await page.getByTestId("composer-options-trigger").press("Enter")
  await page.getByRole("combobox", { name: "Model" }).press("Enter")
  await page.getByRole("option", { name: "Fake Echo", exact: true }).press("Enter")
  await page.getByTestId("composer").locator("input, textarea").fill("first run prompt")
  await page.getByTestId("send").press("Enter")

  await expect(page).toHaveURL(/\/c\/[^/]+$/)
  const sessionID = new URL(page.url()).pathname.split("/").pop() ?? ""
  await expect(page.getByTestId("chat-transcript")).toContainText(
    "Hello from the deterministic fake backend",
  )

  const prompt = await page.request.get(`${ONBOARDING_BFF_REQUEST_ORIGIN}/api/__fake/prompt/${sessionID}`)
  expect(await prompt.json()).toMatchObject({ text: "first run prompt", model: "fake/echo" })
  expect(external).toEqual([])
})
