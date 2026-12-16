import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  fetchMock,
  fillValidForm,
  installFetchMock,
  mock,
  mockError,
  openAddDialog,
  renderAppsPage,
  resetMock,
  rowOf,
} from "./apps-mock"

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function toolDetail(tools: Array<{ name: string; classification: string }>) {
  return {
    name: "docs-mcp",
    status: "ready",
    protocolVersion: "fake-1",
    eventsCapable: false,
    disabled: false,
    description: null,
    tools: tools.map((tool) => ({
      server: "docs-mcp",
      description: tool.name,
      enabled: false,
      mode: "ask",
      pending: true,
      approved: false,
      status: "pending-review",
      ...tool,
    })),
  }
}

describe("add server dialog", () => {
  it("gates submit on the acknowledgement and validates inline before any request", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    const dialog = await openAddDialog(user)
    expect(document.activeElement?.id).toBe("apps-add-name")

    const submit = within(dialog).getByTestId("apps-add-submit")
    expect(submit).toBeDisabled()
    await user.click(screen.getByTestId("apps-add-ack"))
    expect(submit).toBeEnabled()
    await user.click(submit)

    expect(await screen.findByText("Enter a name.")).toBeInTheDocument()
    expect(screen.getByText("Enter the endpoint URL.")).toBeInTheDocument()
    expect(screen.getByLabelText(/Name \(required\)/)).toHaveAttribute("aria-invalid", "true")
    expect(mock.creates).toHaveLength(0)

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add server" }))
  })

  it("mirrors the BFF name and URL rules with field errors", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user, { name: "bad__name", url: "http://203.0.113.9/mcp" })
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("The name must not contain '__'.")).toBeInTheDocument()
    expect(screen.getByText(/Enter a valid http\(s\) URL/)).toBeInTheDocument()
    expect(mock.creates).toHaveLength(0)
  })

  it("blocks the reserved Google sidecar names with a fixed message, before any request", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user, { name: "gmail-mcp" })
    await user.click(screen.getByTestId("apps-add-submit"))

    expect(
      await screen.findByText("This name is reserved for a host Google sidecar."),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(/Name \(required\)/)).toHaveAttribute("aria-invalid", "true")
    expect(mock.creates).toHaveLength(0)
  })

  it("requires header name and value in header mode", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await user.type(screen.getByLabelText(/Name \(required\)/), "header-mcp")
    await user.type(screen.getByLabelText(/Endpoint URL/), "https://example.test/mcp")
    await user.selectOptions(screen.getByLabelText("Authentication"), "header")
    await user.click(screen.getByTestId("apps-add-ack"))
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("Enter a header name.")).toBeInTheDocument()
    expect(screen.getByText("Enter the token or header value.")).toBeInTheDocument()
    expect(mock.creates).toHaveLength(0)
  })

  it("submits the secret once, never renders it back, and previews discovered tools", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user, { token: "tok-secret-123" })
    await user.click(screen.getByTestId("apps-add-submit"))

    expect(await screen.findByTestId("apps-add-tool")).toHaveTextContent("ping")
    expect(screen.getByText(/Server added\./)).toBeInTheDocument()
    expect(mock.creates).toHaveLength(1)
    expect(mock.creates[0]?.auth).toEqual({ kind: "bearer", value: "tok-secret-123" })
    // After the submit the credential is out of the DOM entirely.
    expect(document.body.textContent).not.toContain("tok-secret-123")
    expect(screen.queryByLabelText(/Token or header value/)).toBeNull()
    expect(screen.getByText("Discovered tools")).toBeInTheDocument()
    expect(screen.getByText("read")).toBeInTheDocument()
  })

  it("tests to connected, keeps focus return on close", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByTestId("apps-add-tool")

    // The probe is side-effect-free: only the dialog's connect call after a
    // ready answer flips the row (the mock's test handler connects nothing).
    await user.click(screen.getByTestId("apps-add-test"))
    expect(await screen.findByTestId("apps-add-test-ready")).toHaveTextContent(
      "The server answered. It is now connected.",
    )
    await waitFor(() =>
      expect(within(rowOf("docs-mcp")).getByTestId("apps-server-status")).toHaveTextContent("Connected"),
    )

    await user.click(screen.getByTestId("apps-add-done"))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add server" }))
  })

  it("reloads the tool preview after test+connect (Hans syncs tools on connect)", async () => {
    const user = userEvent.setup()
    // Preview read right after create: no tools synced yet.
    mock.toolsQueue = [
      toolDetail([]),
      toolDetail([
        { name: "ping", classification: "read" },
        { name: "pong", classification: "write" },
      ]),
    ]
    mock.testResult = {
      name: "docs-mcp",
      status: "ready",
      error: null,
      protocolVersion: "fake-1",
      tools: ["ping", "pong"],
      toolCount: 2,
    }
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("No tools were discovered.")).toBeInTheDocument()

    await user.click(screen.getByTestId("apps-add-test"))
    expect(await screen.findByText("pong")).toBeInTheDocument()
    expect(screen.getByTestId("apps-add-test-ready")).toHaveTextContent(
      "The server answered. It is now connected.",
    )
  })

  it("falls back to the probe's tool names when the post-connect read is empty", async () => {
    const user = userEvent.setup()
    mock.toolsQueue = [toolDetail([]), toolDetail([])]
    mock.testResult = {
      name: "docs-mcp",
      status: "ready",
      error: null,
      protocolVersion: "fake-1",
      tools: ["probe-only"],
      toolCount: 1,
    }
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByText("No tools were discovered.")

    await user.click(screen.getByTestId("apps-add-test"))
    expect(await screen.findByText("probe-only")).toBeInTheDocument()
    expect(screen.getByText("unknown")).toBeInTheDocument()
  })

  it("a failed test keeps the row and shows only the fixed wording", async () => {
    const user = userEvent.setup()
    mock.testResult = {
      name: "docs-mcp",
      status: "unavailable",
      error: "weird upstream token=do-not-show",
      protocolVersion: null,
      tools: [],
      toolCount: 0,
    }
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByTestId("apps-add-tool")

    await user.click(screen.getByTestId("apps-add-test"))
    expect(await screen.findByText("The test failed. The server stays in the list.")).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("do-not-show")
    await user.click(screen.getByTestId("apps-add-done"))
    expect(screen.getByText("docs-mcp")).toBeInTheDocument()
  })

  it("surfaces a throttled create honestly and clears the secret like ProviderKeyForm", async () => {
    const user = userEvent.setup()
    mock.createFailure = mockError(429, "too_many_requests", { "retry-after": "30" })
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user, { token: "tok-secret-123" })
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("Too many attempts. Try again in 30 s.")).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("do-not-show")
    expect(mock.creates).toHaveLength(0)
    // Cleared in finally on failure too; the non-secret fields stay for fixing.
    expect(screen.getByLabelText(/Token or header value/)).toHaveValue("")
    expect(screen.getByLabelText(/Name \(required\)/)).toHaveValue("docs-mcp")
    expect(document.body.textContent).not.toContain("tok-secret-123")
  })

  it("rejects an over-long auth value inline (4096 mirror)", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.selectOptions(screen.getByLabelText("Authentication"), "bearer")
    // fireEvent, not user.type: 4097 keystrokes would blow the test timeout.
    fireEvent.change(screen.getByLabelText(/Token or header value/), {
      target: { value: "x".repeat(4097) },
    })
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(
      await screen.findByText("The value is too long (max 4096 characters)."),
    ).toBeInTheDocument()
    expect(mock.creates).toHaveLength(0)
  })

  it("maps a 401 create answer to the session-expired wording", async () => {
    const user = userEvent.setup()
    mock.createFailure = mockError(401, "unauthorized")
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("Your session has expired. Sign in again.")).toBeInTheDocument()
    expect(document.body.textContent).not.toContain("do-not-show")
  })

  it("keeps focus inside the dialog while creating (busy trap)", async () => {
    const user = userEvent.setup()
    let release: () => void = () => undefined
    mock.createHold = new Promise<void>((resolve) => {
      release = resolve
    })
    renderAppsPage()
    const dialog = await openAddDialog(user)
    await fillValidForm(user)
    fireEvent.click(screen.getByTestId("apps-add-submit"))
    await waitFor(() => expect(document.activeElement).not.toBe(document.body))
    expect(dialog.contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(dialog, { key: "Tab" })
    expect(document.activeElement).not.toBe(document.body)
    expect(dialog.contains(document.activeElement)).toBe(true)
    release()
    expect(await screen.findByTestId("apps-add-tool")).toHaveTextContent("ping")
  })

  it("wraps Tab from the created-phase heading to the first/last control", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    const dialog = await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByTestId("apps-add-tool")

    const heading = within(dialog).getByRole("heading", { level: 3, name: "docs-mcp" })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    // Shift+Tab from the actually-focused heading wraps to the last control.
    fireEvent.keyDown(heading, { key: "Tab", shiftKey: true })
    expect(document.activeElement).toBe(screen.getByTestId("apps-add-done"))
    // Plain Tab from the last control wraps to the first (preventDefault branch).
    const done = screen.getByTestId("apps-add-done")
    done.focus()
    expect(document.activeElement).toBe(done)
    fireEvent.keyDown(done, { key: "Tab" })
    expect(document.activeElement).toBe(screen.getByTestId("apps-add-test"))
    // Plain Tab from the heading itself (outside the set) goes to the first.
    heading.focus()
    expect(document.activeElement).toBe(heading)
    fireEvent.keyDown(heading, { key: "Tab" })
    expect(document.activeElement).toBe(screen.getByTestId("apps-add-test"))
  })

  it("keeps probe tool names visible when the post-connect read is unsupported", async () => {
    const user = userEvent.setup()
    mock.toolsQueue = [toolDetail([]), mockError(501, "unsupported")]
    mock.testResult = {
      name: "docs-mcp", status: "ready", error: null, protocolVersion: "fake-1",
      tools: ["probe-only"], toolCount: 1,
    }
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByText("No tools were discovered.")
    await user.click(screen.getByTestId("apps-add-test"))
    expect(await screen.findByText("probe-only")).toBeInTheDocument()
    expect(screen.queryByText("The tool list is not available on this host.")).toBeNull()
  })

  it("drops a stale tools read that resolves after the post-connect reload", async () => {
    const user = userEvent.setup()
    let releaseTools: () => void = () => undefined
    mock.toolsHold = new Promise<void>((resolve) => { releaseTools = resolve })
    // First resolved read (the reload) wins "fresh-tool"; the held initial
    // read resolves later with "stale-tool" and must be dropped whole.
    mock.toolsQueue = [
      toolDetail([{ name: "fresh-tool", classification: "read" }]),
      toolDetail([{ name: "stale-tool", classification: "read" }]),
    ]
    renderAppsPage()
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    await screen.findByRole("heading", { level: 3, name: "docs-mcp" })
    await user.click(screen.getByTestId("apps-add-test"))
    expect(await screen.findByText("fresh-tool")).toBeInTheDocument()
    releaseTools()
    await waitFor(() => expect(screen.queryByText("stale-tool")).toBeNull())
    expect(screen.getByText("fresh-tool")).toBeInTheDocument()
  })

  it("stays honest on a live host: no tools preview and no test step", async () => {
    const user = userEvent.setup()
    mock.mode = "live"
    renderAppsPage(true)
    await openAddDialog(user)
    await fillValidForm(user)
    await user.click(screen.getByTestId("apps-add-submit"))
    expect(await screen.findByText("The tool list is not available on this host.")).toBeInTheDocument()
    expect(screen.getByText("Testing is not available on this host.")).toBeInTheDocument()
    expect(screen.queryByTestId("apps-add-test")).toBeNull()
  })

  it("wraps Tab between the first and last dialog controls", async () => {
    const user = userEvent.setup()
    renderAppsPage()
    const dialog = await openAddDialog(user)
    const submit = screen.getByTestId("apps-add-submit")
    await user.click(screen.getByTestId("apps-add-ack"))
    await user.keyboard("{Tab}")
    // Tabbing from the acknowledgement wraps within the modal (never body).
    expect(document.activeElement).not.toBe(document.body)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(submit).toBeInTheDocument()
  })
})
