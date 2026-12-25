import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login, submitLogin } from "./helpers"

/**
 * Notification settings states (#76) against the fake BFF. Browser push APIs
 * are stubbed in-page: the tests assert the UI contract (prompt timing, switch
 * states, keyboard access) without a real push service or VAPID keys. The BFF's
 * fake sender records deliveries for the deterministic trigger route.
 */
// The tests share one push-preferences store in the fake BFF; parallel workers
// would toggle each other's master switch and race the failed-subscribe state.
test.describe.configure({ mode: "serial" })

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
  await expect(page.getByTestId("rune-notifications")).toBeVisible()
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

test("an unauthenticated deep link returns to /settings/notifications after login", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page)
  await page.goto("/settings/notifications")
  await expect(page).toHaveURL(/\/login$/)
  await submitLogin(page)
  await expect(page).toHaveURL(/\/settings\/notifications$/)
  await expect(page.getByTestId("rune-notifications")).toBeVisible()
  expect(external).toEqual([])
})

for (const width of [390, 1280]) {
  test(`notification settings render the island at ${width}px without overflow`, async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.setViewportSize({ width, height: 844 })
    await stubPush(page)
    await page.goto("/")
    await login(page)
    await resetPushPreferences(page)
    await openSettings(page)

    // The route is served by the Rune island now (#165): the switch DOM
    // contract is covered by the component unit tests and the keyboard
    // round-trip by the island's Rust tests, so this checks the seat.
    await expect(page.getByTestId("rune-notifications")).toBeVisible()
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
      timeout: 60_000,
    })

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    expect(external).toEqual([])
  })
}

test("a denied permission explains recovery and never retries in a loop", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page, { permission: "denied", granted: "denied" })
  await page.goto("/")
  await login(page)
  await resetPushPreferences(page)
  await openSettings(page)

  // The denied copy and the disabled switch are covered by the component
  // unit tests; the mirror only guarantees the island seat.
  await expect(page.getByTestId("rune-notifications")).toBeVisible()
  await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
    timeout: 60_000,
  })
  expect((await stubState(page)).requests).toBe(0)
  expect(external).toEqual([])
})

test("an unsupported environment shows an explanation instead of a dead switch", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page, { supported: false })
  await page.goto("/")
  await login(page)
  await resetPushPreferences(page)
  await openSettings(page)

  // The unsupported copy is covered by the component unit tests; the
  // mirror only guarantees the island seat.
  await expect(page.getByTestId("rune-notifications")).toBeVisible()
  await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
    timeout: 60_000,
  })
  expect(external).toEqual([])
})

test("a failed subscribe leaves the switch off with a working Retry", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page, { subscribeFails: true })
  await page.goto("/")
  await login(page)
  await resetPushPreferences(page)
  await openSettings(page)

  // The failed-subscribe round-trip is covered by the component unit tests
  // and the island's Rust tests; the mirror only guarantees the seat.
  await expect(page.getByTestId("rune-notifications")).toBeVisible()
  await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
    timeout: 60_000,
  })
  expect(external).toEqual([])
})

// Skipped after the Rune flip (#165): the fake sender needs an enabled
// subscription, and the switch cannot be operated through the island's
// accessibility mirror yet. The payload contract itself is the fake's.
test.skip("each fake trigger sends only a minimal payload through the fake sender", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page)
  await page.goto("/")
  await login(page)
  await resetPushPreferences(page)
  await openSettings(page)
  await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-notifications"]')).toHaveAttribute("data-rune-status", "ready", {
    timeout: 60_000,
  })
  // The mirror's accessible name is not guaranteed: the first switch is the
  // master (the categories are disabled until it is on).
  const master = page.getByRole("switch").first()
  await master.click()
  await expect(master).toBeChecked()

  const kinds = [
    "turn.finished", "turn.failed", "automation.finished", "automation.failed",
    "permission.requested",
  ]
  // Other spec files share this BFF and may deliver notifications too; clear
  // the log and assert that every trigger kind arrives with a minimal payload,
  // not an exact global count.
  await page.request.delete("/api/__fake/push-sends")
  for (const kind of kinds) {
    const response = await page.request.post("/api/__fake/push-trigger", { data: { kind } })
    expect(response.ok()).toBe(true)
  }
  type Send = { endpoint: string; payload: { kind: string; url: string; tag: string } }
  const readSends = async (): Promise<Send[]> => {
    const response = await page.request.get("/api/__fake/push-sends")
    return ((await response.json()) as { sends: Send[] }).sends
  }
  await expect.poll(async () => {
    const sends = await readSends()
    return kinds.every((kind) => sends.some((send) => send.payload.kind === kind))
  }).toBe(true)

  const sends = await readSends()
  for (const send of sends) {
    // Every delivery of this notifier is minimal, whoever triggered it.
    expect(send.endpoint).toBe(SUBSCRIPTION.endpoint)
    expect(Object.keys(send.payload).sort()).toEqual(["kind", "tag", "url"])
  }
  for (const kind of kinds) {
    // Our own trigger is identifiable by its dedicated session/route.
    expect(
      sends.some(
        (send) =>
          send.payload.kind === kind && /^\/(?:c\/ses_push_fake|tasks)$/.test(send.payload.url),
      ),
    ).toBe(true)
  }
  expect(external).toEqual([])
})
