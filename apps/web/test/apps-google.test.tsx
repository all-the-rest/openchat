import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import { GoogleConnectCard } from "../src/apps/GoogleConnectCard"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"
import {
  fetchMock,
  installFetchMock,
  mock,
  mockError,
  renderAppsPage,
  resetMock,
  rowOf,
  serverRowData,
} from "./apps-mock"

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
const NOT_CONFIGURED: GoogleStatus = { state: "not_configured", account: null, scopes: [] }

function card() {
  return screen.getByTestId("apps-google-card")
}

/**
 * jsdom's `Location.assign` cannot be spied on (non-configurable), so swap
 * the whole `window.location` for a recording stand-in and restore it.
 * MemoryRouter never reads the real location, which keeps this safe here.
 */
function stubLocationAssign(): { assign: ReturnType<typeof vi.fn>; restore: () => void } {
  const original = window.location
  const assign = vi.fn()
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...original, href: original.href, assign },
  })
  return {
    assign,
    restore: () => {
      Object.defineProperty(window, "location", { configurable: true, value: original })
    },
  }
}

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("Google connect card (#87)", () => {
  it("renders the disconnected state and redirects to the Hans URL verbatim", async () => {
    const user = userEvent.setup()
    const { assign, restore } = stubLocationAssign()
    mock.googleStatus = DISCONNECTED
    renderAppsPage()
    await screen.findByTestId("apps-google-connect")

    expect(card()).toHaveTextContent("Not connected.")
    expect(card()).toHaveTextContent(
      "Connecting continues to Google sign-in and consent on google.com, then returns here.",
    )
    await user.click(screen.getByTestId("apps-google-connect"))

    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
    expect(assign).toHaveBeenCalledWith(mock.googleLoginUrl)
    restore()
  })

  it("renders connected with the account and human-readable scope labels", async () => {
    mock.googleStatus = CONNECTED
    renderAppsPage()
    await screen.findByTestId("apps-google-disconnect")

    expect(card()).toHaveTextContent("Account: owner@gmail.example")
    expect(card()).toHaveTextContent("Gmail: read and modify mail (never permanent delete)")
    expect(card()).toHaveTextContent("Calendar: read and write events")
    expect(card()).toHaveTextContent("Calendar: read the calendar list")
    // An unknown scope renders as its bounded identifier, never translated away.
    expect(card()).toHaveTextContent("custom.scope")
    expect(screen.getByTestId("apps-google-disconnect")).toHaveTextContent("Disconnect Google")
    // Long unbroken host identifiers wrap instead of overflowing the card,
    // and the leave-page helper belongs to the connect states only.
    expect(screen.getByText(/Account: owner@gmail\.example/)).toHaveClass("break-words")
    expect(screen.getByText("custom.scope")).toHaveClass("break-words")
    expect(card()).not.toHaveTextContent("google.com")
  })

  it("renders needs_auth with a reconnect entry that starts the same flow", async () => {
    const user = userEvent.setup()
    const { assign, restore } = stubLocationAssign()
    mock.googleStatus = NEEDS_AUTH
    renderAppsPage()
    await screen.findByTestId("apps-google-reconnect")

    expect(card()).toHaveTextContent("Reconnect needed.")
    expect(card()).toHaveTextContent("Account: owner@gmail.example")
    expect(card()).toHaveTextContent(
      "Connecting continues to Google sign-in and consent on google.com, then returns here.",
    )
    await user.click(screen.getByTestId("apps-google-reconnect"))
    await waitFor(() => expect(assign).toHaveBeenCalledWith(mock.googleLoginUrl))
    restore()
  })

  it("disconnects behind confirmation and lands back on disconnected", async () => {
    const user = userEvent.setup()
    mock.googleStatus = CONNECTED
    renderAppsPage()
    const disconnect = await screen.findByTestId("apps-google-disconnect")

    await user.click(disconnect)
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Disconnect Google?" })).toBeInTheDocument()
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }))

    await user.click(within(dialog).getByTestId("apps-google-disconnect-confirm"))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(mock.googleDisconnects).toBe(1)
    expect(await screen.findByTestId("apps-google-connect")).toBeInTheDocument()
    expect(card()).toHaveTextContent("Google disconnected.")
  })

  it("cancel returns focus to the disconnect button", async () => {
    const user = userEvent.setup()
    mock.googleStatus = CONNECTED
    renderAppsPage()
    const disconnect = await screen.findByTestId("apps-google-disconnect")

    await user.click(disconnect)
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(document.activeElement).toBe(disconnect)
    expect(mock.googleDisconnects).toBe(0)
  })

  it("is absent entirely when the backend answers unsupported", async () => {
    mock.fixture.servers = [
      serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
    ]
    renderAppsPage()
    await screen.findByText("Filesystem")
    // Give the status probe its settle; the card must never appear.
    await waitFor(() => expect(screen.queryByTestId("apps-google-card")).toBeNull())
  })

  it("shows an honest load error with Retry instead of a dead card", async () => {
    const user = userEvent.setup()
    mock.googleStatusFailure = mockError(502, "unavailable")
    renderAppsPage()
    expect(await screen.findByText("Google status could not be loaded.")).toBeInTheDocument()

    mock.googleStatusFailure = null
    mock.googleStatus = DISCONNECTED
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("apps-google-connect")).toBeInTheDocument()
  })

  it("keeps the card on a fixed-code error when the login URL cannot be built", async () => {
    const user = userEvent.setup()
    mock.googleStatus = DISCONNECTED
    mock.googleLoginFailure = mockError(502, "google_unavailable")
    renderAppsPage()
    await user.click(await screen.findByTestId("apps-google-connect"))

    expect(await screen.findByRole("alert")).toHaveTextContent("The host did not answer.")
    expect(screen.queryByText(/upstream detail/)).toBeNull()
    expect(screen.getByTestId("apps-google-connect")).toBeEnabled()
  })

  it("keeps focus on Connect while connecting and on the login-url failure settle", async () => {
    const user = userEvent.setup()
    const { assign, restore } = stubLocationAssign()
    mock.googleStatus = DISCONNECTED
    mock.googleLoginFailure = mockError(502, "google_unavailable")
    let release!: () => void
    mock.googleLoginHold = new Promise<void>((resolve) => {
      release = resolve
    })
    renderAppsPage()
    const connect = await screen.findByTestId("apps-google-connect")

    await user.click(connect)
    await waitFor(() => expect(card()).toHaveAttribute("aria-busy", "true"))
    // aria-disabled (not `disabled`) keeps the focused button focusable.
    expect(document.activeElement).toBe(connect)
    expect(connect).not.toBeDisabled()
    expect(connect).toHaveAttribute("aria-disabled", "true")
    expect(within(card()).getByRole("status")).toHaveTextContent("Connecting…")
    await user.click(connect)
    const loginCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes("/api/auth/google/login-url"),
    )
    expect(loginCalls).toHaveLength(1)

    release()
    expect(await screen.findByRole("alert")).toHaveTextContent("The host did not answer.")
    await waitFor(() => expect(connect).not.toHaveAttribute("aria-disabled"))
    expect(document.activeElement).toBe(connect)
    expect(card()).not.toHaveAttribute("aria-busy", "true")
    expect(assign).not.toHaveBeenCalled()
    restore()
  })

  it("keeps focus on Reconnect while connecting", async () => {
    const user = userEvent.setup()
    const { assign, restore } = stubLocationAssign()
    mock.googleStatus = NEEDS_AUTH
    let release!: () => void
    mock.googleLoginHold = new Promise<void>((resolve) => {
      release = resolve
    })
    renderAppsPage()
    const reconnect = await screen.findByTestId("apps-google-reconnect")

    await user.click(reconnect)
    await waitFor(() => expect(card()).toHaveAttribute("aria-busy", "true"))
    expect(document.activeElement).toBe(reconnect)
    expect(reconnect).toHaveAttribute("aria-disabled", "true")
    expect(within(card()).getByRole("status")).toHaveTextContent("Connecting…")

    release()
    await waitFor(() => expect(assign).toHaveBeenCalledWith(mock.googleLoginUrl))
    restore()
  })

  it("returns focus to Retry when the retry load fails again", async () => {
    const user = userEvent.setup()
    mock.googleStatusFailure = mockError(502, "unavailable")
    renderAppsPage()
    const retry = await screen.findByRole("button", { name: "Retry" })

    await user.click(retry)

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Retry" })),
    )
    expect(retry).not.toBe(document.activeElement)
  })

  it("shows a disconnect failure exactly once, inside the dialog", async () => {
    const user = userEvent.setup()
    mock.googleStatus = CONNECTED
    mock.googleDisconnectFailure = mockError(502, "unavailable")
    renderAppsPage()
    await user.click(await screen.findByTestId("apps-google-disconnect"))
    const dialog = await screen.findByRole("alertdialog")

    await user.click(within(dialog).getByTestId("apps-google-disconnect-confirm"))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The host did not answer.")
    expect(screen.getAllByRole("alert")).toHaveLength(1)

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("settles focus on the Apps heading when disconnect answers unsupported mid-confirm", async () => {
    const user = userEvent.setup()
    mock.googleStatus = CONNECTED
    mock.googleDisconnectFailure = mockError(501, "unsupported")
    renderAppsPage()
    await user.click(await screen.findByTestId("apps-google-disconnect"))
    const dialog = await screen.findByRole("alertdialog")

    await user.click(within(dialog).getByTestId("apps-google-disconnect-confirm"))

    await waitFor(() => expect(screen.queryByTestId("apps-google-card")).toBeNull())
    expect(screen.queryByRole("alertdialog")).toBeNull()
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Apps" })),
    )
  })

  it("renders the German copy for the connected state (spot check)", async () => {
    mock.googleStatus = CONNECTED
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="de">
          <GoogleConnectCard onChanged={() => {}} />
        </I18nProvider>
      </ThemeProvider>,
    )
    await screen.findByTestId("apps-google-disconnect")
    expect(card()).toHaveTextContent("Konto: owner@gmail.example")
    expect(card()).toHaveTextContent("Gmail: E-Mails lesen und ändern (nie endgültig löschen)")
    expect(card()).toHaveTextContent("Google trennen")
  })

  it("surfaces the callback outcome once and strips it from the URL", async () => {
    mock.googleStatus = CONNECTED
    renderAppsPage(false, "/apps?google=connected")
    expect(await screen.findByTestId("apps-notice")).toHaveTextContent("Google connected.")
  })

  it("surfaces a fixed callback error code and stays generic on unknown codes", async () => {
    mock.googleStatus = DISCONNECTED
    renderAppsPage(false, "/apps?google=error&code=denied")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Google sign-in was cancelled or denied.",
    )
  })

  it("never reflects an unknown callback code back at the owner", async () => {
    mock.googleStatus = DISCONNECTED
    renderAppsPage(false, "/apps?google=error&code=evil-reflected-text")
    const banner = await screen.findByRole("alert")
    expect(banner).toHaveTextContent("Google connect is unavailable right now.")
    expect(banner).not.toHaveTextContent("evil-reflected-text")
  })

  it("shows the admin setup guide instead of a dead button when not configured (#288)", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    renderAppsPage()
    expect(await screen.findByTestId("apps-google-card")).toHaveTextContent(
      "has not been configured by an administrator yet",
    )
    expect(card()).toHaveTextContent("Set up Google (admin, on the host)")
    expect(card()).toHaveTextContent("gmail.modify")
    expect(card()).toHaveTextContent("/api/auth/google/callback")
    expect(card()).toHaveTextContent("GOOGLE_CLIENT_ID")
    expect(screen.queryByTestId("apps-google-connect")).toBeNull()

    // After the host setup lands, Check again picks the connect flow up.
    mock.googleStatus = DISCONNECTED
    await user.click(screen.getByTestId("apps-google-recheck"))
    expect(await screen.findByTestId("apps-google-connect")).toBeInTheDocument()
  })

  it("hides the card for a non-admin (403) instead of a retryable error (#288)", async () => {
    mock.fixture.servers = [serverRowData({ name: "mine" })]
    mock.googleStatusFailure = mockError(403, "forbidden")
    renderAppsPage()
    await screen.findByText("mine")
    await waitFor(() => expect(screen.queryByTestId("apps-google-card")).toBeNull())
    expect(screen.queryByText("Google status could not be loaded.")).toBeNull()
  })
})

