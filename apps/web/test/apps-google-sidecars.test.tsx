import { screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import {
  installFetchMock,
  mock,
  renderAppsPage,
  resetMock,
  rowOf,
  serverRowData,
} from "./apps-mock"

/**
 * The Google sidecar ROW cases (#87 owner/Remove rules, #288 sign-in
 * marking), split from `apps-google.test.tsx` for the file-length budget.
 * The card's own states stay there.
 */

const DISCONNECTED: GoogleStatus = { state: "disconnected", account: null, scopes: [] }
const CONNECTED: GoogleStatus = {
  state: "connected",
  account: "owner@gmail.example",
  scopes: ["gmail.modify", "calendar.events"],
}

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

  it("uses an unknown badge while the first Google status request fails", async () => {
    mock.googleStatusFailure = new Response("unavailable", { status: 503 })
    mock.fixture.servers = [
      serverRowData({ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }),
    ]
    renderAppsPage()

    await screen.findByText("Gmail (Google)")
    const row = rowOf("Gmail (Google)")
    expect(await within(row).findByTestId("apps-server-status")).toHaveTextContent("Unknown status")
    expect(within(row).getByTestId("apps-server-status")).not.toHaveTextContent("Connected")
    expect(await screen.findByText("Google status could not be loaded.")).toBeInTheDocument()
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
