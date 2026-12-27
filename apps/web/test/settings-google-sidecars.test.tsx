import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { ApiError } from "../src/api/transport"
import { ConnectorsSettings } from "../src/settings/ConnectorsSettings"
import { SettingsLayout } from "../src/settings/SettingsLayout"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  apps: vi.fn(),
  googleStatus: vi.fn(),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

function wrapRoutes() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/settings/connectors"]}>
          <Routes>
            <Route path="/settings" element={<SettingsLayout />}>
              <Route path="connectors" element={<ConnectorsSettings />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function seedConnectedSidecar() {
  mocks.apps.mockResolvedValueOnce({
    available: true,
    servers: [{ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }],
    skills: [],
  })
}

beforeEach(() => {
  mocks.apps.mockReset()
  mocks.googleStatus.mockReset()
  mocks.googleStatus.mockResolvedValue({ state: "disconnected", account: null, scopes: [] })
})

afterEach(() => {
  window.localStorage.clear()
})

describe("Google sidecar status (#288)", () => {
  it("marks unsigned Google sidecars as needing auth, not Connected", async () => {
    mocks.apps.mockResolvedValueOnce({
      available: true,
      servers: [
        { name: "openchat-gmail", title: "Gmail (Google)", status: "connected" },
        { name: "docs", title: "Docs", status: "connected" },
      ],
      skills: [],
    })
    wrapRoutes()
    const rows = await screen.findAllByTestId("connector-row")
    expect(await screen.findByTestId("connector-google-note")).toHaveTextContent(
      "No Google sign-in yet",
    )
    expect(rows[0]).toHaveTextContent("Needs auth")
    expect(rows[0]).not.toHaveTextContent("Connected")
    expect(rows[1]).toHaveTextContent("Connected")
  })

  it("keeps the Google sidecar status unknown when the status request fails", async () => {
    seedConnectedSidecar()
    mocks.googleStatus.mockRejectedValueOnce(new Error("offline"))
    wrapRoutes()

    const row = await screen.findByTestId("connector-row")
    expect(row).toHaveTextContent("Unknown status")
    expect(row).not.toHaveTextContent("Connected")
  })

  it("announces Google status settlement and retries only the Google request", async () => {
    const user = userEvent.setup()
    seedConnectedSidecar()
    mocks.googleStatus
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ state: "connected", account: "owner@example.com", scopes: [] })
      .mockRejectedValueOnce(new Error("offline"))
    wrapRoutes()

    const announcement = await screen.findByTestId("connectors-google-announcement")
    expect(announcement).toHaveAttribute("role", "status")
    expect(announcement).toHaveAttribute("aria-live", "polite")
    const retry = await screen.findByTestId("connectors-google-retry")
    expect(retry).toHaveTextContent(
      "Retry Google status",
    )
    expect(announcement).toHaveTextContent(
      "Google status could not be loaded. Retry is available.",
    )
    expect(screen.getByTestId("connector-row")).toHaveTextContent("Unknown status")

    await user.click(retry)
    expect(await screen.findByTestId("connectors-google-announcement")).toHaveTextContent(
      "Google status: Connected.",
    )
    expect(screen.getByTestId("connector-row")).toHaveTextContent("Connected")
    expect(retry).toHaveTextContent("Refresh Google status")
    expect(retry).toHaveFocus()
    await user.click(retry)
    expect(await screen.findByTestId("connectors-google-announcement")).toHaveTextContent(
      "Google status could not be loaded. Retry is available.",
    )
    expect(retry).toHaveTextContent("Retry Google status")
    expect(retry).toHaveFocus()
    expect(mocks.googleStatus).toHaveBeenCalledTimes(3)
    expect(mocks.apps).toHaveBeenCalledTimes(1)
  })

  it("announces retry failure while preserving the last settled Google badge", async () => {
    const user = userEvent.setup()
    mocks.apps
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        available: true,
        servers: [{ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }],
        skills: [],
      })
    mocks.googleStatus
      .mockResolvedValueOnce({ state: "connected", account: "owner@example.com", scopes: [] })
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
    wrapRoutes()

    expect(await screen.findByText("Apps could not be loaded.")).toBeInTheDocument()
    await screen.findByTestId("connectors-google-announcement")
    await user.click(screen.getByTestId("connectors-retry"))
    const row = await screen.findByTestId("connector-row")
    expect(row).toHaveTextContent("Connected")
    const retry = screen.getByTestId("connectors-google-retry")
    await user.click(retry)

    expect(await screen.findByTestId("connectors-google-announcement")).toHaveTextContent(
      "Google status could not be loaded. Retry is available.",
    )
    expect(row).toHaveTextContent("Connected")
    expect(retry).toBeInTheDocument()
    expect(retry).toHaveFocus()
    expect(mocks.apps).toHaveBeenCalledTimes(2)
  })

  it("announces an async status result without moving focus", async () => {
    let resolveStatus!: (value: {
      state: "connected"
      account: string
      scopes: string[]
    }) => void
    const pending = new Promise<{
      state: "connected"
      account: string
      scopes: string[]
    }>((resolve) => {
      resolveStatus = resolve
    })
    seedConnectedSidecar()
    mocks.googleStatus.mockReturnValueOnce(pending)
    wrapRoutes()

    const openApps = await screen.findByRole("link", { name: "Open Apps to connect or disconnect servers" })
    openApps.focus()
    await act(async () => {
      resolveStatus({ state: "connected", account: "owner@example.com", scopes: [] })
      await pending
    })

    expect(await screen.findByTestId("connectors-google-announcement")).toHaveTextContent(
      "Google status: Connected.",
    )
    expect(document.activeElement).toBe(openApps)
  })

  it("ignores an older Google status response after an Apps retry settles", async () => {
    const user = userEvent.setup()
    let resolveInitial!: (value: {
      state: "connected"
      account: string
      scopes: string[]
    }) => void
    const initial = new Promise<{
      state: "connected"
      account: string
      scopes: string[]
    }>((resolve) => {
      resolveInitial = resolve
    })
    mocks.apps
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        available: true,
        servers: [{ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }],
        skills: [],
      })
    mocks.googleStatus
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce({ state: "disconnected", account: null, scopes: [] })
    wrapRoutes()

    expect(await screen.findByText("Apps could not be loaded.")).toBeInTheDocument()
    await user.click(screen.getByTestId("connectors-retry"))
    const row = await screen.findByTestId("connector-row")
    expect(row).toHaveTextContent("Needs auth")

    await act(async () => {
      resolveInitial({ state: "connected", account: "owner@example.com", scopes: [] })
      await initial
    })
    expect(row).toHaveTextContent("Needs auth")
    expect(screen.getByTestId("connectors-google-announcement")).toHaveTextContent(
      "Google status: Not connected.",
    )
  })

  it("preserves the previous Google status while a retried status request is pending or fails", async () => {
    const user = userEvent.setup()
    let rejectRefresh!: (reason: Error) => void
    const refresh = new Promise<{
      state: "connected" | "disconnected"
      account: string | null
      scopes: string[]
    }>((_resolve, reject) => {
      rejectRefresh = reject
    })
    mocks.apps
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        available: true,
        servers: [{ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }],
        skills: [],
      })
    mocks.googleStatus
      .mockResolvedValueOnce({ state: "connected", account: "owner@example.com", scopes: [] })
      .mockReturnValueOnce(refresh)
    wrapRoutes()

    expect(await screen.findByText("Apps could not be loaded.")).toBeInTheDocument()
    await act(async () => {
      await mocks.googleStatus.mock.results[0]?.value
    })

    await user.click(screen.getByRole("button", { name: "Retry" }))
    const row = await screen.findByTestId("connector-row")
    expect(row).toHaveTextContent("Connected")
    expect(row).not.toHaveTextContent("Unknown status")

    await act(async () => {
      rejectRefresh(new Error("offline"))
    })
    expect(row).toHaveTextContent("Connected")
    expect(row).not.toHaveTextContent("Unknown status")
  })

  it("ignores an older Google status response after a newer retry settles", async () => {
    const user = userEvent.setup()
    let resolveInitial!: (value: {
      state: "connected"
      account: string
      scopes: string[]
    }) => void
    const initial = new Promise<{
      state: "connected"
      account: string
      scopes: string[]
    }>((resolve) => {
      resolveInitial = resolve
    })
    mocks.apps
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        available: true,
        servers: [{ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }],
        skills: [],
      })
    mocks.googleStatus
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce({ state: "disconnected", account: null, scopes: [] })
    wrapRoutes()

    expect(await screen.findByText("Apps could not be loaded.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    const row = await screen.findByTestId("connector-row")
    expect(row).toHaveTextContent("Needs auth")

    await act(async () => {
      resolveInitial({ state: "connected", account: "owner@example.com", scopes: [] })
      await initial
    })
    expect(row).toHaveTextContent("Needs auth")
    expect(row).not.toHaveTextContent("Connected")
  })

  it.each([
    [403, "forbidden", "Google status is available only to administrators."],
    [501, "unsupported", "This host does not support Google status."],
  ])("treats terminal Google status %i as unavailable, not retryable", async (
    status,
    code,
    announcementText,
  ) => {
    seedConnectedSidecar()
    mocks.googleStatus.mockRejectedValueOnce(new ApiError(status, code, code))
    wrapRoutes()

    await waitFor(() =>
      expect(screen.getByTestId("connectors-google-announcement")).toHaveTextContent(
        announcementText,
      ),
    )
    expect(screen.getByTestId("connector-row")).toHaveTextContent("Unknown status")
    expect(screen.queryByTestId("connectors-google-retry")).toBeNull()
    expect(mocks.googleStatus).toHaveBeenCalledTimes(1)
  })

  it("preserves the settled badge when a recovered Refresh becomes terminal", async () => {
    const user = userEvent.setup()
    seedConnectedSidecar()
    mocks.googleStatus
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ state: "connected", account: "owner@example.com", scopes: [] })
      .mockRejectedValueOnce(new ApiError(403, "forbidden", "forbidden"))
    wrapRoutes()

    await user.click(await screen.findByTestId("connectors-google-retry"))
    const refresh = await screen.findByRole("button", { name: "Refresh Google status" })
    await user.click(refresh)
    await waitFor(() =>
      expect(screen.getByTestId("connectors-google-announcement")).toHaveTextContent(
        "Google status is available only to administrators.",
      ),
    )
    expect(screen.getByTestId("connector-row")).toHaveTextContent("Connected")
    expect(screen.queryByTestId("connectors-google-retry")).toBeNull()
    expect(mocks.googleStatus).toHaveBeenCalledTimes(3)
  })
})
