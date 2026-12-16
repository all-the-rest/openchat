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
  serverRowData,
  toolDetailData,
  toolRowData,
} from "./apps-mock"

beforeEach(() => {
  resetMock()
  installFetchMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

type User = ReturnType<typeof userEvent.setup>

function seed(tools: McpToolPolicy[]) {
  mock.fixture.servers = [
    serverRowData({ name: "filesystem", title: "Filesystem", status: "connected" }),
  ]
  mock.toolStore = { filesystem: tools }
}

async function openRunForm(user: User, tool: string): Promise<HTMLElement> {
  renderAppsPage()
  await user.click(await screen.findByRole("button", { name: "Tools for Filesystem" }))
  const panel = await screen.findByTestId("apps-tools-panel")
  const row = within(panel)
    .getAllByTestId("apps-tool")
    .find((element) => element.getAttribute("data-tool-name") === tool)
  if (row === undefined) throw new Error(`no tool row for ${tool}`)
  await user.click(within(row).getByRole("button", { name: `Run ${tool}` }))
  return within(row).getByTestId("apps-tool-run-form")
}

const runRequests = () => mock.toolRequests.filter((r) => r.url.endsWith("/run"))

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
})

describe("running a tool from the detail (#71)", () => {
  it("builds arguments from a string/number/boolean/enum schema and shows the result", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "mixed",
        description: "Mixed arguments.",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema(
          {
            label: { type: "string" },
            count: { type: "number" },
            flag: { type: "boolean" },
            flavour: { type: "string", enum: ["fast", "slow"] },
          },
          ["label"],
        ),
      }),
    ])
    const form = await openRunForm(user, "mixed")
    await user.type(within(form).getByLabelText(/label/), "hello")
    await user.type(within(form).getByLabelText(/count/), "42")
    await user.click(within(form).getByLabelText(/flag/))
    await user.selectOptions(within(form).getByLabelText(/flavour/), "slow")
    await user.click(within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ }))

    const result = await within(form).findByTestId("apps-tool-run-result")
    expect(result).toHaveTextContent("hello")
    expect(result).toHaveTextContent("42")
    expect(runRequests()).toEqual([
      expect.objectContaining({
        method: "POST",
        body: {
          arguments: { label: "hello", count: 42, flag: true, flavour: "slow" },
        },
      }),
    ])
    // The page never claims approval on the owner's behalf.
    expect(runRequests()[0]?.body).not.toHaveProperty("approved")
  })

  it("surfaces the approval path for an ask-mode tool and runs nothing", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "write_file",
        classification: "write",
        enabled: true,
        mode: "ask",
        inputSchema: schema({ path: { type: "string" } }, ["path"]),
      }),
    ])
    const form = await openRunForm(user, "write_file")
    await user.type(within(form).getByLabelText(/path/), "notes.txt")
    await user.click(within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ }))

    const error = await within(form).findByTestId("apps-tool-run-error")
    expect(error).toHaveTextContent("asks before acting"); expect(error).toHaveTextContent("Nothing was run")
    const link = within(error).getByTestId("apps-tool-run-approvals-link")
    expect(link).toHaveTextContent("Open Approvals"); expect(link).toHaveAttribute("href", "/approvals")
    expect(within(form).queryByTestId("apps-tool-run-result")).toBeNull()
    expect(runRequests()).toHaveLength(1)
    expect(runRequests()[0]?.body).not.toHaveProperty("approved")
  })

  it("surfaces a blocked write tool without executing it (backend refuses)", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "write_file",
        classification: "write",
        enabled: true,
        mode: "block",
        inputSchema: schema({ path: { type: "string" } }, ["path"]),
      }),
    ])
    const form = await openRunForm(user, "write_file")
    await user.type(within(form).getByLabelText(/path/), "notes.txt")
    await user.click(within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ }))

    const error = await within(form).findByTestId("apps-tool-run-error")
    expect(error).toHaveTextContent("blocked by its permission")
    expect(error).toHaveTextContent("Nothing was run")
    expect(within(form).queryByTestId("apps-tool-run-result")).toBeNull()
    // Pinned contract: the UI submits and the host policy refuses (409);
    // no result is ever rendered for a blocked tool.
    expect(runRequests()).toHaveLength(1)
  })

  it("renders a successful result as plain text, never HTML", async () => {
    const user = userEvent.setup()
    mock.runResult = { html: "<b>bold</b>", note: "<script>alert(1)</script>" }
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.type(within(form).getByLabelText(/path/), "a.ts")
    await user.click(within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ }))

    const result = await within(form).findByTestId("apps-tool-run-result")
    expect(result).toHaveTextContent("<b>bold</b>")
    expect(result.querySelector("b")).toBeNull()
    expect(result.querySelector("script")).toBeNull()
  })

  it("maps a run failure by fixed code and never shows upstream text", async () => {
    const user = userEvent.setup()
    mock.runFailure = mockError(502, "unavailable")
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.type(within(form).getByLabelText(/path/), "a.ts")
    await user.click(within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ }))

    expect(await within(form).findByTestId("apps-tool-run-error")).toHaveTextContent(
      "The host did not answer.",
    )
    expect(document.body.textContent).not.toContain("do-not-show")
  })

  it("refuses a schema it cannot enter instead of faking a form", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "nested_tool",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({
          nested: { type: "object", properties: { x: { type: "string" } } },
        }),
      }),
    ])
    const form = await openRunForm(user, "nested_tool")
    expect(within(form).getByText(/cannot be entered here/)).toBeVisible()
    expect(within(form).queryByRole("button", { name: /^Run nested_tool$/ })).toBeNull()
    expect(runRequests()).toEqual([])
  })

  it("validates required fields before anything is submitted", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }, ["path"]),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.click(within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ }))
    const field = within(form).getByLabelText(/path/)
    expect(await within(form).findByText("Enter a value for path.")).toBeVisible()
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAttribute("aria-required", "true")
    const errorID = field.getAttribute("aria-describedby")
    expect(errorID).toBeTruthy()
    expect(document.getElementById(errorID ?? "")?.textContent).toBe("Enter a value for path.")
    await waitFor(() => expect(document.activeElement).toBe(field))
    expect(runRequests()).toEqual([])

    // Editing the field clears its error (and the aria wiring with it).
    await user.type(field, "a.ts")
    await waitFor(() => expect(field).not.toHaveAttribute("aria-invalid"))
    expect(within(form).queryByText("Enter a value for path.")).toBeNull()
  })

  it("offers no run for a disabled tool", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: false,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    renderAppsPage()
    await user.click(await screen.findByRole("button", { name: "Tools for Filesystem" }))
    const panel = await screen.findByTestId("apps-tools-panel")
    expect(within(panel).queryByRole("button", { name: "Run read_file" })).toBeNull()
  })

  it("returns focus to the Run opener when the form closes", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.click(within(form).getByRole("button", { name: "Close run form for read_file" }))
    await waitFor(() => expect(within(form).queryByTestId("apps-tool-run-form")).toBeNull())
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Run read_file" }),
    )
    expect(document.activeElement).not.toBe(document.body)
  })

  it("parks focus on the panel status while a run is busy, then restores the submit button", async () => {
    const user = userEvent.setup()
    let release!: () => void
    mock.runHold = new Promise<void>((resolve) => {
      release = resolve
    })
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.type(within(form).getByLabelText(/path/), "a.ts")
    const submit = within(form).getByRole("button", { name: /^Run (read_file|write_file|mixed)$/ })
    await user.click(submit)
    await waitFor(() => expect(submit).toBeDisabled())
    expect(document.activeElement).toBe(screen.getByTestId("apps-tools-status"))

    release()
    expect(await within(form).findByTestId("apps-tool-run-result")).toBeVisible()
    await waitFor(() => expect(document.activeElement).toBe(submit))
  })

  it("surfaces a failed re-read after a refusal, and its retry syncs", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "ask",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.type(within(form).getByLabelText(/path/), "a.ts")
    // The refusal triggers a re-read; make that one read fail once.
    mock.toolsQueue = [mockError(502, "unavailable")]
    await user.click(within(form).getByRole("button", { name: "Run read_file" }))

    expect(await within(form).findByTestId("apps-tool-run-error")).toBeVisible()
    const panel = screen.getByTestId("apps-tools-panel")
    await waitFor(() =>
      expect(screen.getByTestId("apps-tools-status")).toHaveTextContent(
        "could not be re-read",
      ),
    )
    const retry = within(panel).getByRole("button", { name: "Retry" })
    await user.click(retry)

    await waitFor(() =>
      expect(screen.getByTestId("apps-tools-status")).not.toHaveTextContent("could not be re-read"),
    )
    expect(within(panel).queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("names a vanished tool after a 404 re-read and clears its run form", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "allow",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.type(within(form).getByLabelText(/path/), "a.ts")
    // The tool disappears host-side between the read and the run.
    mock.toolStore = { filesystem: [] }
    await user.click(within(form).getByRole("button", { name: "Run read_file" }))

    await waitFor(() =>
      expect(screen.getByTestId("apps-tools-status")).toHaveTextContent(
        "The tool read_file is no longer available.",
      ),
    )
    const panel = screen.getByTestId("apps-tools-panel")
    expect(within(panel).queryByTestId("apps-tool-run-form")).toBeNull()
    expect(within(panel).queryAllByTestId("apps-tool")).toHaveLength(0)
  })

  it("words a 409 by the refreshed row when the host mode moved (ask -> block)", async () => {
    const user = userEvent.setup()
    seed([
      toolRowData({
        name: "read_file",
        classification: "read",
        enabled: true,
        mode: "ask",
        inputSchema: schema({ path: { type: "string" } }),
      }),
    ])
    const form = await openRunForm(user, "read_file")
    await user.type(within(form).getByLabelText(/path/), "a.ts")
    // The refusal re-read answers a row whose mode moved to block.
    mock.toolsQueue = [
      toolDetailData("filesystem", [
        toolRowData({
          name: "read_file",
          classification: "read",
          enabled: true,
          mode: "block",
          inputSchema: schema({ path: { type: "string" } }),
        }),
      ]),
    ]
    await user.click(within(form).getByRole("button", { name: "Run read_file" }))

    const error = await within(form).findByTestId("apps-tool-run-error")
    expect(error).toHaveTextContent("blocked by its permission")
    expect(error).not.toHaveTextContent("asks before acting")
    const panel = screen.getByTestId("apps-tools-panel")
    const row = within(panel)
      .getAllByTestId("apps-tool")
      .find((element) => element.getAttribute("data-tool-name") === "read_file")
    if (row === undefined) throw new Error("read_file row missing after re-read")
    expect(within(row).getByTestId("apps-tool-rule")).toHaveTextContent("never runs")
  })
})
