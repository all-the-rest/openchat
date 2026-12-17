import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { PushPreferences, PushSubscriptionInput } from "@openchat/contracts"
import { describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import type { PushApi, PushBrowser } from "../src/push/client"
import { NotificationsSettings } from "../src/settings/NotificationsSettings"

const OFF: PushPreferences = { enabled: false, turns: true, automations: true, permissions: true }
const ON: PushPreferences = { enabled: true, turns: true, automations: true, permissions: true }
const SUBSCRIPTION: PushSubscriptionInput = {
  endpoint: "https://push.test/a",
  keys: { p256dh: "p", auth: "a" },
}

interface Fixture {
  browser: PushBrowser
  client: PushApi
  permission: ReturnType<typeof vi.fn>
  subscribe: ReturnType<typeof vi.fn>
  unsubscribe: ReturnType<typeof vi.fn>
  setPushPreferences: ReturnType<typeof vi.fn>
}

function fixture(overrides: {
  supported?: boolean
  permission?: NotificationPermission
  preferences?: PushPreferences | null
  publicKey?: string
  subscribeError?: boolean
} = {}): Fixture {
  let preferences = overrides.preferences === undefined ? OFF : overrides.preferences
  const permission = vi.fn(async () => overrides.permission ?? "granted")
  const subscribe = vi.fn(async () => {
    if (overrides.subscribeError) throw new Error("subscribe failed")
    return SUBSCRIPTION
  })
  const unsubscribe = vi.fn(async () => true)
  const setPreferences = vi.fn(async (next: PushPreferences) => {
    preferences = next
    return next
  })
  const browser: PushBrowser = {
    supported: () => overrides.supported ?? true,
    permission: () => overrides.permission ?? "default",
    requestPermission: permission,
    subscribe,
    currentEndpoint: async () => null,
    unsubscribe,
  }
  const client: PushApi = {
    vapidPublicKey: async () => ({ publicKey: overrides.publicKey ?? "test-key" }),
    subscribePush: vi.fn(async () => ({ ok: true })),
    unsubscribePush: vi.fn(async () => ({ ok: true })),
    pushPreferences: async () => {
      if (preferences === null) throw new Error("load failed")
      return preferences
    },
    setPushPreferences: setPreferences,
  }
  return { browser, client, permission, subscribe, unsubscribe, setPushPreferences: setPreferences }
}

function renderSettings(fx: Fixture, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider locale={locale}>
      <NotificationsSettings browser={fx.browser} client={fx.client} />
    </I18nProvider>,
  )
}

const master = () => screen.getByTestId("notifications-master")

describe("NotificationsSettings", () => {
  it("loads read-only: no permission prompt, master off, categories disabled", async () => {
    const fx = fixture()
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-settings")).toBeTruthy()
    expect(fx.permission).not.toHaveBeenCalled()
    expect(master()).toHaveAttribute("aria-checked", "false")
    expect(screen.getByTestId("notifications-category-turns")).toBeDisabled()
    expect(master()).toHaveAttribute("aria-label", "Push notifications")
  })

  it("requests permission only on click, disables while pending, then subscribes", async () => {
    const fx = fixture()
    let resolvePermission: (value: NotificationPermission) => void = () => {}
    fx.permission.mockImplementation(() => new Promise((resolve) => {
      resolvePermission = resolve
    }))
    const user = userEvent.setup()
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-settings")).toBeTruthy()

    await user.click(master())
    expect(fx.permission).toHaveBeenCalledTimes(1)
    expect(master()).toBeDisabled()
    expect(master()).toHaveAttribute("aria-busy", "true")

    resolvePermission("granted")
    await waitFor(() => expect(master()).toHaveAttribute("aria-checked", "true"))
    expect(fx.subscribe).toHaveBeenCalledWith("test-key")
    expect(fx.setPushPreferences).toHaveBeenCalledWith(ON)
    expect(screen.getByTestId("notifications-category-turns")).toBeEnabled()
  })

  it("explains a denied permission and keeps the switch off", async () => {
    const fx = fixture({ permission: "denied", preferences: ON })
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-denied")).toHaveTextContent(
      "Your browser blocks notifications",
    )
    expect(master()).toBeDisabled()
    expect(master()).toHaveAttribute("aria-checked", "false")
    expect(fx.subscribe).not.toHaveBeenCalled()
  })

  it("reverts to off with an error and retries the failed subscribe", async () => {
    const fx = fixture({ subscribeError: true })
    const user = userEvent.setup()
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-settings")).toBeTruthy()

    await user.click(master())
    expect(await screen.findByTestId("notifications-error")).toHaveTextContent(
      "Notifications could not be updated",
    )
    expect(master()).toHaveAttribute("aria-checked", "false")
    expect(fx.subscribe).toHaveBeenCalledTimes(1)

    fx.subscribe.mockImplementationOnce(async () => SUBSCRIPTION)
    await waitFor(() => expect(master()).toBeEnabled())
    await user.click(screen.getByTestId("notifications-retry"))
    await waitFor(() => expect(master()).toHaveAttribute("aria-checked", "true"))
    expect(fx.subscribe).toHaveBeenCalledTimes(2)
  })

  it("shows an honest unsupported explanation without controls", async () => {
    const fx = fixture({ supported: false })
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-unsupported")).toHaveTextContent(
      "cannot receive push notifications",
    )
    expect(screen.queryByTestId("notifications-master")).toBeNull()
    expect(fx.permission).not.toHaveBeenCalled()
  })

  it("explains a missing VAPID configuration", async () => {
    const fx = fixture({ publicKey: "" })
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-unsupported")).toHaveTextContent(
      "no push configuration",
    )
  })

  it("writes category preferences only while the master is on", async () => {
    const fx = fixture({ preferences: ON })
    const user = userEvent.setup()
    renderSettings(fx)
    expect(await screen.findByTestId("notifications-settings")).toBeTruthy()
    await user.click(screen.getByTestId("notifications-category-turns"))
    expect(fx.setPushPreferences).toHaveBeenCalledWith({ ...ON, turns: false })
    expect(master()).toHaveAttribute("aria-checked", "true")
  })

  it("localizes the master and denied text in German", async () => {
    const fx = fixture({ permission: "denied", preferences: ON })
    renderSettings(fx, "de")
    expect(await screen.findByTestId("notifications-denied")).toHaveTextContent(
      "Dein Browser blockiert Benachrichtigungen",
    )
    expect(master()).toHaveAttribute("aria-label", "Push-Benachrichtigungen")
  })
})