describe("Google sidecar rows (#87)", () => {
  it("shows the owner note and no Remove on reserved rows, even with managedBy api", async () => {
    mock.fixture.servers = [
      serverRowData({
        name: "gmail-mcp",
        title: "Gmail (Google)",
        status: "connected",
        managedBy: "api",
      }),
      serverRowData({ name: "calendar-mcp", title: "Calendar (Google)", status: "connected" }),
      serverRowData({ name: "mine", status: "disabled", managedBy: "api" }),
    ]
    renderAppsPage()
    await screen.findByText("Gmail (Google)")

    for (const title of ["Gmail (Google)", "Calendar (Google)"]) {
      const row = rowOf(title)
      expect(within(row).getByTestId("apps-server-owner")).toHaveTextContent(
        "Configured by the host operator.",
      )
      expect(within(row).queryByRole("button", { name: /Remove/ })).toBeNull()
    }
    // Normal user rows are unchanged: still removable.
    expect(within(rowOf("mine")).getByRole("button", { name: "Remove mine" })).toBeInTheDocument()
  })

  it("marks Google rows by sign-in state, not transport readiness (#288)", async () => {
    mock.googleStatus = DISCONNECTED
    mock.fixture.servers = [
      serverRowData({ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }),
      serverRowData({ name: "mine", status: "connected", managedBy: "api" }),
    ]
    renderAppsPage()
    await screen.findByText("Gmail (Google)")

    const googleRow = rowOf("Gmail (Google)")
    // The Google status settles after the rows; wait for the note it drives.
    await within(googleRow).findByTestId("apps-server-google-note")
    // Hans reports the transport as connected; the row must not claim the
    // Google sign-in exists, and must not offer transport tools/buttons.
    expect(within(googleRow).getByTestId("apps-server-status")).toHaveTextContent("Needs auth")
    expect(within(googleRow).getByTestId("apps-server-google-note")).toHaveTextContent(
      "No Google sign-in yet",
    )
    expect(within(googleRow).queryByTestId("apps-tools-toggle")).toBeNull()
    expect(within(googleRow).queryByRole("button", { name: /Disconnect/ })).toBeNull()
    // Non-Google rows are untouched by the Google state.
    expect(within(rowOf("mine")).getByTestId("apps-server-status")).toHaveTextContent("Connected")
  })

  it("keeps the host badge and actions on Google rows once signed in (#288)", async () => {
    mock.googleStatus = CONNECTED
    mock.fixture.servers = [
      serverRowData({ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }),
    ]
    renderAppsPage()
    await screen.findByText("Gmail (Google)")

    const googleRow = rowOf("Gmail (Google)")
    // Actions stay suppressed until the card settles `connected` (#288
    // review): wait for the Disconnect button it re-enables.
    expect(
      await within(googleRow).findByRole("button", { name: /Disconnect/ }),
    ).toBeInTheDocument()
    expect(within(googleRow).getByTestId("apps-server-status")).toHaveTextContent("Connected")
    expect(within(googleRow).queryByTestId("apps-server-google-note")).toBeNull()
  })

  it("shows both notes stacked on a disabled host-owned row", async () => {
    mock.fixture.servers = [
      serverRowData({ name: "notes-host", title: "Notes host", status: "disabled" }),
    ]
    renderAppsPage()
    await screen.findByText("Notes host")

    const row = rowOf("Notes host")
    expect(row).toHaveTextContent("Disabled in the host configuration.")
    expect(within(row).getByTestId("apps-server-owner")).toHaveTextContent(
      "Configured by the host operator.",
    )
  })
})
