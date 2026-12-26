import { expect, test, type Locator, type Page } from "@playwright/test"
import { installPartCardsSseHook, watchPoliteAnnouncements } from "./part-cards-fixture"
import { guardExternalRequests, login, runeInit, startChat } from "./helpers"

// The error card, the reasoning block and the tool card are the Rune islands
// `openchat-error-card` / `openchat-reasoning-block` / `openchat-tool-card`
// (#165, #261). The fake backend produces all three parts deterministically
// (`error:` / `reasoning:` / `tools:`), so this spec owns their browser
// contract: the seats mount, the mirrors carry the alert and labelled
// disclosure panels, keyboard activation toggles them, intents resize the
// seats, and distinct blocks keep distinct `aria-controls` anchors.
test.beforeEach(async ({ page }) => {
  // CPU rasterizer (headless CI has no GPU) plus the automation mirror so the
  // mirrored controls can be pressed like DOM controls.
  await runeInit(page, { automation: true })
})

function island(page: Page, name: string): Locator {
  return page
    .locator(`[data-testid="rune-surface"][data-rune-island="${name}"]`)
    .last()
}

function islands(page: Page, name: string): Locator {
  return page.locator(`[data-testid="rune-surface"][data-rune-island="${name}"]`)
}

/**
 * Resolves the toggle's `aria-controls` id in the DOM and checks the labelled
 * group (Rune exposes no DOM anchor without an a11y node).
 */
async function controlledPanel(
  page: Page,
  toggle: Locator,
  label = "Reasoning",
): Promise<string> {
  const controls = await toggle.getAttribute("aria-controls")
  expect(controls).toBeTruthy()
  if (!controls) throw new Error("the toggle has no aria-controls")
  const panel = await page.evaluate((id) => {
    const element = document.getElementById(id)
    return element
      ? {
          role: element.getAttribute("role"),
          label: element.getAttribute("aria-label"),
        }
      : null
  }, controls)
  expect(panel).toEqual({ role: "group", label })
  return controls
}

test("the error card runs as a Rune alert with the host-formatted lines", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").fill("error: boom")
  await page.getByTestId("send").click()

  const host = island(page, "openchat-error-card")
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  // The card itself is an alert live region; the Rune bridge also mounts its
  // own assertive announcement region beside the mirror, so scope to the card.
  const alert = host.getByTestId("error-card")
  await expect(alert).toBeVisible()
  await expect(alert).toHaveAttribute("role", "alert")
  await expect(alert).toHaveRole("alert")
  await expect(alert).toHaveAttribute("aria-live", "assertive")
  await expect(alert).toContainText("Error")
  await expect(alert).toContainText("The provider failed before it could answer.")
  await expect(alert).toContainText("Code: provider_error")
  await expect(alert).toContainText("This error can be retried.")

  expect(external).toEqual([])
})

test("an overflowing error alert stays inside its seat and scrolls by keyboard", async ({ page }) => {
  await installPartCardsSseHook(page, "long-error")
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").fill("error: long")
  await page.getByTestId("send").click()

  const host = island(page, "openchat-error-card")
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  const alert = host.getByTestId("error-card")
  await expect(alert).toContainText("Line 79: the provider failed before it could answer.")
  await expect(alert).toHaveAttribute("role", "alert")
  await expect(alert).toHaveAttribute("aria-live", "assertive")
  const box = await alert.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.height).toBeLessThanOrEqual(160)

  // The browser mirror moves its scroll content with translate3d; automation
  // mode forwards keys from the mirror to Rune, where the focusable alert owns
  // focus and consumes arrow / Page keys.
  const canvas = host.locator("canvas")
  await canvas.focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("PageDown")
  await expect
    .poll(async () =>
      alert.locator("[data-rune-scroll-content]").getAttribute("style"),
    )
    .toMatch(/translate3d\(0px,\s*-\d/)
  await expect(alert).toHaveAttribute("role", "alert")
  await expect(alert).toHaveAttribute("aria-live", "assertive")

  expect(external).toEqual([])
})

