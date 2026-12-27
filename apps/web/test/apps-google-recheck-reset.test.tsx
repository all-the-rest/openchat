import { useState } from "react"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MemoryRouter } from "react-router-dom"
import type { GoogleStatus } from "@openchat/contracts"
import { ApiError, api } from "../src/api/client"
import { GoogleConnectCard } from "../src/apps/GoogleConnectCard"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"
import {
  installFetchMock,
  mock,
  renderAppsPage,
  resetMock,
  rowOf,
  serverRowData,
} from "./apps-mock"

const NOT_CONFIGURED: GoogleStatus = { state: "not_configured", account: null, scopes: [] }
const CONNECTED: GoogleStatus = {
  state: "connected",
  account: "owner@example.com",
  scopes: [],
}
const releases: Array<() => void> = []

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  for (const release of releases.splice(0)) release()
  vi.restoreAllMocks()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function RecheckHarness() {
  const [resetVersion, setResetVersion] = useState(0)
  return (
    <>
      <button type="button" data-testid="reset-recheck" onClick={() => setResetVersion((v) => v + 1)}>
        Reset recheck
      </button>
      <GoogleConnectCard onChanged={() => {}} recheckResetVersion={resetVersion} />
    </>
  )
}

function expectSettledNotConfiguredState() {
  expect(screen.getByTestId("apps-google-setup-copy")).toBeInTheDocument()
  expect(screen.getByTestId("apps-google-recheck")).toBeInTheDocument()
  const googleRow = rowOf("Gmail (Google)")
  expect(within(googleRow).getByTestId("apps-server-status")).toHaveTextContent("Needs auth")
  expect(within(googleRow).getByTestId("apps-server-google-note")).toHaveTextContent(
    "Google is not set up on this instance yet",
  )
}

async function resetGoogleRecheckWithDelete(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Remove mine" }))
  const dialog = await screen.findByRole("alertdialog")
  let releaseDelete!: () => void
  mock.deleteHold = new Promise<void>((resolve) => {
    releaseDelete = resolve
  })
  releases.push(() => releaseDelete())
  await user.click(within(dialog).getByTestId("apps-remove-confirm"))
  await waitFor(() => {
    expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
  })
}

