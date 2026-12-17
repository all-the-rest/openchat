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

const MARKS_KEY = "openchat.mcp.userServers.v1"

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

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

  it("creates a server, shows its host-managed row and removes it after confirmation", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user, { name: "hans-docs" })
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByTestId("apps-add-tool")
    await user.click(screen.getByTestId("apps-add-done"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    // The create answer carries `managedBy: "api"` and the re-read puts the
    // host's row on the page; that field alone offers Remove in fake mode —
    // any browser mark is ignored for Hans/fake rows.
    const row = rowOf("hans-docs")
    expect(within(row).getByRole("button", { name: "Remove hans-docs" })).toBeInTheDocument()
    await user.click(within(row).getByRole("button", { name: "Remove hans-docs" }))
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByTestId("apps-remove-confirm"))
    await waitFor(() => expect(screen.queryByText("hans-docs")).toBeNull())
    expect(screen.getByTestId("apps-notice")).toHaveTextContent("hans-docs removed.")
  })

  it("keeps an api-managed row removable after a reload, but never an operator row", async () => {
    const user = userEvent.setup()
    // A stale mark on a host-owned fake row must not make it removable:
    // marks are only consulted for the pinned live adapter's list.
    window.localStorage.setItem(MARKS_KEY, JSON.stringify(["filesystem", "hans-docs"]))
    mock.fixture.servers = [
      serverRowData({ name: "hans-docs", status: "disabled", managedBy: "api" }),
      serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
      serverRowData({ name: "openchat-artifacts", status: "connected", managedBy: "config" }),
    ]
    const first = renderAppsPage()
    await screen.findByText("hans-docs")
    first.unmount()

    // After a reload the host list decides in fake mode: the same
    // `managedBy: "api"` field, never a browser mark, grants Remove.
    renderAppsPage()
    await screen.findByText("hans-docs")
    await user.click(
      within(rowOf("hans-docs")).getByRole("button", { name: "Remove hans-docs" }),
    )
    await user.click(await screen.findByTestId("apps-remove-confirm"))
    await waitFor(() => expect(screen.queryByText("hans-docs")).toBeNull())
    expect(screen.getByTestId("apps-notice")).toHaveTextContent("hans-docs removed.")

    // Operator rows — with no owner field or a non-"api" value — never offer Remove.
    for (const operator of ["Filesystem", "openchat-artifacts"]) {
      const row = rowOf(operator)
      expect(within(row).queryByRole("button", { name: /Remove/ })).toBeNull()
      expect(within(row).getByTestId("apps-server-owner")).toHaveTextContent(
        "Configured by the host operator.",
      )
    }
  })

  it("keeps a live-created row removable across a reload via the browser mark", async () => {
    const user = userEvent.setup()
    mock.mode = "live"
    const first = renderAppsPage(true)
    await openAddDialog(user)
    await fillValidForm(user, { name: "live-docs" })
    await user.click(screen.getByTestId("apps-add-submit"))
    // Live mode has no tools preview or test step; the created phase follows.
    expect(
      await screen.findByText("The tool list is not available on this host."),
    ).toBeInTheDocument()
    await user.click(screen.getByTestId("apps-add-done"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    const row = rowOf("live-docs")
    // The live list omits the owner field, so the name mark carries ownership.
    expect(mock.fixture.servers.find((entry) => entry.name === "live-docs")).not.toHaveProperty(
      "managedBy",
    )
    expect(within(row).getByTestId("apps-server-owner")).toHaveTextContent(
      "Added from this browser.",
    )
    expect(within(row).getByRole("button", { name: "Remove live-docs" })).toBeInTheDocument()
    expect(loadUserServerMarks().has("live-docs")).toBe(true)

    first.unmount()
    renderAppsPage(true)
    await screen.findByText("live-docs")
    const reloaded = rowOf("live-docs")
    expect(within(reloaded).getByTestId("apps-server-owner")).toHaveTextContent(
      "Added from this browser.",
    )
    await user.click(within(reloaded).getByRole("button", { name: "Remove live-docs" }))
    await user.click(await screen.findByTestId("apps-remove-confirm"))
    await waitFor(() => expect(screen.queryByText("live-docs")).toBeNull())
    expect(screen.getByTestId("apps-notice")).toHaveTextContent("live-docs removed.")
    expect(loadUserServerMarks().has("live-docs")).toBe(false)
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
