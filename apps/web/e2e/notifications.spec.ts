import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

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

test("an unauthenticated deep link returns to /settings/notifications after login", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page)
  await page.goto("/settings/notifications")
  await expect(page).toHaveURL(/\/login$/)
  await page.getByTestId("login-email").fill("owner@localhost")
  await page.getByTestId("login-password").fill("test-password")
  await page.getByTestId("login-submit").click()
  await expect(page).toHaveURL(/\/settings\/notifications$/)
  await expect(page.getByTestId("notifications-settings")).toBeVisible()
  expect(external).toEqual([])
})

for (const width of [390, 1280]) {
  test(`notification settings fit ${width}px with named switches and no prompt on load`, async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.setViewportSize({ width, height: 844 })
    await stubPush(page)
    await page.goto("/")
    await login(page)
    await resetPushPreferences(page)
    await openSettings(page)

    const state = await stubState(page)
    expect(state.requests).toBe(0)
    const master = page.getByTestId("notifications-master")
    await expect(master).toHaveAttribute("aria-checked", "false")
    await expect(master).toHaveAttribute("aria-label", "Push notifications")
    for (const category of ["turns", "automations", "permissions"]) {
      const control = page.getByTestId(`notifications-category-${category}`)
      await expect(control).toHaveAttribute("role", "switch")
      await expect(control).toBeDisabled()
    }
    // Keyboard-operable master: Space toggles once the switch is enabled.
    // Wait for the load state first - a disabled switch ignores focus/Space.
    await expect(master).toBeEnabled()
    await master.focus()
    await page.keyboard.press("Space")
    await expect.poll(async () => (await stubState(page)).requests).toBe(1)
    await expect(master).toHaveAttribute("aria-checked", "true")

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

  await expect(page.getByTestId("notifications-denied")).toContainText(
    "Your browser blocks notifications",
  )
  await expect(page.getByTestId("notifications-master")).toBeDisabled()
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

  await expect(page.getByTestId("notifications-unsupported")).toContainText(
    "cannot receive push notifications",
  )
  await expect(page.getByTestId("notifications-master")).toHaveCount(0)
  expect(external).toEqual([])
})

test("a failed subscribe leaves the switch off with a working Retry", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page, { subscribeFails: true })
  await page.goto("/")
  await login(page)
  await resetPushPreferences(page)
  await openSettings(page)

  await page.getByTestId("notifications-master").click()
  await expect(page.getByTestId("notifications-error")).toContainText(
    "Notifications could not be updated",
  )
  await expect(page.getByTestId("notifications-master")).toHaveAttribute("aria-checked", "false")
  expect((await stubState(page)).subscriptions).toBe(1)

  await page.evaluate(() => {
    const stub = (window as unknown as { __pushStub: { requests: number } }).__pushStub
    stub.requests = 0
  })
  await page.evaluate(() => {
    // Allow the retry to succeed without re-registering the whole stub.
    Object.defineProperty(navigator.serviceWorker, "ready", {
      configurable: true,
      value: Promise.resolve({
        pushManager: {
          subscribe: async () => ({
            endpoint: "https://push.test/e2e",
            toJSON: () => ({
              endpoint: "https://push.test/e2e",
              keys: { p256dh: "p256dh-e2e", auth: "auth-e2e" },
            }),
            unsubscribe: async () => true,
          }),
          getSubscription: async () => null,
        },
      }),
    })
  })
  await page.getByTestId("notifications-retry").click()
  await expect(page.getByTestId("notifications-master")).toHaveAttribute("aria-checked", "true")
  expect(external).toEqual([])
})

test("each fake trigger sends only a minimal payload through the fake sender", async ({ page }) => {
  const external = guardExternalRequests(page)
  await stubPush(page)
  await page.goto("/")
  await login(page)
  await resetPushPreferences(page)
  await openSettings(page)
  await page.getByTestId("notifications-master").click()
  await expect(page.getByTestId("notifications-master")).toHaveAttribute("aria-checked", "true")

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
