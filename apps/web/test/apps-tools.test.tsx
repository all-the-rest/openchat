import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { McpToolPolicy } from "@openchat/contracts"
import {
  installFetchMock,
  mock,
  mockError,
  renderAppsPage,
  resetMock,
  rowOf,
  serverRowData,
  toolDetailData,
  toolRowData,
} from "./apps-mock"
import { diffMcpTools } from "../src/apps/toolDiff"

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function seedFilesystem(tools: McpToolPolicy[]) {
  mock.fixture.servers = [
    serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
  ]
  mock.toolStore = { filesystem: tools }
}

async function openTools(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  renderAppsPage()
  await user.click(await screen.findByRole("button", { name: "Tools for Filesystem" }))
  return screen.findByTestId("apps-tools-panel")
}

function toolRow(panel: HTMLElement, name: string): HTMLElement {
  const row = within(panel)
    .getAllByTestId("apps-tool")
    .find((element) => element.getAttribute("data-tool-name") === name)
  if (row === undefined) throw new Error(`no tool row for ${name}`)
  return row
}

const requestsTo = (suffix: string) =>
  mock.toolRequests.filter((request) => request.url.endsWith(suffix))

const readFile = (overrides: Partial<McpToolPolicy> = {}) =>
  toolRowData({
    name: "read_file",
    description: "Read a workspace file.",
    classification: "read",
    enabled: true,
    mode: "allow",
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
    ...overrides,
  })

const writeFile = (overrides: Partial<McpToolPolicy> = {}) =>
  toolRowData({
    name: "write_file",
    description: "Write a workspace file.",
    classification: "write",
    enabled: true,
    mode: "ask",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
    },
    ...overrides,
  })