describe("Google recheck reset on Delete", () => {
  it("does not let a cleared recheck settle a later recheck's busy state", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter>
            <RecheckHarness />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )
    await screen.findByTestId("apps-google-recheck")

    let releaseOld!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      releaseOld = resolve
    })
    releases.push(() => releaseOld())
    await user.click(screen.getByTestId("apps-google-recheck"))
    await screen.findByText("Loading Google status…")

    await user.click(screen.getByTestId("reset-recheck"))
    await waitFor(() =>
      expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement(),
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")

    let releaseNew!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      releaseNew = resolve
    })
    releases.push(() => releaseNew())
    await user.click(screen.getByTestId("apps-google-recheck"))
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Loading Google status…",
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "true")

    mock.googleStatus = CONNECTED
    await act(async () => {
      releaseOld()
      await Promise.resolve()
    })
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Loading Google status…",
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "true")

    releaseNew()
    await screen.findByTestId("apps-google-disconnect")
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Google is connected.",
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
  })

  it("clears loading immediately and ignores the old announcement after Delete starts", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    mock.fixture.servers = [serverRowData({ name: "mine", managedBy: "api" })]
    renderAppsPage()
    const recheck = await screen.findByTestId("apps-google-recheck")

    let releaseRecheck!: () => void
    mock.googleStatusHold = new Promise<void>((resolve) => {
      releaseRecheck = resolve
    })
    releases.push(() => releaseRecheck())
    await user.click(recheck)
    await screen.findByText("Loading Google status…")

    await user.click(await screen.findByRole("button", { name: "Remove mine" }))
    const dialog = await screen.findByRole("alertdialog")
    let releaseDelete!: () => void
    mock.deleteHold = new Promise<void>((resolve) => {
      releaseDelete = resolve
    })
    releases.push(() => releaseDelete())
    await user.click(within(dialog).getByTestId("apps-remove-confirm"))

    await waitFor(() =>
      expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement(),
    )
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")

    mock.googleStatus = CONNECTED
    await act(async () => {
      releaseRecheck()
      await Promise.resolve()
    })
    expect(screen.getByTestId("apps-google-recheck")).toBeInTheDocument()
    expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")

    releaseDelete()
  })

  it("keeps the settled card and sidecar when a pre-reset recheck fails transiently", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    mock.fixture.servers = [
      serverRowData({ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }),
      serverRowData({ name: "mine", managedBy: "api" }),
    ]
    renderAppsPage()
    await screen.findByTestId("apps-google-recheck")
    await within(rowOf("Gmail (Google)")).findByTestId("apps-server-google-note")
    expectSettledNotConfiguredState()

    const pendingStatus = deferred<GoogleStatus>()
    vi.spyOn(api, "googleStatus").mockReturnValueOnce(pendingStatus.promise)
    releases.push(() => pendingStatus.reject(new Error("test cleanup")))
    await user.click(screen.getByTestId("apps-google-recheck"))
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Loading Google status…",
    )

    await resetGoogleRecheckWithDelete(user)
    expectSettledNotConfiguredState()

    await act(async () => {
      pendingStatus.reject(new Error("network unavailable"))
      await pendingStatus.promise.catch(() => undefined)
    })

    expectSettledNotConfiguredState()
    expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
    expect(screen.queryByText("Google status could not be loaded.")).toBeNull()
  })

  it("keeps the settled card and sidecar when a pre-reset recheck becomes forbidden", async () => {
    const user = userEvent.setup()
    mock.googleStatus = NOT_CONFIGURED
    mock.fixture.servers = [
      serverRowData({ name: "openchat-gmail", title: "Gmail (Google)", status: "connected" }),
      serverRowData({ name: "mine", managedBy: "api" }),
    ]
    renderAppsPage()
    await screen.findByTestId("apps-google-recheck")
    await within(rowOf("Gmail (Google)")).findByTestId("apps-server-google-note")
    expectSettledNotConfiguredState()

    const pendingStatus = deferred<GoogleStatus>()
    vi.spyOn(api, "googleStatus").mockReturnValueOnce(pendingStatus.promise)
    releases.push(() => pendingStatus.reject(new ApiError(403, "forbidden", "forbidden")))
    await user.click(screen.getByTestId("apps-google-recheck"))
    expect(screen.getByTestId("apps-google-recheck-status")).toHaveTextContent(
      "Loading Google status…",
    )

    await resetGoogleRecheckWithDelete(user)
    expectSettledNotConfiguredState()

    await act(async () => {
      pendingStatus.reject(new ApiError(403, "forbidden", "forbidden"))
      await pendingStatus.promise.catch(() => undefined)
    })

    expectSettledNotConfiguredState()
    expect(screen.getByTestId("apps-google-recheck-status")).toBeEmptyDOMElement()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
  })

  it("restores Retry after a reset during Retry-from-error and ignores its late success", async () => {
    const user = userEvent.setup()
    mock.googleStatusFailure = new Response(
      JSON.stringify({ error: { code: "unavailable" } }),
      { status: 503, headers: { "content-type": "application/json" } },
    )
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter>
            <RecheckHarness />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )
    const retry = await screen.findByRole("button", { name: "Retry" })

    const pending = deferred<GoogleStatus>()
    vi.spyOn(api, "googleStatus").mockReturnValueOnce(pending.promise)
    releases.push(() => pending.reject(new Error("test cleanup")))
    await user.click(retry)
    expect(screen.getAllByText("Loading Google status…")).toHaveLength(1)

    await user.click(screen.getByTestId("reset-recheck"))
    const restoredRetry = await screen.findByRole("button", { name: "Retry" })
    expect(screen.queryByText("Loading Google status…")).toBeNull()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")

    await act(async () => {
      pending.resolve(CONNECTED)
      await pending.promise
    })
    expect(restoredRetry).toBeInTheDocument()
    expect(screen.queryByTestId("apps-google-disconnect")).toBeNull()
    expect(screen.getByTestId("apps-google-card")).toHaveAttribute("aria-busy", "false")
  })
})
