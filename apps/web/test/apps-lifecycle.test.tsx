import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  fillValidForm,
  installFetchMock,
  mock,
  mockError,
  openAddDialog,
  renderAppsPage,
  resetMock,
  rowOf,
  serverRowData,
} from "./apps-mock"
import { loadUserServerMarks } from "../src/apps/userServers"

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const MARKS_KEY = "openchat.mcp.userServers.v1"

describe("server lifecycle", () => {
  it("offers reconnect for a needs_auth row and follows the host answer", async () => {
    const user = userEvent.setup()
    mock.fixture.servers = [
      serverRowData({ name: "github", title: "GitHub", status: "needs_auth", error: "Token expired" }),
    ]
    renderAppsPage()
    const reconnect = await screen.findByRole("button", { name: "Reconnect GitHub" })
    await user.click(reconnect)
    await waitFor(() =>
      expect(within(rowOf("GitHub")).getByTestId("apps-server-status")).toHaveTextContent("Connected"),
    )
    expect(screen.getByTestId("apps-notice")).toHaveTextContent("GitHub reconnected.")
    // The reconnect button is gone after connect: focus lands on the badge.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(rowOf("GitHub")).getByTestId("apps-server-status")),
    )
  })

  it("shows the needs-auth wording when a reconnect still needs auth", async () => {
    const user = userEvent.setup()
    mock.fixture.servers = [
      serverRowData({ name: "github", title: "GitHub", status: "needs_auth", error: "Token expired" }),
    ]
    mock.reconnectResult = {
      name: "github",
      status: "needs_auth",
      error: "authentication_failed",
      protocolVersion: null,
      tools: [],
      toolCount: 0,
    }
    renderAppsPage()
    await user.click(await screen.findByRole("button", { name: "Reconnect GitHub" }))
    expect(
      await screen.findByText("GitHub still needs authentication on the host."),
    ).toBeInTheDocument()
  })

  it("restores focus to the same row action button after it settles", async () => {
    const user = userEvent.setup()
    mock.fixture.servers = [
      serverRowData({ name: "github", title: "GitHub", status: "needs_auth", error: "Token expired" }),
    ]
    renderAppsPage()
    const test = await screen.findByRole("button", { name: "Test GitHub" })
    await user.click(test)
    await waitFor(() => expect(document.activeElement).toBe(test))
    expect(screen.getByTestId("apps-notice")).toHaveTextContent("GitHub responded to the test.")
  })

  it("gates removal behind confirmation, focuses Cancel first, and returns focus", async () => {
    const user = userEvent.setup()
    mock.fixture.servers = [serverRowData({ name: "mine", status: "disabled", managedBy: "api" })]
    renderAppsPage()
    const remove = await screen.findByRole("button", { name: "Remove mine" })
    await user.click(remove)
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByRole("heading", { name: "Remove mine?" })).toBeInTheDocument()
    expect(within(dialog).getByTestId("apps-remove-confirm")).toHaveTextContent("Remove mine")
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }))

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(document.activeElement).toBe(remove)
    expect(screen.getByText("mine")).toBeInTheDocument()

    await user.click(remove)
    await user.click(await screen.findByTestId("apps-remove-confirm"))
    await waitFor(() => expect(screen.queryByText("mine")).toBeNull())
    expect(screen.getByTestId("apps-notice")).toHaveTextContent("mine removed.")
    // The row is gone with the dialog: focus falls back to the page heading.
    expect(document.activeElement?.tagName).toBe("H1")
  })

  it("shows no remove for host-owned rows and says who owns them", async () => {
    mock.fixture.servers = [
      serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
      serverRowData({ name: "openchat-artifacts", status: "connected", managedBy: "config" }),
    ]
    renderAppsPage()
    await screen.findByText("Filesystem")
    expect(within(rowOf("Filesystem")).queryByRole("button", { name: /Remove/ })).toBeNull()
    expect(within(rowOf("Filesystem")).getByTestId("apps-server-owner")).toHaveTextContent(
      "Configured by the host operator.",
    )
    expect(
      within(rowOf("openchat-artifacts")).queryByRole("button", { name: /Remove/ }),
    ).toBeNull()
  })

  it("keeps a browser-persisted mark across reload (Hans emits no managedBy)", async () => {
    const user = userEvent.setup()
    const first = renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user, { name: "hans-docs" })
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByTestId("apps-add-tool")
    expect(window.localStorage.getItem(MARKS_KEY)).toContain("hans-docs")
    await user.click(screen.getByTestId("apps-add-done"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    first.unmount()

    // Simulate the Hans list after a reload: the row is back with NO
    // backend managedBy, but this browser still carries the name mark.
    mock.fixture.servers = mock.fixture.servers.map((entry) =>
      entry.name === "hans-docs" ? { name: entry.name, title: entry.name, status: "disabled" } : entry,
    )
    renderAppsPage()
    await screen.findByText("hans-docs")
    const row = rowOf("hans-docs")
    expect(within(row).getByTestId("apps-server-owner")).toHaveTextContent(
      "Added from this browser.",
    )
    expect(within(row).getByRole("button", { name: "Remove hans-docs" })).toBeInTheDocument()
  })

  it("leaves marks for absent rows inert and never marks a host row", async () => {
    window.localStorage.setItem(MARKS_KEY, JSON.stringify(["ghost", "unrelated"]))
    mock.fixture.servers = [
      serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
    ]
    renderAppsPage()
    await screen.findByText("Filesystem")
    const row = rowOf("Filesystem")
    expect(within(row).queryByRole("button", { name: /Remove/ })).toBeNull()
    expect(within(row).getByTestId("apps-server-owner")).toHaveTextContent(
      "Configured by the host operator.",
    )
  })

  it("on a live host offers create but no probe actions it cannot perform", async () => {
    mock.mode = "live"
    mock.fixture.servers = [serverRowData({ name: "pg", status: "failed", error: "down" })]
    renderAppsPage(true)
    // The pinned live client adds/removes servers but has no probe,
    // reconnect or tool inventory, so only those affordances are absent.
    expect(await screen.findByRole("button", { name: "Add server" })).toBeInTheDocument()
    await screen.findByText("pg")
    const row = rowOf("pg")
    expect(within(row).getByRole("button", { name: "Connect pg" })).toBeInTheDocument()
    expect(within(row).queryByRole("button", { name: /Test pg/ })).toBeNull()
    expect(within(row).queryByRole("button", { name: /Reconnect pg/ })).toBeNull()
    // No per-tool inventory on the pinned live host either (#71).
    expect(within(row).queryByRole("button", { name: /Tools for pg/ })).toBeNull()
  })

  it("learns an unsupported create, stops offering Add, and parks focus on the heading", async () => {
    const user = userEvent.setup()
    mock.createFailure = mockError(501, "unsupported")
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("This action is not available on this host.")).toBeInTheDocument()
    // The capability is withdrawn: the still-open form cannot resubmit.
    expect(screen.getByTestId("apps-add-submit")).toBeDisabled()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.queryByRole("button", { name: "Add server" })).toBeNull()
    expect(screen.getByText("Adding servers is not available on this host.")).toBeInTheDocument()
    // The opener unmounted with the learned capability: heading fallback.
    expect(document.activeElement?.tagName).toBe("H1")
  })

  it("never yanks focus behind the open add dialog when a row action settles", async () => {
    const user = userEvent.setup()
    let releaseProbe: () => void = () => undefined
    mock.testHold = new Promise<void>((resolve) => { releaseProbe = resolve })
    mock.fixture.servers = [
      serverRowData({ name: "github", title: "GitHub", status: "needs_auth", error: "Token expired" }),
    ]
    renderAppsPage()
    await screen.findByRole("button", { name: "Test GitHub" })
    await openAddDialog(user)
    expect(document.activeElement?.id).toBe("apps-add-name")
    // fireEvent bypasses the modal overlay (jsdom has no hit-testing) and
    // starts the deferred row action behind the dialog.
    fireEvent.click(screen.getByRole("button", { name: "Test GitHub" }))
    // Busy semantics: the Add trigger waits while the row action runs.
    await waitFor(() => expect(screen.getByTestId("apps-add-open")).toBeDisabled())
    releaseProbe()
    await waitFor(() =>
      expect(screen.getByTestId("apps-notice")).toHaveTextContent("GitHub responded to the test."),
    )
    await waitFor(() => expect(screen.getByTestId("apps-add-open")).toBeEnabled())
    // Settled behind the modal: focus stayed in the dialog, not the row.
    expect(document.activeElement?.id).toBe("apps-add-name")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    // Close returns focus to the opener — still no yank to the row button.
    expect(document.activeElement).toBe(screen.getByTestId("apps-add-open"))
  })

  it("keeps focus parked inside the remove dialog while the delete runs", async () => {
    const user = userEvent.setup()
    let releaseDelete: () => void = () => undefined
    mock.deleteHold = new Promise<void>((resolve) => { releaseDelete = resolve })
    mock.fixture.servers = [serverRowData({ name: "mine", status: "disabled", managedBy: "api" })]
    renderAppsPage()
    await user.click(await screen.findByRole("button", { name: "Remove mine" }))
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(screen.getByTestId("apps-remove-confirm"))
    await waitFor(() => expect(document.activeElement).not.toBe(document.body))
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(dialog, { key: "Tab" })
    expect(document.activeElement).not.toBe(document.body)
    expect(dialog.contains(document.activeElement)).toBe(true)
    releaseDelete()
    await waitFor(() => expect(screen.queryByText("mine")).toBeNull())
  })

  it("bounds persisted marks on parse and prunes stale names after list load", async () => {
    const fillers = Array.from({ length: 300 }, (_, index) => `filler-${index}`)
    window.localStorage.setItem(
      MARKS_KEY,
      JSON.stringify(["mine", "ghost", 42, "", "x".repeat(200), ...fillers]),
    )
    const loaded = loadUserServerMarks()
    expect(loaded.has("mine")).toBe(true)
    expect(loaded.has("ghost")).toBe(true)
    expect(loaded.size).toBeLessThanOrEqual(256)
    expect([...loaded].some((name) => name.length > 128)).toBe(false)

    mock.fixture.servers = [serverRowData({ name: "mine", status: "disabled" })]
    renderAppsPage()
    await screen.findByText("mine")
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(MARKS_KEY) ?? "[]")).toEqual(["mine"]),
    )
  })

  it("closes the remove dialog when delete is learned unsupported", async () => {
    const user = userEvent.setup()
    mock.fixture.servers = [serverRowData({ name: "mine", status: "disabled", managedBy: "api" })]
    mock.deleteFailure = mockError(501, "unsupported")
    renderAppsPage()
    await user.click(await screen.findByRole("button", { name: "Remove mine" }))
    await user.click(await screen.findByTestId("apps-remove-confirm"))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(await screen.findByText("This action is not available on this host.")).toBeInTheDocument()
    expect(document.activeElement?.tagName).toBe("H1")
  })
})
