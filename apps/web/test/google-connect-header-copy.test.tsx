import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { RefObject } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import {
  GOOGLE_CONNECT_HEADER_COPY_MAX_SEAT,
  GOOGLE_CONNECT_HEADER_COPY_MIN_SEAT,
  googleConnectHeaderCopySeat,
} from "../src/apps/GoogleConnectHeaderCopy"
import { GoogleConnectCard } from "../src/apps/GoogleConnectCard"
import { I18nProvider } from "../src/i18n/provider"
import { fetchMock, installFetchMock, mock, mockError, resetMock } from "./apps-mock"

// jsdom has no wasm: record the strict island contract while the host h2 / p /
// status branches and every control stay in the DOM. Rust tests cover visuals,
// AA inks and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
      />
    )
  },
}))

const EN_TITLE = "Google"
const EN_DESCRIPTION = "Connect your Google account so the agent can work with Gmail and Calendar."
const DE_TITLE = "Google"
const DE_DESCRIPTION = "Verbinde dein Google-Konto, damit der Agent mit Gmail und Kalender arbeiten kann."

const DISCONNECTED: GoogleStatus = { state: "disconnected", account: null, scopes: [] }
const CONNECTED: GoogleStatus = {
  state: "connected",
  account: "owner@gmail.example",
  scopes: ["gmail.modify", "calendar.events", "calendar.calendarlist.readonly", "custom.scope"],
}
const NEEDS_AUTH: GoogleStatus = {
  state: "needs_auth",
  account: "owner@gmail.example",
  scopes: ["gmail.modify"],
}

const restores: Array<() => void> = []

/** jsdom's `Location.assign` is non-configurable; swap the whole object. */
function stubLocationAssign(): ReturnType<typeof vi.fn> {
  const original = window.location
  const assign = vi.fn()
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...original, href: original.href, assign },
  })
  restores.push(() => {
    Object.defineProperty(window, "location", { configurable: true, value: original })
  })
  return assign
}

function card() {
  return screen.getByTestId("apps-google-card")
}

function copyIsland() {
  return seen.filter((entry) => entry.island === "openchat-google-connect-header-copy")
}

/** The exact seated h2 + p wrapper, with its aria-hidden overlay sibling. */
function headerBlock(title = EN_TITLE, seat = 128) {
  const heading = screen.getByRole("heading", { name: title, level: 2 })
  const block = heading.parentElement!
  expect(block).toHaveClass("relative", "flex", "flex-col", "gap-2")
  expect(block.style.height).toBe(`${seat}px`)
  const overlay = block.querySelector('[aria-hidden="true"]')
  expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
  expect(overlay?.querySelector('[data-rune-island="openchat-google-connect-header-copy"]'))
    .toBeInTheDocument()
  expect(block.contains(overlay)).toBe(true)
  return { heading, block, overlay: overlay as HTMLElement }
}

/** Every status/loading/error/button branch must sit outside the island canvas. */
function assertConfined(overlay: HTMLElement, excluded: HTMLElement[]) {
  expect(overlay.parentElement?.parentElement).toBe(card())
  expect(overlay.contains(screen.getByRole("heading", { name: EN_TITLE, level: 2 }))).toBe(false)
  for (const element of excluded) {
    expect(card().contains(element)).toBe(true)
    expect(overlay.contains(element)).toBe(false)
  }
}

function renderCard(locale: "en" | "de" = "en", fallbackFocusRef?: RefObject<HTMLHeadingElement | null>) {
  return render(
    <I18nProvider initialLocale={locale}>
      <GoogleConnectCard onChanged={() => {}} fallbackFocusRef={fallbackFocusRef} />
    </I18nProvider>,
  )
}

beforeEach(() => {
  seen.length = 0
  resetMock()
  installFetchMock()
})