test("an overflowing reasoning panel stays inside its seat and scrolls by keyboard", async ({
  page,
}) => {
  await installPartCardsSseHook(page, "long-reasoning")
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").fill("reasoning: long")
  await page.getByTestId("send").click()
  await expect(page.getByTestId("message-assistant").last()).toContainText(
    "Reasoning finished. Here is the answer.",
    { timeout: 60_000 },
  )

  const host = island(page, "openchat-reasoning-block")
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  const toggle = host.locator("button[aria-label='Reasoning']")
  await expect(toggle).toHaveAttribute("aria-expanded", "false")

  // Expand the settled disclosure so the long reasoning text is visible.
  await toggle.focus()
  await page.keyboard.press("Enter")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  expect((await host.boundingBox())?.height).toBeCloseTo(416, 0)
  const panelId = await controlledPanel(page, toggle)
  await expect(host.getByText(/Reasoning line 79:/)).toBeVisible()

  // Tab from the toggle reaches the focusable scroll viewport; PageDown
  // scrolls it without closing or detaching the disclosure.
  await toggle.focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("PageDown")
  await expect
    .poll(async () => host.locator("[data-rune-scroll-content]").first().getAttribute("style"))
    .toMatch(/translate3d\(0px,\s*-\d/)
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  expect(await controlledPanel(page, toggle)).toBe(panelId)

  expect(external).toEqual([])
})

test("the reasoning block discloses its text, controls a unique panel and resizes its seat", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await watchPoliteAnnouncements(page)
  await installPartCardsSseHook(page, "hold-completion")

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  // Warm the wasm runtime first so the reasoning island mounts well within
  // the held streaming window and `on_mount` announces while `streaming` is true.
  await page.getByTestId("composer").fill("warm up")
  await page.getByTestId("send").click()
  await expect(page.getByTestId("message-assistant").last()).toContainText(
    "Hello from the deterministic fake backend.",
    { timeout: 60_000 },
  )
  await expect(island(page, "openchat-message-actions")).toHaveAttribute(
    "data-rune-status",
    "ready",
    { timeout: 60_000 },
  )

  await page.getByTestId("composer").fill("reasoning: hello")
  await page.getByTestId("send").click()

  // The answer text proves the reasoning stream settled (and collapsed again).
  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("Reasoning finished. Here is the answer.", {
    timeout: 60_000,
  })

  // The bridge announces "Reasoning in progress" once when the stream begins;
  // text deltas never re-announce. Other islands may announce their own status
  // ("Sending…", "Ready"), so count only this exact message.
  const announcements = async () =>
    (await page.evaluate(
      () => (window as unknown as { __politeAnnouncements?: string[] }).__politeAnnouncements,
    )) ?? []
  await expect
    .poll(
      async () =>
        (await announcements()).filter((text) => text === "Reasoning in progress").length,
      { message: `polite announcements: ${JSON.stringify(await announcements())}` },
    )
    .toBe(1)

  const host = island(page, "openchat-reasoning-block")
  await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  // No always-mounted manual status node; `Tx::announce` uses the bridge's own
  // polite live region (whose role=status node belongs to the bridge, not us).
  await expect(host.locator("[data-testid='reasoning-streaming-text']")).toHaveCount(0)
  // The mirror also holds a focus-proxy div with the button role; the real one
  // is the mirrored <button>.
  const toggle = host.locator("button[aria-label='Reasoning']")
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  // Collapsed: the seat is the 32px header row, and `aria-controls` resolves
  // to the labelled panel group in the DOM.
  expect((await host.boundingBox())?.height).toBeCloseTo(32, 0)
  const panelId = await controlledPanel(page, toggle)
  await expect(host.getByText(/The user wants a deterministic answer/)).toHaveCount(0)

  // Keyboard activation: Enter opens the disclosure and Space closes it.
  await toggle.focus()
  await expect(toggle).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  // The island reports the toggle; the host grows the seat to header + panel.
  await expect
    .poll(async () => (await host.boundingBox())?.height ?? 0)
    .toBeCloseTo(416, 0)
  expect(await controlledPanel(page, toggle)).toBe(panelId)
  await expect(host.getByText(/The user wants a deterministic answer/)).toBeVisible()

  await toggle.focus()
  await expect(toggle).toBeFocused()
  await page.keyboard.press("Space")
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(host.getByText(/The user wants a deterministic answer/)).toHaveCount(0)
  await expect.poll(async () => (await host.boundingBox())?.height ?? 0).toBeCloseTo(32, 0)
  expect(await controlledPanel(page, toggle)).toBe(panelId)

  expect(external).toEqual([])
})

