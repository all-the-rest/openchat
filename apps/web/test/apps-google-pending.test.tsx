import { screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import {
  fetchMock,
  installFetchMock,
  mock,
  renderAppsPage,
  resetMock,
  serverRowData,
} from "./apps-mock"

const DISCONNECTED: GoogleStatus = { state: "disconnected", account: null, scopes: [] }

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** Holds the next status GET in flight; the returned release settles it. */
function holdStatus(): () => void {
  let release!: () => void
  mock.googleStatusHold = new Promise<void>((resolve) => {
    release = resolve
  })
  return release
}

/** Waits until the status probe has actually been issued (and is held). */
async function awaitStatusRequest(): Promise<void> {
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes("/api/auth/google/status"),
      ),
    ).toBe(true),
  )
}

describe("Google card first-status pending (#87)", () => {
  it("renders no card DOM while pending, and none once it settles gone", async () => {
    mock.fixture.servers = [
      serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
    ]
    const release = holdStatus()
    renderAppsPage()
    await screen.findByText("Filesystem")
    await awaitStatusRequest()
    // In flight (held): no shell, no spinner, no heading — zero flash.
    expect(screen.queryByTestId("apps-google-card")).toBeNull()
    expect(screen.queryByText(/Loading Google status/)).toBeNull()
    expect(screen.queryByText("Google")).toBeNull()

    // Settle as unsupported (501 fixture): still no card, ever.
    release()
    await waitFor(() => expect(screen.queryByTestId("apps-google-card")).toBeNull())
    expect(screen.queryByText(/Loading Google status/)).toBeNull()
  })

  it("renders no card while pending, then the card appears once a disconnected status settles", async () => {
    mock.googleStatus = DISCONNECTED
    const release = holdStatus()
    renderAppsPage()
    await awaitStatusRequest()
    expect(screen.queryByTestId("apps-google-card")).toBeNull()

    release()
    expect(await screen.findByTestId("apps-google-connect")).toBeInTheDocument()
  })
})