describe("server tool detail (#71)", () => {
  it("renders the inventory with host classifications, exact rules and pending review", async () => {
    const user = userEvent.setup()
    seedFilesystem([
      readFile(),
      writeFile(),
      toolRowData({
        name: "mystery_tool",
        description: "Does something.",
        classification: "banana",
        mode: "allow",
      }),
      toolRowData({
        name: "pending_tool",
        description: "New tool.",
        classification: "read",
        pending: true,
        approved: false,
      }),
    ])
    const panel = await openTools(user)

    expect(within(panel).getAllByTestId("apps-tool")).toHaveLength(4)
    const read = toolRow(panel, "read_file")
    expect(within(read).getByText("Read a workspace file.")).toBeInTheDocument()
    expect(within(read).getByText("read", { exact: true })).toBeInTheDocument()
    expect(within(read).getByTestId("apps-tool-rule")).toHaveTextContent(
      "Always allow: read_file on any resource",
    )
    expect(within(read).getByLabelText("read_file Enabled")).toBeChecked()

    const write = toolRow(panel, "write_file")
    expect(within(write).getByText("write", { exact: true })).toBeInTheDocument()
    expect(within(write).getByTestId("apps-tool-rule")).toHaveTextContent(
      "write_file · write · asks before acting",
    )
    expect(within(write).getByText("Write tools ask before acting by default.")).toBeVisible()

    // A classification outside the fixed read/write vocabulary reads as
    // unknown, never as the raw host word and never upgraded to read/write.
    const mystery = toolRow(panel, "mystery_tool")
    expect(within(mystery).getByText("unknown", { exact: true })).toBeInTheDocument()
    expect(within(mystery).queryByText("banana")).toBeNull()

    const pending = toolRow(panel, "pending_tool")
    expect(within(pending).getByTestId("apps-tool-pending")).toHaveTextContent("Pending review")
    expect(within(pending).getByLabelText("pending_tool Disabled")).toBeDisabled()
    expect(within(pending).queryByRole("button", { name: "Run pending_tool" })).toBeNull()
    const review = panel.querySelector('[data-testid="apps-tools-review"]')
    expect(review).not.toBeNull()
    expect(within(review as HTMLElement).getByRole("button", { name: "Approve pending_tool" })).toBeVisible()
  })

  it("toggles through the host answer without optimistic state and restores focus", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    let release!: () => void
    mock.patchHold = new Promise<void>((resolve) => {
      release = resolve
    })
    const panel = await openTools(user)
    const checkbox = within(toolRow(panel, "read_file")).getByLabelText("read_file Enabled")

    await user.click(checkbox)
    await waitFor(() => expect(checkbox).toBeDisabled())
    // While the PATCH is in flight the row still shows the host's last state.
    expect(checkbox).toBeChecked()

    release()
    await waitFor(() => expect(checkbox).toBeEnabled())
    expect(checkbox).not.toBeChecked()
    expect(document.activeElement).toBe(checkbox)
    expect(requestsTo("/tools/read_file")).toEqual([
      expect.objectContaining({ method: "PATCH", body: { enabled: false } }),
    ])
    expect(mock.toolStore.filesystem?.[0]?.enabled).toBe(false)
  })

  it("shows the refresh diff groups and approves without enabling", async () => {
    const user = userEvent.setup()
    seedFilesystem([
      readFile(),
      writeFile(),
      toolRowData({
        name: "stat_file",
        description: "Show metadata for a workspace file.",
        classification: "read",
        enabled: true,
        mode: "allow",
      }),
    ])
    mock.refreshQueue = [
      toolDetailData("filesystem", [
        readFile(),
        writeFile({
          description: "Overwrite a workspace file.",
          enabled: false,
          pending: true,
          approved: false,
        }),
        toolRowData({
          name: "list_directory",
          description: "List a workspace directory.",
          classification: "read",
          mode: "ask",
          pending: true,
          approved: false,
        }),
      ]),
    ]
    const panel = await openTools(user)
    await user.click(within(panel).getByRole("button", { name: "Refresh tools" }))

    const review = await screen.findByTestId("apps-tools-review")
    expect(within(review).getByText("Added")).toBeVisible()
    expect(within(review).getByText("Changed")).toBeVisible()
    expect(within(review).getByText("Removed")).toBeVisible()
    // Added/changed names also appear in the pending list, hence getAllBy.
    expect(within(review).getAllByText("list_directory").length).toBeGreaterThan(0)
    expect(within(review).getByText(/Overwrite a workspace file/)).toBeVisible()
    expect(within(review).getByText("stat_file")).toBeVisible()
    expect(within(review).getAllByTestId("apps-tools-diff-item")).toHaveLength(3)
    // The removed tool is gone from the inventory itself.
    expect(
      within(within(panel).getByTestId("apps-tools-list")).queryByText("stat_file"),
    ).toBeNull()
    const write = toolRow(panel, "write_file")
    expect(within(write).getByTestId("apps-tool-pending")).toBeVisible()
    expect(within(write).getByLabelText("write_file Disabled")).toBeDisabled()

    // Approving one tool keeps the diff groups while another still awaits.
    await user.click(within(review).getByRole("button", { name: "Approve write_file" }))
    await waitFor(() =>
      expect(within(toolRow(panel, "write_file")).queryByTestId("apps-tool-pending")).toBeNull(),
    )
    expect(screen.getByTestId("apps-tools-review")).toBeVisible()
    expect(
      within(screen.getByTestId("apps-tools-review")).getAllByTestId("apps-tools-diff-item"),
    ).toHaveLength(3)

    await user.click(
      within(screen.getByTestId("apps-tools-review")).getByRole("button", {
        name: "Approve list_directory",
      }),
    )
    await waitFor(() => expect(screen.queryByTestId("apps-tools-review")).toBeNull())
    expect(requestsTo("/tools/approve")).toEqual([
      expect.objectContaining({ method: "POST", body: { tools: ["write_file"] } }),
      expect.objectContaining({ method: "POST", body: { tools: ["list_directory"] } }),
    ])
    // Approval is not enablement: both tools remain disabled until toggled.
    expect(within(toolRow(panel, "write_file")).getByLabelText("write_file Disabled")).not.toBeChecked()
    expect(
      within(toolRow(panel, "list_directory")).getByLabelText("list_directory Disabled"),
    ).not.toBeChecked()
    expect(within(panel).getByTestId("apps-tools-status")).toHaveTextContent("Pending tools approved")
  })

  it("changes permission modes and shows the exact resulting rule", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile(), writeFile()])
    const panel = await openTools(user)

    const writeSelect = within(toolRow(panel, "write_file")).getByLabelText(
      "Permission for write_file",
    )
    await user.selectOptions(writeSelect, "block")
    await waitFor(() =>
      expect(within(toolRow(panel, "write_file")).getByTestId("apps-tool-rule")).toHaveTextContent(
        "write_file · write · never runs",
      ),
    )
    expect(requestsTo("/tools/write_file")).toEqual([
      expect.objectContaining({ method: "PATCH", body: { mode: "block" } }),
    ])

    const readSelect = within(toolRow(panel, "read_file")).getByLabelText(
      "Permission for read_file",
    )
    await user.selectOptions(readSelect, "ask")
    const read = toolRow(panel, "read_file")
    await waitFor(() =>
      expect(within(read).getByTestId("apps-tool-rule")).toHaveTextContent(
        "read_file · read · asks before acting",
      ),
    )
    expect(
      within(read).getByText("A read tool set to ask still needs approval before it runs."),
    ).toBeVisible()
  })

  it("announces a genuinely empty inventory", async () => {
    const user = userEvent.setup()
    seedFilesystem([])
    const panel = await openTools(user)
    expect(await within(panel).findByText("No tools are available for this server.")).toBeVisible()
  })

  it("retries a failed load and parks focus on the panel", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    mock.toolsFailure = mockError(502, "unavailable")
    const panel = await openTools(user)
    const retry = await within(panel).findByRole("button", { name: "Retry" })
    expect(panel).toHaveTextContent("The tool list could not be loaded.")

    mock.toolsFailure = null
    await user.click(retry)
    expect(await within(panel).findByText("read_file")).toBeVisible()
    await waitFor(() => expect(document.activeElement).toBe(panel))
  })

  it("learns an unsupported inventory: the affordance disappears, focus lands on the badge", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    mock.toolsFailure = mockError(501, "unsupported")
    renderAppsPage()
    await user.click(await screen.findByRole("button", { name: "Tools for Filesystem" }))

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Tools for Filesystem" })).toBeNull(),
    )
    expect(document.activeElement).toBe(
      within(rowOf("Filesystem")).getByTestId("apps-server-status"),
    )
  })

  it("keeps focus on the badge when unsupported lands after a mid-flight collapse", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    mock.patchFailure = mockError(501, "unsupported")
    let release!: () => void
    mock.patchHold = new Promise<void>((resolve) => {
      release = resolve
    })
    const panel = await openTools(user)
    const checkbox = within(toolRow(panel, "read_file")).getByLabelText("read_file Enabled")
    await user.click(checkbox)
    await waitFor(() => expect(checkbox).toBeDisabled())
    // Collapse while the PATCH is in flight: the panel (and its park
    // target) unmounts before the 501 settles.
    await user.click(screen.getByRole("button", { name: "Tools for Filesystem" }))
    expect(screen.queryByTestId("apps-tools-panel")).toBeNull()

    release()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Tools for Filesystem" })).toBeNull(),
    )
    expect(document.activeElement).toBe(
      within(rowOf("Filesystem")).getByTestId("apps-server-status"),
    )
    expect(document.activeElement).not.toBe(document.body)
  })

  it("reverts to the host state when a toggle patch fails, keeping focus on the control", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    mock.patchFailure = mockError(502, "unavailable")
    const panel = await openTools(user)
    const checkbox = within(toolRow(panel, "read_file")).getByLabelText("read_file Enabled")
    await user.click(checkbox)

    expect(await within(panel).findByText("The host did not answer.")).toBeVisible()
    await waitFor(() => expect(checkbox).toBeEnabled())
    expect(checkbox).toBeChecked()
    await waitFor(() => expect(document.activeElement).toBe(checkbox))
  })

  it("diffs fingerprint-only and schema-only changes (pure)", () => {
    const base = toolRowData({ name: "a", fingerprint: "f1", inputSchema: { type: "object" } })
    const same = diffMcpTools([base], [{ ...base }])
    expect(same).toEqual({ added: [], changed: [], removed: [] })
    expect(diffMcpTools([base], [{ ...base, fingerprint: "f2" }]).changed).toEqual([
      expect.objectContaining({ name: "a" }),
    ])
    const schemaChanged = diffMcpTools([base], [
      { ...base, inputSchema: { type: "object", properties: { x: { type: "string" } } } },
    ])
    expect(schemaChanged.changed).toHaveLength(1)

    // A pending tool departing from the host's approved snapshot counts
    // as changed even when the held pair itself is unchanged since load.
    const pending = toolRowData({
      name: "p",
      description: "New text.",
      classification: "write",
      pending: true,
      approved: false,
      approvedDescription: "Old text.",
      approvedClassification: "write",
    })
    expect(diffMcpTools([pending], [{ ...pending }]).changed).toHaveLength(1)
    const pendingClass = { ...pending, approvedDescription: "New text.", approvedClassification: "read" }
    expect(diffMcpTools([pendingClass], [{ ...pendingClass }]).changed).toHaveLength(1)
    const pendingSame = { ...pending, approvedDescription: "New text." }
    expect(diffMcpTools([pendingSame], [{ ...pendingSame }]).changed).toHaveLength(0)
  })

  it("restores focus to the mode select after a held patch and announces the save", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    let release!: () => void
    mock.patchHold = new Promise<void>((resolve) => {
      release = resolve
    })
    const panel = await openTools(user)
    const select = within(toolRow(panel, "read_file")).getByLabelText("Permission for read_file")
    await user.selectOptions(select, "ask")
    await waitFor(() => expect(select).toBeDisabled())
    expect(document.activeElement).toBe(screen.getByTestId("apps-tools-status"))

    release()
    await waitFor(() => expect(select).toBeEnabled())
    expect(document.activeElement).toBe(select)
    expect(screen.getByTestId("apps-tools-status")).toHaveTextContent("Permission saved.")
    expect(within(toolRow(panel, "read_file")).getByTestId("apps-tool-rule")).toHaveTextContent(
      "asks before acting",
    )
  })

})