test("two reasoning blocks keep distinct aria-controls panel anchors", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  for (const prompt of ["reasoning: first", "reasoning: second"]) {
    await page.getByTestId("composer").fill(prompt)
    await page.getByTestId("send").click()
    await expect(page.getByTestId("message-assistant").last()).toContainText(
      "Reasoning finished. Here is the answer.",
      { timeout: 60_000 },
    )
  }

  const hosts = islands(page, "openchat-reasoning-block")
  await expect(hosts).toHaveCount(2, { timeout: 60_000 })
  const toggles = hosts.locator("button[aria-label='Reasoning']")
  await expect(toggles).toHaveCount(2)
  const first = await controlledPanel(page, toggles.nth(0))
  const second = await controlledPanel(page, toggles.nth(1))
  expect(first).not.toBe(second)
  // Expand both to check the anchors still resolve in the expanded state.
  for (let i = 0; i < 2; i += 1) {
    // Expanding one block remounts the other's mirrored button under load,
    // so re-focus until the live node holds focus before pressing Enter.
    await expect
      .poll(async () => {
        await toggles.nth(i).focus()
        return toggles
          .nth(i)
          .evaluate((el) => document.activeElement === el)
      })
      .toBe(true)
    await page.keyboard.press("Enter")
    await expect(toggles.nth(i)).toHaveAttribute("aria-expanded", "true")
  }
  expect(await controlledPanel(page, toggles.nth(0))).toBe(first)
  expect(await controlledPanel(page, toggles.nth(1))).toBe(second)

  expect(external).toEqual([])
})

test("tool cards disclose their panels, resize their seats and show the error status", async ({
  page,
}) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").fill("tools: run two tools")
  await page.getByTestId("send").click()
  await expect(page.getByTestId("message-assistant").last()).toContainText(
    "Running two scripted tools: one succeeds, one fails.",
    { timeout: 60_000 },
  )

  const hosts = islands(page, "openchat-tool-card")
  await expect(hosts).toHaveCount(2, { timeout: 60_000 })
  for (const host of await hosts.all()) {
    await expect(host).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  }
  const bash = hosts.nth(0)
  const read = hosts.nth(1)

  // The bash card finished successfully; both disclosures start collapsed.
  await expect(bash.getByText("bash")).toBeVisible()
  await expect(bash.getByText("Done")).toBeVisible()
  const input = bash.locator("button[aria-label='Input']")
  const output = bash.locator("button[aria-label='Output']")
  await expect(input).toHaveAttribute("aria-expanded", "false")
  await expect(output).toHaveAttribute("aria-expanded", "false")
  expect((await bash.boundingBox())?.height).toBeCloseTo(100, 0)
  const inputId = await controlledPanel(page, input, "Input")
  const outputId = await controlledPanel(page, output, "Output")
  expect(inputId).not.toBe(outputId)
  await expect(bash.getByText(/\{"command":"pnpm test"\}/)).toHaveCount(0)
  await expect(bash.getByText("tests passed")).toHaveCount(0)

  // Enter opens Input and the host grows the seat by the panel height.
  await input.focus()
  await expect(input).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(input).toHaveAttribute("aria-expanded", "true")
  expect(await controlledPanel(page, input, "Input")).toBe(inputId)
  await expect(bash.getByText(/\{"command":"pnpm test"\}/)).toBeVisible()
  await expect.poll(async () => (await bash.boundingBox())?.height ?? 0).toBeCloseTo(396, 0)

  // Opening Output adds a second 288 pt panel; Space collapses Input again.
  await output.focus()
  await page.keyboard.press("Enter")
  await expect(output).toHaveAttribute("aria-expanded", "true")
  expect(await controlledPanel(page, output, "Output")).toBe(outputId)
  await expect(bash.getByText("tests passed")).toBeVisible()
  await expect.poll(async () => (await bash.boundingBox())?.height ?? 0).toBeCloseTo(692, 0)

  await input.focus()
  await page.keyboard.press("Space")
  await expect(input).toHaveAttribute("aria-expanded", "false")
  await expect(bash.getByText(/\{"command":"pnpm test"\}/)).toHaveCount(0)
  expect(await controlledPanel(page, input, "Input")).toBe(inputId)
  await expect.poll(async () => (await bash.boundingBox())?.height ?? 0).toBeCloseTo(396, 0)

  // The read card shows the error status and text without an assertive alert,
  // and its panel ids never collide with the bash card's.
  await expect(read.getByText("read")).toBeVisible()
  await expect(read.getByText("Error").first()).toBeVisible()
  const errorText = read.getByText("File not found: missing.txt")
  await expect(errorText).toBeVisible()
  // The error section is not an assertive alert (the bridge still mounts its
  // own empty live regions beside every island mirror).
  expect(
    await errorText.evaluate((element) => element.closest("[role='alert']") !== null),
  ).toBe(false)
  const readInput = read.locator("button[aria-label='Input']")
  expect(await controlledPanel(page, readInput, "Input")).not.toBe(inputId)

  expect(external).toEqual([])
})
