import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import { GoogleConnectCard } from "../src/apps/GoogleConnectCard"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"
import {
  fetchMock,
  fillValidForm,
  installFetchMock,
  mock,
  mockError,
  openAddDialog,
  renderAppsPage,
  resetMock,
  serverRowData,
} from "./apps-mock"

vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island }: { island: string }) => (
    <div data-testid="rune-surface" data-rune-island={island} />
  ),
}))

const CONNECTED: GoogleStatus = {
  state: "connected",
  account: "owner@gmail.example",
  scopes: ["gmail.modify", "calendar.events"],
}
const NOT_CONFIGURED: GoogleStatus = { state: "not_configured", account: null, scopes: [] }

function stubSetupGuideLayout(width: number) {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  )
}

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("Google setup guide (#288)", () => {
  it("mounts the empty polite announcement before the initial status request settles", async () => {
    let release!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      release = resolve
    })
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()

    const announcement = await screen.findByTestId("apps-google-recheck-status")
    expect(announcement).toHaveAttribute("role", "status")
    expect(announcement).toHaveAttribute("aria-live", "polite")
    expect(announcement).toBeEmptyDOMElement()

    release()
    await screen.findByTestId("apps-google-recheck")
  })

  it("passes German setup copy and the host origin through the accessible DOM", async () => {
    mock.googleStatus = NOT_CONFIGURED
    stubSetupGuideLayout(710)
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="de">
          <GoogleConnectCard onChanged={() => {}} />
        </I18nProvider>
      </ThemeProvider>,
    )
    const recheck = await screen.findByTestId("apps-google-recheck")
    const setup = screen.getByTestId("apps-google-setup-copy")
    const origin = window.location.origin

    expect(setup).toHaveTextContent(
      "Gmail und Kalender gehören zu dieser Instanz, aber die Google-Verbindung wurde von einem Administrator noch nicht eingerichtet.",
    )
    expect(
      within(setup).getByRole("heading", { name: "Google einrichten (Admin, auf dem Host)" }),
    ).toBeVisible()
    const steps = within(setup).getAllByRole("listitem")
    expect(steps).toHaveLength(4)
    expect(within(setup).getByRole("list")).toHaveClass("break-words")
    expect(steps[2]).toHaveTextContent(origin)
    expect(steps[3]).toHaveTextContent(origin)
    expect(setup).toHaveTextContent(`${origin}/api/auth/google/callback`)
    expect(await within(setup).findByTestId("rune-surface")).toHaveAttribute(
      "data-rune-island",
      "openchat-google-setup-guide",
    )
    expect(recheck).toHaveAccessibleName("Erneut prüfen")
  })

  it("keeps the German DOM guide visible and omits Rune when the narrow seat exceeds its cap", async () => {
    stubSetupGuideLayout(262)
    mock.googleStatus = NOT_CONFIGURED
    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="de">
          <GoogleConnectCard onChanged={() => {}} />
        </I18nProvider>
      </ThemeProvider>,
    )
    await screen.findByTestId("apps-google-recheck")
    const setup = screen.getByTestId("apps-google-setup-copy")
    expect(setup).not.toHaveClass("relative")
    expect(
      within(setup).getByRole("heading", { name: "Google einrichten (Admin, auf dem Host)" }),
    ).toBeVisible()
    expect(within(setup).getAllByRole("listitem")).toHaveLength(4)
    expect(setup.querySelector('[data-rune-island="openchat-google-setup-guide"]')).toBeNull()
  })

  it("keeps Check again focusable, announces recheck, and restores heading focus on a changed status", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    const calls = () =>
      fetchMock.mock.calls.filter(([input]) =>
        String(input).includes("/api/auth/google/status"),
      ).length
    const initialCalls = calls()

    let release!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      release = resolve
    })
    await user.click(recheck)
    await waitFor(() => expect(recheck).toHaveAttribute("aria-disabled", "true"))
    expect(recheck).not.toBeDisabled()
    expect(document.activeElement).toBe(recheck)
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "true")
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Loading Google status…",
    )
    await waitFor(() => expect(calls()).toBe(initialCalls + 1))

    await user.click(recheck)
    expect(calls()).toBe(initialCalls + 1)
    mock.googleStatus = CONNECTED
    release()

    await screen.findByTestId("apps-google-disconnect")
    expect(screen.queryByTestId("apps-google-recheck")).toBeNull()
    expect(document.activeElement).toBe(
      screen.getByTestId("apps-google-card").querySelector("#apps-google-heading"),
    )
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Google is connected.",
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
    expect(calls()).toBe(initialCalls + 1)
  })

  it("announces when Check again confirms Google is still not configured", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")

    await user.click(recheck)
    await waitFor(() =>
      expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
        "Google setup is still not configured.",
      ),
    )
    expect(recheck).toHaveFocus()
  })

  it("announces one final transient failure without a duplicate alert", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    mock.googleStatusFailure = mockError(502, "unavailable")

    await user.click(recheck)

    const announcement = await screen.findByTestId("apps-google-recheck-status")
    await waitFor(() => expect(announcement).toHaveTextContent("Google status could not be checked."))
    expect(screen.getAllByTestId("apps-google-recheck-status")).toHaveLength(1)
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByText("Google status could not be loaded.")).toBeNull()
  })

  it.each([
    [501, "unsupported"],
    [403, "forbidden"],
  ] as const)("keeps the final unavailable announcement after status %i hides the card", async (code, error) => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    mock.googleStatusFailure = mockError(code, error)

    await user.click(recheck)

    await waitFor(() => expect(screen.queryByTestId("apps-google-card")).toBeNull())
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Google status is no longer available.",
    )
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("clears the settled Check again result when an Apps server action starts", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    mock.fixture.servers = [
      serverRowData({ name: "filesystem", title: "Filesystem", status: "failed" }),
    ]
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")

    await user.click(recheck)
    expect(await screen.findByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Google setup is still not configured.",
    )

    await user.click(await screen.findByRole("button", { name: "Connect Filesystem" }))
    await waitFor(() =>
      expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement(),
    )
  })

  it("clears the settled result when Create or Test starts", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    await user.click(recheck)
    await screen.findByText("Google setup is still not configured.")

    await openAddDialog(user)
    await fillValidForm(user, { name: "docs-mcp" })
    let releaseCreate!: () => void
    mock.createHold = new Promise<void>((resolve) => {
      releaseCreate = resolve
    })
    await user.click(screen.getByTestId("apps-add-submit"))
    await waitFor(() => expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement())
    releaseCreate()
    const test = await screen.findByTestId("apps-add-test")

    let releaseRecheck!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      releaseRecheck = resolve
    })
    await user.click(recheck)
    await screen.findByText("Loading Google status…")
    let releaseTest!: () => void
    mock.testHold = new Promise<void>((resolve) => {
      releaseTest = resolve
    })
    await user.click(test)
    await waitFor(() => expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement())
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
    mock.googleStatus = CONNECTED
    await act(async () => {
      releaseRecheck()
      await Promise.resolve()
    })
    expect(screen.getByTestId("apps-google-recheck")).toBeInTheDocument()
    expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
    releaseTest()
  })

  it("does not publish an in-flight recheck after Create resets it", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    let releaseRecheck!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      releaseRecheck = resolve
    })
    await user.click(recheck)
    await waitFor(() =>
      expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
        "Loading Google status…",
      ),
    )

    await openAddDialog(user)
    await fillValidForm(user, { name: "docs-mcp" })
    await user.click(screen.getByTestId("apps-add-submit"))
    await waitFor(() =>
      expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement(),
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
    mock.googleStatus = {
      state: "connected",
      account: "owner@example.com",
      scopes: [],
    }
    await act(async () => {
      releaseRecheck()
      await Promise.resolve()
    })

    expect(screen.getByTestId("apps-google-recheck")).toBeInTheDocument()
    expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
  })

  it("clears the settled result as Delete begins", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    mock.fixture.servers = [serverRowData({ name: "mine", managedBy: "api" })]
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    await user.click(recheck)
    await screen.findByText("Google setup is still not configured.")

    await user.click(await screen.findByRole("button", { name: "Remove mine" }))
    let releaseDelete!: () => void
    mock.deleteHold = new Promise<void>((resolve) => {
      releaseDelete = resolve
    })
    await user.click(await screen.findByTestId("apps-remove-confirm"))
    await waitFor(() => expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement())
    releaseDelete()
    await waitFor(() => expect(screen.queryByText("mine")).toBeNull())
  })

  it("restores Recheck focus to Retry when a status refresh fails", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    mock.googleStatusFailure = mockError(502, "unavailable")

    await user.click(recheck)
    expect(await screen.findByRole("button", { name: "Retry" })).toHaveFocus()
  })

  it("restores displaced focus to the Google heading when Retry recovers after Check again fails", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    mock.googleStatusFailure = mockError(502, "unavailable")

    await user.click(recheck)
    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(retry).toHaveFocus()

    mock.googleStatusFailure = null
    await user.click(retry)
    await screen.findByTestId("apps-google-recheck")
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByTestId("apps-google-card").querySelector("#apps-google-heading"),
      ),
    )
  })

  it("does not restore Recheck focus after the user moves it elsewhere", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")
    const elsewhere = document.createElement("button")
    elsewhere.textContent = "Elsewhere"
    document.body.append(elsewhere)
    const release = { current: null as (() => void) | null }

    try {
      mock.googleStatusHold = new Promise<void>((resolve) => {
        release.current = resolve
      })
      mock.googleStatus = CONNECTED
      await user.click(recheck)
      await waitFor(() => expect(recheck).toHaveAttribute("aria-disabled", "true"))
      elsewhere.focus()
      release.current?.()

      await screen.findByTestId("apps-google-disconnect")
      expect(document.activeElement).toBe(elsewhere)
    } finally {
      release.current?.()
      elsewhere.remove()
    }
  })

})
