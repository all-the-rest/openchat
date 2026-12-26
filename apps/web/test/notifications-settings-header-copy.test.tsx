import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PushPreferences, PushSubscriptionInput } from "@openchat/contracts"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import type { PushApi, PushBrowser } from "../src/push/client"
import {
  NOTIFICATIONS_SETTINGS_HEADER_COPY_MAX_SEAT,
  NOTIFICATIONS_SETTINGS_HEADER_COPY_MIN_SEAT,
  NotificationsSettings,
  notificationsSettingsHeaderCopySeat,
} from "../src/settings/NotificationsSettings"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen[harness.seen.length - 1]
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const EN = {
  heading: "Notifications",
  description: "Choose which finished events reach this device.",
  seat: 84,
}
const DE = {
  heading: "Benachrichtigungen",
  description: "Wähle, welche abgeschlossenen Ereignisse dieses Gerät erreichen.",
  seat: 104,
}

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

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderSettings(fx: Fixture, locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <NotificationsSettings browser={fx.browser} client={fx.client} />
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-notifications-settings-header-copy")
}

function overlayOf(frame: HTMLElement): HTMLElement | null {
  return frame.querySelector<HTMLElement>('[aria-hidden="true"]')
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("notifications settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 4 + 20*d at 20 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(13)
    expect([...EN.description].length).toBe(47)
    expect([...DE.heading].length).toBe(18)
    expect([...DE.description].length).toBe(64)
    expect(notificationsSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(notificationsSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 20 + 4 + 20 = 44 pt, equal to the defensive floor.
    expect(NOTIFICATIONS_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(44)
    expect(notificationsSettingsHeaderCopySeat("x", "y")).toBe(44)
    expect(notificationsSettingsHeaderCopySeat("", "")).toBe(44)
    expect(notificationsSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(224)
    expect(notificationsSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(notificationsSettingsHeaderCopySeat("x".repeat(20 * 10), "y")).toBe(224)
    expect(notificationsSettingsHeaderCopySeat("x".repeat(20 * 11), "y")).toBeNull()
    expect(NOTIFICATIONS_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the switches, hint and focus lifecycle host-owned", async () => {
    const user = userEvent.setup()
    const fx = fixture()
    let resolvePermission: (value: NotificationPermission) => void = () => {}
    fx.permission.mockImplementation(() => new Promise((resolve) => {
      resolvePermission = resolve
    }))
    renderSettings(fx)

    const frame = await screen.findByTestId("notifications-settings")
    expect(frame.tagName).toBe("SECTION")
    expect(frame).toHaveAttribute("aria-label", EN.heading)
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(heading).toHaveClass("text-sm", "font-semibold", "text-secondary", "outline-none", "break-words")
    expect(screen.getByText(EN.description)).toHaveClass("mt-1", "text-sm", "text-secondary", "break-words")

    // Only the h2 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--notifications-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--notifications-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = overlayOf(copyBox)!
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--notifications-settings-header-copy-seat)]")
    expect(overlay.querySelector('[data-rune-island="openchat-notifications-settings-header-copy"]'))
      .toHaveClass("h-[var(--notifications-settings-header-copy-seat)]", "w-full")

    const master = await screen.findByTestId("notifications-master")
    await waitFor(() => expect(master).toBeEnabled())
    expect(master).toHaveAttribute("role", "switch")
    expect(master).toHaveAttribute("aria-label", "Push notifications")
    expect(master).toHaveAttribute("aria-checked", "false")
    expect(master).toHaveAttribute("aria-busy", "false")
    const categoryKeys = ["turns", "automations", "permissions"] as const
    const categories = categoryKeys.map((key) => screen.getByTestId(`notifications-category-${key}`))
    for (const category of categories) {
      expect(category).toHaveAttribute("role", "switch")
      expect(category).toBeDisabled()
    }
    const hint = screen.getByText(/Notifications arrive in the installed PWA/)
    for (const hostEl of [master, ...categories, hint]) {
      expect(copyBox.contains(hostEl)).toBe(false)
      expect(overlay.contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-notifications-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    await user.click(master)
    expect(fx.permission).toHaveBeenCalledTimes(1)
    expect(master).toBeDisabled()
    expect(master).toHaveAttribute("aria-busy", "true")
    resolvePermission("granted")
    await waitFor(() => expect(master).toHaveAttribute("aria-checked", "true"))
    expect(fx.subscribe).toHaveBeenCalledWith("test-key")
    expect(screen.getByTestId("notifications-category-turns")).toBeEnabled()
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(copyIsland()).toHaveLength(1)
  })

  it("passes German props with the exact 104 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    const fx = fixture()
    renderSettings(fx, "en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--notifications-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-notifications-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the unsupported branch host-owned while the copy island stays mounted", async () => {
    const fx = fixture({ supported: false })
    renderSettings(fx, "de")
    expect(await screen.findByTestId("notifications-unsupported")).toHaveTextContent(
      "keine Push-Benachrichtigungen empfangen",
    )
    expect(screen.queryByTestId("notifications-master")).toBeNull()
    expect(fx.permission).not.toHaveBeenCalled()
    const copyBox = screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!
    expect(overlayOf(copyBox)!.contains(screen.getByTestId("notifications-unsupported"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-notifications-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    }])
  })

  it("keeps denied permission, error and retry host-owned outside the overlay", async () => {
    const deniedFx = fixture({ permission: "denied", preferences: ON })
    renderSettings(deniedFx)
    const denied = await screen.findByTestId("notifications-denied")
    expect(denied).toHaveTextContent("Your browser blocks notifications")
    expect(screen.getByTestId("notifications-master")).toBeDisabled()
    const copyBox = screen.getByRole("heading", { name: EN.heading, level: 2 }).parentElement!
    expect(overlayOf(copyBox)!.contains(denied)).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-notifications-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("retries a failed subscribe without covering the retry button", async () => {
    const user = userEvent.setup()
    const fx = fixture({ subscribeError: true })
    renderSettings(fx)
    const master = await screen.findByTestId("notifications-master")
    await waitFor(() => expect(master).toBeEnabled())
    await user.click(master)
    const error = await screen.findByTestId("notifications-error")
    expect(error).toHaveTextContent("Notifications could not be updated")
    expect(master).toHaveAttribute("aria-checked", "false")
    expect(fx.subscribe).toHaveBeenCalledTimes(1)
    const retryButton = screen.getByTestId("notifications-retry")
    const copyBox = screen.getByRole("heading", { name: EN.heading, level: 2 }).parentElement!
    expect(overlayOf(copyBox)!.contains(retryButton)).toBe(false)

    fx.subscribe.mockImplementationOnce(async () => SUBSCRIPTION)
    await user.click(retryButton)
    await waitFor(() => expect(master).toHaveAttribute("aria-checked", "true"))
    expect(fx.subscribe).toHaveBeenCalledTimes(2)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-notifications-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 12)
    i18n.load({ en: { "notifications.description": oversized } })
    try {
      expect(notificationsSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      const fx = fixture()
      renderSettings(fx)
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByTestId("notifications-master")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "notifications.description": EN.description } })
    }
  })
})
