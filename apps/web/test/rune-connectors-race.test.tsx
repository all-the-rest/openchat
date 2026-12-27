import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppsResponse, GoogleStatus } from "@openchat/contracts"
import { ApiError } from "../src/api/transport"
import { RuneConnectorsPage } from "../src/pages/RuneConnectorsPage"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  api: { apps: vi.fn(), googleStatus: vi.fn() },
  props: null as Record<string, unknown> | null,
  onChange: null as ((event: unknown) => void) | null,
}))

vi.mock("../src/api/client", () => ({ api: mocks.api }))
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    props,
    onChange,
  }: {
    props: Record<string, unknown>
    onChange(event: unknown): void
  }) => {
    mocks.props = props
    mocks.onChange = onChange
    const servers = Array.isArray(props.servers) ? props.servers : []
    const hasGoogleSidecar = servers.some(
      (server) =>
        typeof server === "object" &&
        server !== null &&
        "name" in server &&
        (server.name === "openchat-gmail" || server.name === "openchat-calendar"),
    )
    return (
      <div data-testid="rune-surface">
        {props.status === "error" ? (
          <button
            type="button"
            data-testid="connectors-retry"
            onClick={() => onChange({ action: "retry", payload: {} })}
          >
            Retry
          </button>
        ) : null}
        {servers.map((server, index) => {
          if (typeof server !== "object" || server === null || !("name" in server)) return null
          const googleState = props.googleState
          return (
            <div key={index} data-testid="connector-row">
              {googleState === "connected"
                ? "Connected"
                : googleState === null
                  ? "Unknown status"
                  : "Needs auth"}
            </div>
          )
        })}
        {props.googleRetryAvailable === true && hasGoogleSidecar ? (
          <button
            type="button"
            data-testid="rune-google-retry"
            onClick={() => onChange({ action: "retry-google", payload: {} })}
          >
            {props.googleRefreshAvailable === true
              ? "Refresh Google status"
              : "Retry Google status"}
          </button>
        ) : null}
      </div>
    )
  },
}))

function renderPage() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <RuneConnectorsPage />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  mocks.props = null
  mocks.onChange = null
  mocks.api.apps.mockReset().mockResolvedValue({
    available: true,
    servers: [{ name: "openchat-gmail", title: "Gmail", status: "connected" }],
    skills: [],
  })
  mocks.api.googleStatus.mockReset().mockResolvedValue({
    state: "disconnected",
    account: null,
    scopes: [],
  })
})

