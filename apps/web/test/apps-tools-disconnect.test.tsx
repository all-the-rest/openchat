import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { McpToolPolicy } from "@openchat/contracts"
import {
  fetchMock,
  installFetchMock,
  mock,
  renderAppsPage,
  resetMock,
  rowOf,
  serverRowData,
  toolDetailData,
  toolRowData,
} from "./apps-mock"
import { ServerTools } from "../src/apps/ServerTools"
import { I18nProvider } from "../src/i18n/provider"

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

const toolGetCount = () =>
  fetchMock.mock.calls.filter(
    ([input, init]) =>
      String(input).endsWith("/tools") &&
      ((init as RequestInit | undefined)?.method ?? "GET") === "GET",
  ).length

/**
 * Disconnects, then immediately re-focuses `refocus` synchronously —
 * before the async disconnect settles — because jsdom focuses the
 * clicked button. The status flip (and the reset effect) lands later,
 * with focus wherever this helper left it.
 */
const disconnectFilesystem = (refocus?: HTMLElement) => {
  within(rowOf("Filesystem"))
    .getByRole("button", { name: "Disconnect Filesystem" })
    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
  refocus?.focus()
}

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

describe("server tool detail disconnect epochs (#71)", () => {
  it("clears the panel on disconnect and re-reads fresh on re-expand", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    const panel = await openTools(user)
    expect(within(panel).getByText("Read a workspace file.")).toBeVisible()
    expect(toolGetCount()).toBe(1)

    mock.toolStore = { filesystem: [readFile({ description: "Fresh from host." })] }
    disconnectFilesystem()
    await waitFor(() => expect(screen.queryByTestId("apps-tools-panel")).toBeNull())

    await user.click(screen.getByRole("button", { name: "Tools for Filesystem" }))
    const reopened = await screen.findByTestId("apps-tools-panel")
    expect(await within(reopened).findByText("Fresh from host.")).toBeVisible()
    expect(toolGetCount()).toBe(2)
  })

  it("drops an in-flight load that completes after a disconnect", async () => {
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    let release!: () => void
    mock.toolsHold = new Promise<void>((resolve) => {
      release = resolve
    })
    renderAppsPage()
    const toggle = await screen.findByRole("button", { name: "Tools for Filesystem" })
    await user.click(toggle)
    expect(await screen.findByTestId("apps-tools-panel")).toBeVisible()
    expect(toolGetCount()).toBe(1)

    disconnectFilesystem(toggle)
    await waitFor(() => expect(screen.queryByTestId("apps-tools-panel")).toBeNull())

    await act(async () => {
      release()
    })
    expect(screen.queryByTestId("apps-tools-panel")).toBeNull()
    expect(screen.queryByText("Permission saved.")).toBeNull()
    // Focus is never dropped to <body> (the page's own settle restore may
    // legitimately land it on the disconnect button instead of the toggle).
    expect(document.activeElement).not.toBe(document.body)

    await user.click(toggle)
    const reopened = await screen.findByTestId("apps-tools-panel")
    expect(await within(reopened).findByText("Read a workspace file.")).toBeVisible()
    expect(toolGetCount()).toBe(2)
  })

  it("drops an in-flight mode patch that completes after a disconnect", async () => {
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

    disconnectFilesystem()
    await waitFor(() => expect(screen.queryByTestId("apps-tools-panel")).toBeNull())

    await act(async () => {
      release()
    })
    expect(screen.queryByTestId("apps-tools-panel")).toBeNull()
    expect(screen.queryByText("Permission saved.")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Tools for Filesystem" }))
    const reopened = await screen.findByTestId("apps-tools-panel")
    expect(await within(reopened).findByText("Read a workspace file.")).toBeVisible()
    // The host applied the patch; the dropped completion only lost its
    // local effects (no resurrected detail, no saved notice).
    expect(
      within(toolRow(reopened, "read_file")).getByLabelText("Permission for read_file"),
    ).toHaveValue("ask")
  })

  it("moves focus to the expand toggle when the status flip collapses the panel around it", async () => {
    // Direct prop flip (not the page disconnect flow, whose own
    // settle-time restore legitimately re-focuses its button afterwards):
    // the reset effect itself must not drop focus to <body>.
    const user = userEvent.setup()
    seedFilesystem([readFile()])
    const server = (status: "connected" | "pending") =>
      serverRowData({ name: "filesystem", title: "Filesystem", status })
    const tree = (status: "connected" | "pending") => (
      <I18nProvider initialLocale="en">
        <ul>
          <li>
            <ServerTools server={server(status)} serverLabel="Filesystem" onUnsupported={() => {}} />
          </li>
        </ul>
      </I18nProvider>
    )
    const { rerender } = render(tree("connected"))
    await user.click(await screen.findByRole("button", { name: "Tools for Filesystem" }))
    const panel = await screen.findByTestId("apps-tools-panel")
    const select = within(toolRow(panel, "read_file")).getByLabelText("Permission for read_file")
    select.focus()
    expect(document.activeElement).toBe(select)

    rerender(tree("pending"))
    await waitFor(() => expect(screen.queryByTestId("apps-tools-panel")).toBeNull())
    expect(document.activeElement).toBe(screen.getByTestId("apps-tools-toggle"))
    expect(document.activeElement).not.toBe(document.body)
  })

  it("renders the removed-only wording after a removal-only refresh, with no approvals", async () => {
    const user = userEvent.setup()
    seedFilesystem([
      readFile(),
      toolRowData({
        name: "stat_file",
        description: "Stat a workspace file.",
        classification: "read",
        enabled: true,
      }),
    ])
    mock.refreshQueue = [toolDetailData("filesystem", [readFile()])]
    const panel = await openTools(user)
    await user.click(within(panel).getByRole("button", { name: "Refresh tools" }))

    const review = await screen.findByTestId("apps-tools-review")
    expect(
      within(review).getByText("Removed tools are no longer available and cannot be approved."),
    ).toBeVisible()
    expect(within(review).getByText("Removed", { exact: true })).toBeVisible()
    expect(within(review).queryByRole("button", { name: /Approve/ })).toBeNull()
    expect(panel.querySelector('[data-tool-name="stat_file"]')).toBeNull()
  })

})
