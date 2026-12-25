import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

const SUBSCRIPTION = {
  endpoint: "https://push.test/e2e",
  keys: { p256dh: "p256dh-e2e", auth: "auth-e2e" },
}

interface StubOptions {
  permission?: NotificationPermission
  granted?: NotificationPermission
  subscribeFails?: boolean
  supported?: boolean
}

async function stubPush(page: Page, options: StubOptions = {}): Promise<void> {
  await page.addInitScript((config) => {
    const store = {
      permission: config.permission ?? "default",
      granted: config.granted ?? "granted",
      requests: 0,
      subscriptions: 0,
      unsubscribes: 0,
    }
    Object.defineProperty(window, "__pushStub", { value: store, configurable: true })
    if (config.supported === false) {
      Object.defineProperty(window, "Notification", { value: undefined, configurable: true })
      delete (window as unknown as Record<string, unknown>).PushManager
      return
    }
    const fakeSubscription = {
      endpoint: "https://push.test/e2e",
      toJSON: () => ({
        endpoint: "https://push.test/e2e",
        keys: { p256dh: "p256dh-e2e", auth: "auth-e2e" },
      }),
      unsubscribe: async () => {
        store.unsubscribes += 1
        return true
      },
    }
    let current: typeof fakeSubscription | null = null
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: {
        get permission() { return store.permission },
        requestPermission: async () => {
          store.requests += 1
          store.permission = store.granted
          return store.permission
        },
      },
    })
    Object.defineProperty(navigator.serviceWorker, "ready", {
      configurable: true,
      value: Promise.resolve({
        pushManager: {
          subscribe: async () => {
            store.subscriptions += 1
            if (config.subscribeFails) throw new Error("subscribe failed")
            current = fakeSubscription
            return fakeSubscription
          },
          getSubscription: async () => current,
        },
      }),
    })
  }, options)
}

async function stubState(page: Page) {
  return (await page.evaluate(() =>
    (window as unknown as { __pushStub: {
      requests: number; subscriptions: number; unsubscribes: number; permission: string
    } }).__pushStub,
  ))
}

async function openSettings(page: Page): Promise<void> {
  await page.goto("/settings/notifications")
  await expect(page.getByTestId("notifications-settings")).toBeVisible()
}

/**
 * The fake BFF has one push-preference store shared by all tests in a worker;
 * serial mode keeps them from overlapping, this reset keeps them independent.
 */
async function resetPushPreferences(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await fetch("/api/push/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false, turns: true, automations: true, permissions: true }),
    })
  })
}

/**
 * Parity proof for the Rune Notifications sub-view (#165): the island renders
 * the push state that React loaded through `usePushSettings`. The intent
 * round-trip is covered by the island's Rust tests; `/settings/notifications`
 * stays React-owned.
 */
test.describe("Rune notifications settings", () => {
  test.beforeEach(async ({ page, request }) => {
    // The wasm bundle is a gitignored build artifact: skip on a fresh
    // checkout until `apps/web-rune/build-web.sh` has run.
    const bundle = await request.get("/rune/app.js")
    const isBundle =
      bundle.ok() && (bundle.headers()["content-type"] ?? "").includes("javascript")
    test.skip(!isBundle, "Rune bundle not built (apps/web-rune/build-web.sh)")
    await page.addInitScript(() => {
      const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
      host.RUNE_AUTOMATION = true
      host.RUNE_CPU_FIRST = "only"
    })
    await stubPush(page)
  })

  for (const width of [390, 1280]) {
    test(`renders the notifications contract at ${width}px without overflow`, async ({
      page,
    }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      // Flipped to Rune (#165): the real settings route serves the island.
      await page.goto("/settings/notifications")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-notifications")

      // Unsupported environments hide the switches; the fake BFF is supported.
      for (const id of [
        "notifications-settings",
        "notifications-master",
        "notifications-category-turns",
        "notifications-category-automations",
        "notifications-category-permissions",
      ]) {
        await expect(page.getByTestId(id)).toBeVisible()
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("the island sits inside the production settings layout", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/settings/notifications")
    // The layout's navigation is still React: the island replaces only the
    // sub-view content.
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await expect(page.getByTestId("rune-notifications")).toBeVisible()
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
      timeout: 60_000,
    })
    expect(external).toEqual([])
  })

  test("the app locale reaches the island", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    // No language control is rendered anywhere: the palette owns the switch.
    await expect(page.getByTestId("palette-open")).toBeVisible()
    await page.keyboard.press("Control+k")
    await expect(page.getByTestId("palette-input")).toBeFocused()
    await page.getByTestId("palette-input").fill("language")
    await page.getByRole("option", { name: /language/i }).first().click()
    await page.goto("/settings/notifications")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
      timeout: 60_000,
    })
    // The German accessible name proves `set_locale` reached the island.
    await expect(
      page.getByRole("switch", { name: "Push-Benachrichtigungen" }),
    ).toBeVisible()
    expect(external).toEqual([])
  })
})