describe("Rune Connectors Google status request ordering", () => {
  it("announces settlement and keeps the focused retry stable through a request", async () => {
    const user = userEvent.setup()
    let resolveRetry!: (status: GoogleStatus) => void
    const pendingRetry = new Promise<GoogleStatus>((resolve) => {
      resolveRetry = resolve
    })
    mocks.api.googleStatus
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(pendingRetry)
      .mockRejectedValueOnce(new Error("offline"))
    renderPage()

    const announcement = screen.getByTestId("rune-connectors-google-announcement")
    expect(announcement).toHaveAttribute("role", "status")
    expect(announcement).toHaveAttribute("aria-live", "polite")
    await waitFor(() => expect(announcement).toHaveTextContent("Google status could not be loaded."))
    expect(mocks.props?.googleRetryAvailable).toBe(true)
    const retry = screen.getByTestId("rune-google-retry")

    await user.click(retry)
    expect(retry).toHaveFocus()
    expect(announcement).toHaveTextContent("Checking Google status…")
    expect(announcement).toHaveAttribute("aria-busy", "true")
    await user.click(retry)
    expect(mocks.api.googleStatus).toHaveBeenCalledTimes(2)
    expect(retry).toHaveFocus()

    await act(async () => {
      resolveRetry({ state: "disconnected", account: null, scopes: [] })
      await pendingRetry
    })
    expect(announcement).toHaveTextContent("Google status: Not connected.")
    expect(announcement).toHaveAttribute("aria-busy", "false")
    expect(retry).toBeInTheDocument()
    expect(retry).toHaveTextContent("Refresh Google status")
    expect(retry).toHaveFocus()
    await user.click(retry)
    await waitFor(() => expect(mocks.props?.googleStatus).toBe("error"))
    expect(retry).toHaveTextContent("Retry Google status")
    expect(retry).toHaveFocus()
    expect(mocks.api.googleStatus).toHaveBeenCalledTimes(3)
  })

  it("reports an initial Google failure and lets the host retry Google status", async () => {
    mocks.api.googleStatus
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ state: "connected", account: "owner@example.com", scopes: [] })
    renderPage()

    await waitFor(() => expect(mocks.props?.googleStatus).toBe("error"))
    expect(mocks.props?.googleState).toBeNull()
    expect(mocks.props?.googleRetryAvailable).toBe(true)
    expect(screen.getByTestId("rune-google-retry")).toBeInTheDocument()
    expect(screen.getByTestId("rune-connectors-google-announcement")).toHaveTextContent(
      "Google status could not be loaded. Retry is available.",
    )
    await act(async () => {
      mocks.onChange?.({ action: "retry-google", payload: {} })
    })
    await waitFor(() => expect(mocks.props?.googleStatus).toBe("ready"))
    expect(mocks.props?.googleState).toBe("connected")
    expect(screen.getByTestId("rune-connectors-google-announcement")).toHaveTextContent(
      "Google status: Connected.",
    )
    expect(mocks.api.googleStatus).toHaveBeenCalledTimes(2)
  })

  it("preserves the settled Rune Google state after a retry failure", async () => {
    mocks.api.googleStatus
      .mockResolvedValueOnce({ state: "connected", account: "owner@example.com", scopes: [] })
      .mockRejectedValueOnce(new Error("offline"))
    renderPage()
    await waitFor(() => expect(mocks.props?.googleState).toBe("connected"))

    await act(async () => {
      mocks.onChange?.({ action: "retry", payload: {} })
    })
    await waitFor(() => expect(mocks.props?.googleStatus).toBe("error"))
    expect(mocks.props?.googleState).toBe("connected")
    expect(mocks.props?.googleRetryAvailable).toBe(true)
    expect(screen.getByTestId("rune-connectors-google-announcement")).toHaveTextContent(
      "Google status could not be loaded. Retry is available.",
    )
  })

  it("does not offer Google Retry after a successful initial status", async () => {
    mocks.api.googleStatus.mockResolvedValueOnce({
      state: "not_configured",
      account: null,
      scopes: [],
    })
    renderPage()

    await waitFor(() => expect(mocks.props?.googleStatus).toBe("ready"))
    expect(mocks.props?.googleRetryAvailable).toBe(false)
    expect(screen.queryByTestId("rune-google-retry")).not.toBeInTheDocument()
  })

  it("ignores an older initial response after the retry has settled", async () => {
    let resolveInitial!: (status: GoogleStatus) => void
    const initial = new Promise<GoogleStatus>((resolve) => {
      resolveInitial = resolve
    })
    mocks.api.googleStatus
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce({ state: "disconnected", account: null, scopes: [] })
    renderPage()
    await waitFor(() => expect(mocks.api.googleStatus).toHaveBeenCalledTimes(1))

    await act(async () => {
      mocks.onChange?.({ action: "retry", payload: {} })
    })
    await waitFor(() => expect(mocks.props?.googleState).toBe("disconnected"))

    await act(async () => {
      resolveInitial({ state: "connected", account: "owner@example.com", scopes: [] })
      await initial
    })
    expect(mocks.props?.googleState).toBe("disconnected")
  })

  it("ignores a Google status response after the page unmounts", async () => {
    let resolveInitial!: (status: GoogleStatus) => void
    const initial = new Promise<GoogleStatus>((resolve) => {
      resolveInitial = resolve
    })
    mocks.api.googleStatus.mockReturnValueOnce(initial)
    const page = renderPage()
    await waitFor(() => expect(mocks.api.googleStatus).toHaveBeenCalledTimes(1))
    page.unmount()

    await act(async () => {
      resolveInitial({ state: "connected", account: "owner@example.com", scopes: [] })
      await initial
    })
    expect(mocks.props?.googleState).toBeNull()
  })

  it.each([
    [403, "forbidden", "Google status is available only to administrators."],
    [501, "unsupported", "This host does not support Google status."],
  ])("does not offer retry for terminal status %i", async (status, code, message) => {
    mocks.api.googleStatus.mockRejectedValueOnce(new ApiError(status, code, code))
    renderPage()

    await waitFor(() => expect(mocks.props?.googleStatus).toBe(code))
    expect(mocks.props?.googleState).toBeNull()
    expect(mocks.props?.googleRetryAvailable).toBe(false)
    expect(screen.getByTestId("rune-connectors-google-announcement")).toHaveTextContent(message)
    expect(screen.getByTestId("connector-row")).toHaveTextContent("Unknown status")
    expect(screen.queryByTestId("rune-google-retry")).not.toBeInTheDocument()
    expect(mocks.api.googleStatus).toHaveBeenCalledTimes(1)
  })

  it("parks apps Retry during loading and restores focus after either settle", async () => {
    const user = userEvent.setup()
    let rejectRetry!: (error: Error) => void
    let resolveRetry!: (value: AppsResponse) => void

    mocks.api.apps
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(new Promise((_, reject) => { rejectRetry = reject }))
    renderPage()
    const retry = await screen.findByTestId("connectors-retry")
    await user.click(retry)
    const parkedStatus = screen.getByTestId("connectors-status")
    expect(parkedStatus).toHaveFocus()
    await act(async () => rejectRetry(new Error("offline")))
    expect(await screen.findByTestId("connectors-retry")).toHaveFocus()

    mocks.api.apps.mockReturnValueOnce(new Promise((resolve) => { resolveRetry = resolve }))
    const secondRetry = screen.getByTestId("connectors-retry")
    secondRetry.focus()
    await user.keyboard("{Enter}")
    expect(parkedStatus).toHaveFocus()
    await act(async () => resolveRetry({
      available: true,
      servers: [{ name: "openchat-gmail", title: "Gmail", status: "connected" }],
      skills: [],
    }))
    expect(await screen.findByTestId("connector-row")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Connectors" })).toHaveFocus()
  })
})
