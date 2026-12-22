import type { PetRecord } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { PetEditDialog } from "../src/settings/PetEditDialog"

const mocks = vi.hoisted(() => ({
  petsApi: {
    listPets: vi.fn(),
    uploadPet: vi.fn(),
    petSheetUrl: vi.fn((id: string) => `/api/pets/${id}/sheet`),
    updatePet: vi.fn(),
    deletePet: vi.fn(),
  },
}))

vi.mock("../src/api/pets", () => ({ petsApi: mocks.petsApi }))

const mia: PetRecord = {
  id: "pet_1",
  name: "Mia",
  description: "A small cat",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function renderDialog(onClose = vi.fn()) {
  render(
    <I18nProvider initialLocale="en">
      <PetEditDialog pet={mia} onClose={onClose} />
    </I18nProvider>,
  )
  return onClose
}

beforeEach(() => {
  for (const fn of Object.values(mocks.petsApi)) fn.mockReset()
  mocks.petsApi.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  mocks.petsApi.listPets.mockResolvedValue([mia])
})

describe("pet edit dialog", () => {
  it("prefills the record and saves the trimmed name with the description", async () => {
    const user = userEvent.setup()
    mocks.petsApi.updatePet.mockResolvedValue({ ...mia, name: "Mia 2" })
    const onClose = renderDialog()

    expect(screen.getByTestId("pet-edit-name")).toHaveValue("Mia")
    expect(screen.getByTestId("pet-edit-description")).toHaveValue("A small cat")

    await user.clear(screen.getByTestId("pet-edit-name"))
    await user.type(screen.getByTestId("pet-edit-name"), "  Mia 2  ")
    fireEvent.change(screen.getByTestId("pet-edit-description"), {
      target: { value: "A big cat" },
    })
    await user.click(screen.getByTestId("pet-edit-save"))

    await waitFor(() =>
      expect(mocks.petsApi.updatePet).toHaveBeenCalledWith("pet_1", {
        name: "Mia 2",
        description: "A big cat",
      }),
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("counts the description and blocks saving over 500 characters", () => {
    renderDialog()
    const description = screen.getByTestId("pet-edit-description")
    const counter = screen.getByTestId("pet-description-counter")

    expect(counter).toHaveTextContent("11/500 characters")
    fireEvent.change(description, { target: { value: "x".repeat(500) } })
    expect(counter).toHaveTextContent("500/500 characters")
    expect(screen.queryByTestId("pet-description-error")).not.toBeInTheDocument()
    expect(screen.getByTestId("pet-edit-save")).toBeEnabled()

    fireEvent.change(description, { target: { value: "x".repeat(501) } })
    expect(counter).toHaveTextContent("501/500 characters")
    expect(screen.getByTestId("pet-description-error")).toHaveTextContent("too long")
    expect(screen.getByTestId("pet-edit-save")).toBeDisabled()

    fireEvent.change(description, { target: { value: "x".repeat(500) } })
    expect(screen.getByTestId("pet-edit-save")).toBeEnabled()
  })

  it("discards the draft on cancel", async () => {
    const user = userEvent.setup()
    const onClose = renderDialog()

    await user.clear(screen.getByTestId("pet-edit-name"))
    await user.type(screen.getByTestId("pet-edit-name"), "Discarded")
    await user.click(screen.getByRole("button", { name: "Cancel" }))

    expect(mocks.petsApi.updatePet).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("requires a name and never submits an empty one", async () => {
    const user = userEvent.setup()
    renderDialog()

    await user.clear(screen.getByTestId("pet-edit-name"))
    await user.click(screen.getByTestId("pet-edit-save"))

    expect(screen.getByTestId("pet-edit-name-error")).toHaveTextContent("Enter a name.")
    expect(mocks.petsApi.updatePet).not.toHaveBeenCalled()
  })

  it("focuses the name field and restores the trigger on close", () => {
    const trigger = document.createElement("button")
    document.body.append(trigger)
    trigger.focus()
    const view = render(
      <I18nProvider initialLocale="en">
        <PetEditDialog pet={mia} onClose={vi.fn()} />
      </I18nProvider>,
    )
    expect(screen.getByTestId("pet-edit-name")).toHaveFocus()
    view.unmount()
    expect(trigger).toHaveFocus()
    trigger.remove()
  })

  it("keeps the dialog open with an error when saving fails", async () => {
    const user = userEvent.setup()
    mocks.petsApi.updatePet.mockRejectedValue(new Error("boom"))
    const onClose = renderDialog()

    await user.click(screen.getByTestId("pet-edit-save"))

    expect(await screen.findByTestId("pet-edit-error")).toHaveTextContent(
      "The pet could not be saved.",
    )
    expect(screen.getByTestId("pet-edit-dialog")).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("wraps Tab and Shift+Tab between the first and last control", async () => {
    const user = userEvent.setup()
    renderDialog()
    const dialog = screen.getByTestId("pet-edit-dialog")
    expect(dialog).toHaveAttribute("role", "dialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    const name = screen.getByTestId("pet-edit-name")
    expect(name).toHaveFocus()
    const save = screen.getByTestId("pet-edit-save")

    save.focus()
    await user.tab()
    expect(name).toHaveFocus()
    await user.tab({ shift: true })
    expect(save).toHaveFocus()
  })

  it("pulls Tab back into the panel when focus fell to the page behind", async () => {
    const user = userEvent.setup()
    renderDialog()
    const name = screen.getByTestId("pet-edit-name")
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.body).toHaveFocus()

    await user.tab()
    expect(name).toHaveFocus()
  })

  it("skips the disabled save button in the Tab cycle", async () => {
    const user = userEvent.setup()
    renderDialog()
    const description = screen.getByTestId("pet-edit-description")
    fireEvent.change(description, { target: { value: "x".repeat(501) } })
    expect(screen.getByTestId("pet-edit-save")).toBeDisabled()

    description.focus()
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
      return open ? <PetEditDialog pet={mia} onClose={() => setOpen(false)} /> : <p>closed</p>
    }
    render(
      <I18nProvider initialLocale="en">
        <Harness />
      </I18nProvider>,
    )
    const name = screen.getByTestId("pet-edit-name")
    expect(name).toHaveFocus()

    fireEvent.keyDown(name, { key: "Escape" })
    await waitFor(() => expect(screen.queryByTestId("pet-edit-dialog")).toBeNull())
    expect(opener).toHaveFocus()
    opener.remove()
  })
})