afterEach(() => {
  while (restores.length > 0) restores.pop()!()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("google connect header copy island (#165, #261)", () => {
  it("computes exact en/de seats, the floor and the cap from conservative columns", () => {
    // 20*t + 8 + 20*d over 18 columns: both locales have a 1-line title and a
    // 5-line description (en 74 chars, de 81 chars; 18*4 = 72 < 74 <= 90).
    expect(EN_DESCRIPTION.length).toBe(74)
    expect(DE_DESCRIPTION.length).toBe(81)
    expect(googleConnectHeaderCopySeat(EN_TITLE, EN_DESCRIPTION)).toBe(128)
    expect(googleConnectHeaderCopySeat(DE_TITLE, DE_DESCRIPTION)).toBe(128)
    expect(googleConnectHeaderCopySeat("x", "y")).toBe(GOOGLE_CONNECT_HEADER_COPY_MIN_SEAT)

    // 20 + 8 + 20*d: 9 description lines = 208 pt (fits), 10 = 228 pt (capped).
    expect(googleConnectHeaderCopySeat("x", "z".repeat(18 * 9))).toBe(208)
    expect(googleConnectHeaderCopySeat("x", "z".repeat(18 * 10))).toBeNull()
    // 20*t + 8 + 20: 9 title lines = 208 pt (fits), 10 = 228 pt (capped).
    expect(googleConnectHeaderCopySeat("z".repeat(18 * 9), "y")).toBe(208)
    expect(googleConnectHeaderCopySeat("z".repeat(18 * 10), "y")).toBeNull()
    expect(googleConnectHeaderCopySeat(EN_TITLE, "x".repeat(1_000))).toBeNull()
    expect(GOOGLE_CONNECT_HEADER_COPY_MAX_SEAT).toBe(220)
  })

  it("passes strict en props and keeps host framing, heading focus target and controls", async () => {
    const user = userEvent.setup()
    mock.googleStatus = DISCONNECTED
    renderCard("en")

    const section = await screen.findByTestId("apps-google-card")
    expect(section).toHaveAttribute("aria-labelledby", "apps-google-heading")
    expect(section).toHaveAttribute("aria-busy", "false")
    expect(section).toHaveClass("flex", "flex-col", "gap-2", "rounded-row", "border", "border-subtle", "bg-surface", "px-3", "py-3")

    const { heading, block, overlay } = headerBlock()
    expect(heading).toHaveAttribute("id", "apps-google-heading")
    expect(heading).toHaveAttribute("tabIndex", "-1")
    expect(heading).toHaveClass("text-sm", "font-semibold")
    const description = screen.getByText(EN_DESCRIPTION)
    expect(description.tagName).toBe("P")
    expect(description).toHaveClass("text-sm", "text-muted")
    expect(block.contains(description)).toBe(true)

    const connect = screen.getByTestId("apps-google-connect")
    const body = screen.getByText(/Not connected\./)
    const note = screen.getByText(/Connecting continues to Google sign-in/)
    assertConfined(overlay, [connect, body, note])

    expect(copyIsland()).toEqual([{
      island: "openchat-google-connect-header-copy",
      props: { titleText: EN_TITLE, descriptionText: EN_DESCRIPTION, seat: 128 },
    }])
    // No OAuth URL, account, scopes or tokens cross the boundary.
    const json = JSON.stringify(copyIsland()[0]!.props)
    expect(json).not.toContain("accounts.google.com")
    expect(json).not.toContain("gmail")
    expect(json).not.toContain("token")

    await user.click(connect)
    expect(heading).toHaveAttribute("id", "apps-google-heading")
    expect(copyIsland()).toHaveLength(1)
  })

  it("passes German props with the exact 128 pt seat", async () => {
    mock.googleStatus = CONNECTED
    renderCard("de")
    await screen.findByTestId("apps-google-disconnect")

    headerBlock(DE_TITLE, 128)
    expect(screen.getByText(DE_DESCRIPTION)).toHaveClass("text-sm", "text-muted")
    expect(copyIsland()).toEqual([{
      island: "openchat-google-connect-header-copy",
      props: { titleText: DE_TITLE, descriptionText: DE_DESCRIPTION, seat: 128 },
    }])
  })

  it("keeps the overlay confined in disconnected, needs_auth and connected states", async () => {
    for (const [status, actionTestId, extraText] of [
      [DISCONNECTED, "apps-google-connect", /Not connected\./],
      [NEEDS_AUTH, "apps-google-reconnect", /Reconnect needed\./],
      [CONNECTED, "apps-google-disconnect", /Account: owner@gmail\.example/],
    ] as const) {
      seen.length = 0
      resetMock()
      installFetchMock()
      mock.googleStatus = status
      const view = renderCard("en")
      const button = await screen.findByTestId(actionTestId)
      const { overlay } = headerBlock()
      assertConfined(overlay, [button, screen.getByText(extraText)])
      expect(copyIsland()).toEqual([{
        island: "openchat-google-connect-header-copy",
        props: { titleText: EN_TITLE, descriptionText: EN_DESCRIPTION, seat: 128 },
      }])
      view.unmount()
    }
  })

  it("keeps the overlay confined while connectingStatus spinner and role=status are visible", async () => {
    const user = userEvent.setup()
    const assign = stubLocationAssign()
    mock.googleStatus = DISCONNECTED
    let release!: () => void
    mock.googleLoginHold = new Promise<void>((resolve) => { release = resolve })
    renderCard("en")
    const connect = await screen.findByTestId("apps-google-connect")

    await user.click(connect)
    await waitFor(() => expect(card()).toHaveAttribute("aria-busy", "true"))
    const { overlay } = headerBlock()
    const status = within(card()).getByRole("status")
    expect(status).toHaveTextContent("Connecting…")
    expect(status.querySelector('[aria-hidden="true"]')).toHaveClass("loading", "loading-spinner")
    assertConfined(overlay, [status, connect])
    expect(document.activeElement).toBe(connect)
    expect(connect).toHaveAttribute("aria-disabled", "true")
    expect(copyIsland()).toEqual([{
      island: "openchat-google-connect-header-copy",
      props: { titleText: EN_TITLE, descriptionText: EN_DESCRIPTION, seat: 128 },
    }])
    expect(JSON.stringify(copyIsland()[0]!.props)).not.toContain("accounts.google.com")

    release()
    await waitFor(() => expect(assign).toHaveBeenCalledWith(mock.googleLoginUrl))
  })

  it("keeps the overlay confined while connecting from needs_auth", async () => {
    const user = userEvent.setup()
    const assign = stubLocationAssign()
    mock.googleStatus = NEEDS_AUTH
    let release!: () => void
    mock.googleLoginHold = new Promise<void>((resolve) => { release = resolve })
    renderCard("en")
    const reconnect = await screen.findByTestId("apps-google-reconnect")

    await user.click(reconnect)
    await waitFor(() => expect(card()).toHaveAttribute("aria-busy", "true"))
    const { overlay } = headerBlock()
    const status = within(card()).getByRole("status")
    assertConfined(overlay, [status, reconnect, screen.getByText(/Reconnect needed\./)])
    expect(document.activeElement).toBe(reconnect)

    release()
    await waitFor(() => expect(assign).toHaveBeenCalledWith(mock.googleLoginUrl))
  })

  it("keeps the overlay confined on load error and loading-retry states", async () => {
    const user = userEvent.setup()
    mock.googleStatusFailure = mockError(502, "unavailable")
    renderCard("en")
    const error = await screen.findByRole("alert")
    const retry = screen.getByRole("button", { name: "Retry" })
    const { overlay } = headerBlock()
    assertConfined(overlay, [error, retry])

    mock.googleStatusFailure = null
    mock.googleStatus = DISCONNECTED
    let release!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => { release = resolve })
    await user.click(retry)
    const loading = within(card()).getByRole("status")
    expect(loading).toHaveTextContent("Loading Google status…")
    headerBlock()
    assertConfined(overlay, [loading])

    release()
    expect(await screen.findByTestId("apps-google-connect")).toBeInTheDocument()
    headerBlock()
  })

  it("keeps the disconnect dialog, notice and focus lifecycle outside the overlay", async () => {
    const user = userEvent.setup()
    mock.googleStatus = CONNECTED
    renderCard("en")
    const disconnect = await screen.findByTestId("apps-google-disconnect")
    const { overlay } = headerBlock()
    assertConfined(overlay, [disconnect, screen.getByText(/Account: owner@gmail\.example/)])

    await user.click(disconnect)
    const dialog = await screen.findByRole("alertdialog")
    expect(card().contains(dialog)).toBe(true)
    assertConfined(overlay, [dialog])
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }))

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(document.activeElement).toBe(disconnect)

    await user.click(disconnect)
    await user.click(within(await screen.findByRole("alertdialog"))
      .getByTestId("apps-google-disconnect-confirm"))
    expect(await screen.findByTestId("apps-google-connect")).toBeInTheDocument()
    const notice = screen.getByTestId("apps-google-notice")
    assertConfined(headerBlock().overlay, [notice, screen.getByTestId("apps-google-connect")])
    expect(copyIsland()).toHaveLength(1)
  })

  it("mounts no island before first settle or when the card is unsupported", async () => {
    mock.googleStatus = DISCONNECTED
    let release!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => { release = resolve })
    const view = renderCard("en")
    expect(screen.queryByTestId("apps-google-card")).toBeNull()
    expect(copyIsland()).toEqual([])
    release()
    await screen.findByTestId("apps-google-connect")
    expect(copyIsland()).toHaveLength(1)

    view.unmount()
    seen.length = 0
    mock.googleStatus = null
    const statusCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input) === "/api/auth/google/status",
    ).length
    renderCard("en")
    await waitFor(() => expect(
      fetchMock.mock.calls.filter(([input]) => String(input) === "/api/auth/google/status"),
    ).toHaveLength(statusCalls + 1))
    expect(screen.queryByTestId("apps-google-card")).toBeNull()
    expect(copyIsland()).toEqual([])
  })

  it("keeps the gone-settle fallback focus host-owned", async () => {
    const user = userEvent.setup()
    mock.googleStatus = CONNECTED
    mock.googleDisconnectFailure = mockError(501, "unsupported")
    const fallback = document.createElement("h1")
    fallback.tabIndex = -1
    document.body.appendChild(fallback)
    const fallbackFocusRef = { current: fallback } as RefObject<HTMLHeadingElement | null>
    renderCard("en", fallbackFocusRef)
    await user.click(await screen.findByTestId("apps-google-disconnect"))
    await user.click(within(await screen.findByRole("alertdialog"))
      .getByTestId("apps-google-disconnect-confirm"))

    await waitFor(() => expect(screen.queryByTestId("apps-google-card")).toBeNull())
    expect(copyIsland()).toHaveLength(1)
    expect(document.activeElement).toBe(fallback)
    fallback.remove()
  })
})
