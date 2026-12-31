import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/client"
import { CompanionCreateDialog } from "../src/companion/CompanionCreateDialog"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({
  listCompanions: vi.fn(),
  agents: vi.fn(),
  createCompanion: vi.fn(),
}))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

function renderDialog(onClose = vi.fn()) {
  render(
    <I18nProvider initialLocale="en">
      <CompanionCreateDialog onClose={onClose} />
    </I18nProvider>,
  )
  return onClose
}

beforeEach(() => {
  mocks.listCompanions.mockReset().mockResolvedValue([])
  mocks.agents.mockReset().mockResolvedValue([
    { id: "general", name: "General" },
    { id: "build", name: "Build" },
  ])
  mocks.createCompanion.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("companion create dialog", () => {
  it("requires a name and never submits an empty one", async () => {
    const user = userEvent.setup()
    renderDialog()

    await user.click(screen.getByTestId("companion-create-submit"))
    expect(screen.getByTestId("companion-create-name-error")).toHaveTextContent("Enter a name.")
    expect(mocks.createCompanion).not.toHaveBeenCalled()

    await user.type(screen.getByTestId("companion-create-name"), "   ")
    await user.click(screen.getByTestId("companion-create-submit"))
    expect(mocks.createCompanion).not.toHaveBeenCalled()
  })

  it("bounds the name to the contract length", async () => {
    const user = userEvent.setup()
    renderDialog()
    const input = screen.getByTestId("companion-create-name")
    expect(input).toHaveAttribute("maxlength", "80")
  })

  it("offers the host agents and sends the chosen id", async () => {
    const user = userEvent.setup()
    mocks.createCompanion.mockResolvedValue({ id: "c1" })
    renderDialog()

    const agentSelect = screen.getByTestId("companion-create-agent")
    await waitFor(() => expect(agentSelect).toBeEnabled())
    await user.selectOptions(agentSelect, "build")
    await user.type(screen.getByTestId("companion-create-name"), "Mia")
    await user.click(screen.getByTestId("companion-create-submit"))

    await waitFor(() => expect(mocks.createCompanion).toHaveBeenCalledWith({
      displayName: "Mia",
      agentID: "build",
    }))
  })

  it("shows a pending state while the BFF has not answered", async () => {
    const user = userEvent.setup()
    let resolve: (value: unknown) => void = () => undefined
    mocks.createCompanion.mockImplementation(() => new Promise((done) => { resolve = done }))
    renderDialog()

    await user.type(screen.getByTestId("companion-create-name"), "Mia")
    await user.click(screen.getByTestId("companion-create-submit"))
    await waitFor(() =>
      expect(screen.getByTestId("companion-create-submit")).toHaveTextContent("Creating…"),
    )
    expect(screen.getByTestId("companion-create-submit")).toBeDisabled()

    resolve({ id: "c1" })
    await waitFor(() => expect(mocks.createCompanion).toHaveBeenCalledTimes(1))
  })

  it("reports a limit error inline and keeps the dialog open", async () => {
    const user = userEvent.setup()
    mocks.createCompanion.mockRejectedValue(
      new ApiError(409, "limit", "companion_limit"),
    )
    renderDialog()

    await user.type(screen.getByTestId("companion-create-name"), "Mia")
    await user.click(screen.getByTestId("companion-create-submit"))
    expect(await screen.findByTestId("companion-create-error")).toHaveTextContent(
      "Companion limit reached",
    )
    expect(screen.getByTestId("companion-create-dialog")).toBeVisible()
    expect(screen.getByTestId("companion-create-submit")).toBeEnabled()
  })

  it("reports a generic failure without adding anything", async () => {
    const user = userEvent.setup()
    mocks.createCompanion.mockRejectedValue(new Error("boom"))
    renderDialog()

    await user.type(screen.getByTestId("companion-create-name"), "Mia")
    await user.click(screen.getByTestId("companion-create-submit"))
    expect(await screen.findByTestId("companion-create-error")).toHaveTextContent(
      "could not be created",
    )
  })

  it("cancels without creating", async () => {
    const user = userEvent.setup()
    const onClose = renderDialog()

    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(mocks.createCompanion).not.toHaveBeenCalled()
  })

  it("wraps Tab and Shift+Tab between the first and last control", async () => {
    const user = userEvent.setup()
    renderDialog()
    const dialog = screen.getByTestId("companion-create-dialog")
    expect(dialog).toHaveAttribute("role", "dialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    const name = screen.getByTestId("companion-create-name")
    await waitFor(() => expect(name).toHaveFocus())
    const submit = screen.getByTestId("companion-create-submit")

    submit.focus()
    await user.tab()
    expect(name).toHaveFocus()
    await user.tab({ shift: true })
    expect(submit).toHaveFocus()
  })

  it("skips a disabled control in the Tab cycle", async () => {
    const user = userEvent.setup()
    mocks.agents.mockImplementation(() => new Promise(() => undefined))
    renderDialog()
    const name = screen.getByTestId("companion-create-name")
    await waitFor(() => expect(name).toHaveFocus())
    expect(screen.getByTestId("companion-create-agent")).toBeDisabled()

    await user.tab()
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus()
  })

  it("closes on Escape and returns focus to the opener", async () => {
    const opener = document.createElement("button")
    opener.textContent = "opener"
    document.body.append(opener)
    opener.focus()
    function Harness() {
      const [open, setOpen] = useState(true)
      return open ? (
        <CompanionCreateDialog onClose={() => setOpen(false)} />
      ) : (
        <p>closed</p>
      )
    }
    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    )
    const name = screen.getByTestId("companion-create-name")
    await waitFor(() => expect(name).toHaveFocus())

    fireEvent.keyDown(name, { key: "Escape" })
    await waitFor(() => expect(screen.queryByTestId("companion-create-dialog")).toBeNull())
    expect(opener).toHaveFocus()
    opener.remove()
  })
})
