import { act, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { OFFLINE_BANNER_SEAT, OfflineBanner, bannerNoticeSeat } from "../src/components/OfflineBanner"
import { I18nProvider } from "../src/i18n/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the island contract while the React host keeps the
// accessible/visible notice text. The visual side is covered by Rust tests.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className="h-[var(--banner-notice-seat)] w-full"
      />
    )
  },
}))

function setOnline(online: boolean): void {
  act(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online })
    window.dispatchEvent(new Event(online ? "online" : "offline"))
  })
}

function renderShell() {
  render(
    <I18nProvider initialLocale="en">
      <OfflineBanner />
      <Composer onSend={vi.fn()} onStop={vi.fn()} running={false} />
    </I18nProvider>,
  )
}

afterEach(() => setOnline(true))

describe("offline state", () => {
  it("shows a polite banner only while the browser is offline", () => {
    renderShell()
    expect(screen.queryByTestId("offline-banner")).toBeNull()

    setOnline(false)
    const banner = screen.getByTestId("offline-banner")
    expect(banner).toHaveAttribute("role", "status")
    expect(banner).toHaveAttribute("aria-live", "polite")
    expect(banner).toHaveTextContent("You are offline")
    expect(banner).toHaveTextContent("Reconnect to continue")

    const surface = within(banner).getByTestId("rune-surface")
    expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(surface).toHaveAttribute("data-rune-island", "openchat-banner-notice")
    expect(surface.className).toContain("h-[var(--banner-notice-seat)]")
    expect(seen.filter((entry) => entry.island === "openchat-banner-notice").at(-1)).toEqual({
      island: "openchat-banner-notice",
      props: {
        titleText: "You are offline",
        hintText: "OpenChat needs a connection to load chats and send messages. Reconnect to continue.",
        tone: "danger",
        seat: bannerNoticeSeat(
          "You are offline",
          "OpenChat needs a connection to load chats and send messages. Reconnect to continue.",
        ),
      },
    })
    expect(OFFLINE_BANNER_SEAT).toBe(56)
    expect(bannerNoticeSeat(
      "You are offline",
      "OpenChat needs a connection to load chats and send messages. Reconnect to continue.",
    )).toBe(60)

    setOnline(true)
    expect(screen.queryByTestId("offline-banner")).toBeNull()
  })

  it("disables the composer and explains why while offline", () => {
    renderShell()
    setOnline(false)

    const textarea = screen.getByTestId("composer")
    expect(textarea).toBeDisabled()
    expect(screen.getByTestId("send")).toBeDisabled()
    expect(screen.getByText("Sending is unavailable while offline. Reconnect to start a new prompt."))
      .toBeInTheDocument()
    expect(screen.getByTestId("send")).toHaveAttribute(
      "aria-describedby",
      "offline-banner offline-composer-hint",
    )

    setOnline(true)
    expect(textarea).toBeEnabled()
    expect(screen.queryByText("Sending is unavailable while offline. Reconnect to start a new prompt."))
      .toBeNull()
  })
})
