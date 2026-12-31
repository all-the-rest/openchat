import type { Companion, PetRecord } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { readDraft } from "../src/chat/drafts"
import { PetSelectionDialog } from "../src/companion/PetSelectionDialog"
import { I18nProvider } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

const mocks = vi.hoisted(() => ({
  petsApi: {
    listPets: vi.fn(),
    petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
    updatePet: vi.fn(),
    deletePet: vi.fn(),
    uploadPet: vi.fn(),
  },
  api: {
    listCompanions: vi.fn(),
    updateCompanion: vi.fn(),
    createCompanion: vi.fn(),
    deleteCompanion: vi.fn(),
  },
}))

vi.mock("../src/api/pets", () => ({ petsApi: mocks.petsApi }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: { ...actual.api, ...mocks.api } }
})

const mia: PetRecord = {
  id: "pet_1",
  name: "Mia",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function companion(overrides: Partial<Companion> = {}): Companion {
  return {
    id: "c1",
    agentID: "general",
    sessionID: "ses_1",
    displayName: "Kai",
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
    ...overrides,
  }
}

function renderDialog(record = companion(), onClose = vi.fn()) {
  const view = render(
    <I18nProvider initialLocale="en">
      <MotionProvider>
        <PetSelectionDialog companion={record} onClose={onClose} />
      </MotionProvider>
    </I18nProvider>,
  )
  return { onClose, view }
}

/** The tile button for one pet id (the list is not ordered by id). */
function tile(petID: string): HTMLElement {
  const found = screen
    .getAllByTestId("pet-choice")
    .find((choice) => choice.dataset.petId === petID)
  if (!found) throw new Error(`no tile for ${petID}`)
  return found
}

function preview(): HTMLElement {
  const sprite = screen.getByTestId("pet-selection-preview").querySelector(".pet-sprite")
  if (!(sprite instanceof HTMLElement)) throw new Error("no preview sprite")
  return sprite
}

beforeEach(() => {
  for (const fn of Object.values(mocks.petsApi)) fn.mockReset()
  for (const fn of Object.values(mocks.api)) fn.mockReset()
  mocks.petsApi.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  mocks.petsApi.listPets.mockResolvedValue([])
  mocks.api.listCompanions.mockResolvedValue([])
  mocks.api.updateCompanion.mockResolvedValue(companion())
})

describe("pet selection dialog", () => {
  it("lists the preset and the owner's pets with the stored pet selected", async () => {
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderDialog(companion({ petID: "pet_1" }))

    await screen.findByText("Mia")
    expect(tile("preset:cat")).toHaveAttribute("aria-pressed", "false")
    expect(tile("pet_1")).toHaveAttribute("aria-pressed", "true")
    expect(preview().style.backgroundImage).toContain("/api/pets/pet_1/sheet")
    expect(screen.queryByTestId("pet-selection-save")).toBeNull()
  })

  it("previews a tile immediately and marks it without extra layout", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderDialog()

    await screen.findByText("Mia")
    const before = tile("preset:cat").children.length
    await user.click(tile("pet_1"))

    expect(preview().style.backgroundImage).toContain("/api/pets/pet_1/sheet")
    expect(tile("pet_1")).toHaveAttribute("aria-pressed", "true")
    expect(tile("preset:cat")).toHaveAttribute("aria-pressed", "false")
    expect(tile("pet_1").className).toContain("ring-2")
    expect(tile("pet_1").children).toHaveLength(before)
  })

  it("shows Save only while there is a committed change", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderDialog()

    await screen.findByText("Mia")
    expect(screen.queryByTestId("pet-selection-save")).toBeNull()

    await user.click(tile("pet_1"))
    expect(screen.getByTestId("pet-selection-save")).toBeInTheDocument()

    await user.click(tile("preset:cat"))
    expect(screen.queryByTestId("pet-selection-save")).toBeNull()

    await user.type(screen.getByTestId("pet-selection-nickname"), "Mimi")
    expect(screen.getByTestId("pet-selection-save")).toBeInTheDocument()
  })

  it("saves the selection through the shared Companion update and closes", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    const { onClose } = renderDialog()

    await screen.findByText("Mia")
    await user.click(tile("pet_1"))
    await user.click(screen.getByTestId("pet-selection-save"))

    await waitFor(() => expect(mocks.api.updateCompanion).toHaveBeenCalledWith("c1", { petID: "pet_1" }))
    expect(onClose).toHaveBeenCalled()
  })

  it("sends a changed nickname in the same patch", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderDialog(companion({ petID: "pet_1", petNickname: "Mimi" }))

    await screen.findByText("Mia")
    const nickname = screen.getByTestId("pet-selection-nickname")
    expect(nickname).toHaveValue("Mimi")
    await user.clear(nickname)
    await user.type(nickname, "Momo")
    await user.click(tile("preset:cat"))
    await user.click(screen.getByTestId("pet-selection-save"))

    await waitFor(() =>
      expect(mocks.api.updateCompanion).toHaveBeenCalledWith("c1", {
        petID: "preset:cat",
        petNickname: "Momo",
      }),
    )
  })

  it("keeps the dialog, the selection and an error when the save fails", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    mocks.api.updateCompanion.mockRejectedValue(new Error("offline"))
    const { onClose } = renderDialog()

    await screen.findByText("Mia")
    await user.click(tile("pet_1"))
    await user.click(screen.getByTestId("pet-selection-save"))

    expect(await screen.findByTestId("pet-selection-error")).toHaveTextContent(
      "The pet could not be saved. Nothing changed.",
    )
    expect(tile("pet_1")).toHaveAttribute("aria-pressed", "true")
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId("pet-selection-save")).toBeEnabled()
  })

  it("discards an unsaved selection on close", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    const { onClose, view } = renderDialog()

    await screen.findByText("Mia")
    await user.click(tile("pet_1"))
    await user.click(screen.getByTestId("pet-selection-close"))
    expect(onClose).toHaveBeenCalled()

    view.unmount()
    renderDialog()
    await screen.findByText("Mia")
    expect(tile("preset:cat")).toHaveAttribute("aria-pressed", "true")
    expect(tile("pet_1")).toHaveAttribute("aria-pressed", "false")
  })

  it("seeds the composer draft from the create action without sending", async () => {
    const user = userEvent.setup()
    renderDialog()
    await screen.findByTestId("pet-selection-create")

    await user.click(screen.getByTestId("pet-selection-create"))

    expect(readDraft("ses_1")).toContain("Create a new pet")
    expect(mocks.api.updateCompanion).not.toHaveBeenCalled()
    expect(mocks.api.createCompanion).not.toHaveBeenCalled()
  })

  it("keeps the preset usable when the pet list fails and retries", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([mia])
    renderDialog()

    expect(await screen.findByText("The pets could not be loaded.")).toBeInTheDocument()
    expect(tile("preset:cat")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByText("Mia")).toBeInTheDocument()
  })

  it("shows the empty inventory hint beside the always-available preset", async () => {
    renderDialog()
    expect(await screen.findByText("No pets uploaded yet.")).toBeInTheDocument()
    expect(tile("preset:cat")).toBeInTheDocument()
  })

  it("falls back to the preset preview when the stored pet is gone", async () => {
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderDialog(companion({ petID: "deleted-pet" }))

    await screen.findByText("Mia")
    expect(preview().style.backgroundImage).toContain("/pets/cat-spritesheet.png")
    // No tile claims the stale id, and nothing is dirty until the owner acts.
    expect(screen.queryByTestId("pet-selection-save")).toBeNull()
    expect(
      screen.getAllByTestId("pet-choice").every((choice) => choice.getAttribute("aria-pressed") === "false"),
    ).toBe(true)
  })

  it("stays clean when the pressed tile is chosen again", async () => {
    const user = userEvent.setup()
    renderDialog()
    await screen.findByTestId("pet-selection-create")

    await user.click(tile("preset:cat"))
    expect(screen.queryByTestId("pet-selection-save")).toBeNull()
  })

  it("ignores a whitespace-only nickname change", async () => {
    const user = userEvent.setup()
    renderDialog()

    await user.type(screen.getByTestId("pet-selection-nickname"), "   ")
    expect(screen.queryByTestId("pet-selection-save")).toBeNull()
  })

  it("clears a stored nickname with an empty field", async () => {
    const user = userEvent.setup()
    renderDialog(companion({ petNickname: "Mimi" }))

    const nickname = screen.getByTestId("pet-selection-nickname")
    await user.clear(nickname)
    await user.click(screen.getByTestId("pet-selection-save"))

    await waitFor(() =>
      expect(mocks.api.updateCompanion).toHaveBeenCalledWith("c1", { petNickname: "" }),
    )
  })

  it("keeps the dialog open while a save is in flight", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    let finish: (value: Companion) => void = () => undefined
    mocks.api.updateCompanion.mockImplementation(
      () => new Promise<Companion>((resolve) => { finish = resolve }),
    )
    const { onClose } = renderDialog()

    await screen.findByText("Mia")
    await user.click(tile("pet_1"))
    await user.click(screen.getByTestId("pet-selection-save"))
    expect(screen.getByTestId("pet-selection-save")).toBeDisabled()

    await user.click(screen.getByTestId("pet-selection-close"))
    expect(onClose).not.toHaveBeenCalled()

    finish(companion())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it("focuses the nickname field and closes on Escape", async () => {
    const { onClose } = renderDialog()
    const nickname = screen.getByTestId("pet-selection-nickname")
    expect(nickname).toHaveFocus()

    fireEvent.keyDown(nickname, { key: "Escape" })
    expect(onClose).toHaveBeenCalled()
  })

  it("keeps the Tab cycle inside the dialog as its controls change", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderDialog()
    await screen.findByText("Mia")
    const dialog = screen.getByTestId("pet-selection-dialog")
    expect(dialog).toHaveAttribute("role", "dialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    const nickname = screen.getByTestId("pet-selection-nickname")
    await waitFor(() => expect(nickname).toHaveFocus())

    // A committed change adds Save as the first control in the header.
    await user.click(tile("pet_1"))
    const save = screen.getByTestId("pet-selection-save")
    const create = screen.getByTestId("pet-selection-create")
    save.focus()
    await user.tab({ shift: true })
    expect(create).toHaveFocus()
    await user.tab()
    expect(save).toHaveFocus()
  })

  it("closes on Escape and returns focus to the opener", async () => {
    const opener = document.createElement("button")
    opener.textContent = "opener"
    document.body.append(opener)
    opener.focus()
    function Harness() {
      const [open, setOpen] = useState(true)
      return open ? (
        <PetSelectionDialog companion={companion()} onClose={() => setOpen(false)} />
      ) : (
        <p>closed</p>
      )
    }
    render(
      <I18nProvider initialLocale="en">
        <MotionProvider>
          <Harness />
        </MotionProvider>
      </I18nProvider>,
    )
    const nickname = screen.getByTestId("pet-selection-nickname")
    await waitFor(() => expect(nickname).toHaveFocus())

    fireEvent.keyDown(nickname, { key: "Escape" })
    await waitFor(() => expect(screen.queryByTestId("pet-selection-dialog")).toBeNull())
    expect(opener).toHaveFocus()
    opener.remove()
  })
})
