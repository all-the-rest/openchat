import type { PetRecord } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { I18nProvider } from "../src/i18n/provider"
import { PetsSettings } from "../src/settings/PetsSettings"
import { MotionProvider } from "../src/theme/motion"

const mocks = vi.hoisted(() => ({
  petsApi: {
    listPets: vi.fn(),
    uploadPet: vi.fn(),
    petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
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

function renderPage() {
  return render(
    <MotionProvider>
      <I18nProvider initialLocale="en">
        <PetsSettings />
      </I18nProvider>
    </MotionProvider>,
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  for (const fn of Object.values(mocks.petsApi)) fn.mockReset()
  mocks.petsApi.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  mocks.petsApi.listPets.mockResolvedValue([])
})

describe("pets settings page", () => {
  it("shows a loading state and then the owner's pets", async () => {
    const pending = deferred<PetRecord[]>()
    mocks.petsApi.listPets.mockReturnValue(pending.promise)
    renderPage()

    expect(screen.getByTestId("pets-loading")).toBeInTheDocument()
    pending.resolve([mia])
    expect(await screen.findByText("Mia")).toBeInTheDocument()
    expect(screen.getByTestId("pet-row")).toHaveAttribute("data-pet-id", "pet_1")
  })

  it("shows the failed state and reloads on retry", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([mia])
    renderPage()

    expect(await screen.findByTestId("pets-load-error")).toHaveTextContent(
      "The pets could not be loaded.",
    )
    await user.click(screen.getByTestId("pets-retry"))
    expect(await screen.findByText("Mia")).toBeInTheDocument()
  })

  it("shows the empty state and only the cleared cat preset", async () => {
    renderPage()
    expect(await screen.findByTestId("pets-empty")).toBeInTheDocument()

    const presets = screen.getAllByTestId("pet-preset-row")
    expect(presets).toHaveLength(1)
    const sprite = presets[0]?.querySelector(".pet-sprite") as HTMLElement
    expect(sprite.style.backgroundImage).toContain("/pets/cat-spritesheet.png")
    expect(presets[0]).toHaveTextContent("Cat")
  })

  it("marks the active pet by state, not by adding layout", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderPage()

    const row = await screen.findByTestId("pet-row")
    const preset = screen.getByTestId("pet-preset-radio")
    expect(preset).toBeChecked()
    expect(row).toHaveAttribute("data-active", "false")
    expect(row.children).toHaveLength(1)

    await user.click(within(row).getByTestId("pet-radio"))
    expect(within(row).getByTestId("pet-radio")).toBeChecked()
    expect(preset).not.toBeChecked()
    expect(row).toHaveAttribute("data-active", "true")
    expect(row.children).toHaveLength(1)
    expect(window.localStorage.getItem("openchat.activePet")).toBe("pet_1")
  })

  it("uploads a valid PNG and adds the returned row", async () => {
    const uploaded = { ...mia, id: "pet_2", name: "Uploaded" }
    mocks.petsApi.listPets.mockResolvedValueOnce([]).mockResolvedValueOnce([uploaded])
    mocks.petsApi.uploadPet.mockResolvedValue(uploaded)
    renderPage()
    await screen.findByTestId("pets-empty")

    const file = new File(["png"], "Uploaded.png", { type: "image/png" })
    fireEvent.change(screen.getByTestId("pet-upload-input"), { target: { files: [file] } })

    await waitFor(() => expect(mocks.petsApi.uploadPet).toHaveBeenCalledWith(file, {
      name: "Uploaded",
    }))
    expect(await screen.findByText("Uploaded")).toBeInTheDocument()
  })

  it("refuses a non-PNG file before any request", async () => {
    renderPage()
    await screen.findByTestId("pets-empty")

    fireEvent.change(screen.getByTestId("pet-upload-input"), {
      target: { files: [new File(["x"], "evil.txt", { type: "text/plain" })] },
    })

    expect(await screen.findByTestId("pet-upload-error")).toHaveTextContent(
      "Choose a PNG sprite sheet.",
    )
    expect(mocks.petsApi.uploadPet).not.toHaveBeenCalled()
  })

  it("refuses a sheet over the size cap before any request", async () => {
    renderPage()
    await screen.findByTestId("pets-empty")

    const big = new File(["x"], "big.png", { type: "image/png" })
    Object.defineProperty(big, "size", { value: 8 * 1024 * 1024 + 1 })
    fireEvent.change(screen.getByTestId("pet-upload-input"), { target: { files: [big] } })

    expect(await screen.findByTestId("pet-upload-error")).toHaveTextContent("too large")
    expect(mocks.petsApi.uploadPet).not.toHaveBeenCalled()
  })

  it("maps a BFF pet-limit refusal to localized copy", async () => {
    mocks.petsApi.uploadPet.mockRejectedValue(new ApiError(409, "limit", "pet_limit"))
    renderPage()
    await screen.findByTestId("pets-empty")

    fireEvent.change(screen.getByTestId("pet-upload-input"), {
      target: { files: [new File(["png"], "one.png", { type: "image/png" })] },
    })

    expect(await screen.findByTestId("pet-upload-error")).toHaveTextContent("Pet limit reached")
  })

  it("downloads the sheet from the BFF, never a bundled path", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderPage()

    const row = await screen.findByTestId("pet-row")
    await user.click(within(row).getByTestId("pet-actions"))
    const link = within(row).getByTestId("pet-menu-download")
    expect(link).toHaveAttribute("href", "/api/pets/pet_1/sheet")
    expect(link.getAttribute("href")).not.toContain("cat-spritesheet")
  })

  it("deletes a pet only after confirmation", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValueOnce([mia]).mockResolvedValueOnce([])
    mocks.petsApi.deletePet.mockResolvedValue({ ok: true })
    renderPage()

    const row = await screen.findByTestId("pet-row")
    await user.click(within(row).getByTestId("pet-actions"))
    await user.click(within(row).getByTestId("pet-menu-delete"))
    expect(within(row).getByTestId("pet-delete-confirm")).toBeInTheDocument()
    expect(mocks.petsApi.deletePet).not.toHaveBeenCalled()

    await user.click(within(row).getByTestId("pet-delete-cancel"))
    expect(within(row).queryByTestId("pet-delete-confirm")).not.toBeInTheDocument()
    expect(mocks.petsApi.deletePet).not.toHaveBeenCalled()

    await user.click(within(row).getByTestId("pet-actions"))
    await user.click(within(row).getByTestId("pet-menu-delete"))
    await user.click(within(row).getByTestId("pet-delete-confirm-button"))
    await waitFor(() => expect(mocks.petsApi.deletePet).toHaveBeenCalledWith("pet_1"))
    await waitFor(() => expect(screen.queryByTestId("pet-row")).not.toBeInTheDocument())
  })

  it("keeps the row and reports a failed delete", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    mocks.petsApi.deletePet.mockRejectedValue(new Error("boom"))
    renderPage()

    const row = await screen.findByTestId("pet-row")
    await user.click(within(row).getByTestId("pet-actions"))
    await user.click(within(row).getByTestId("pet-menu-delete"))
    await user.click(within(row).getByTestId("pet-delete-confirm-button"))

    expect(await within(row).findByTestId("pet-delete-error")).toHaveTextContent(
      "The pet could not be deleted.",
    )
    expect(screen.getByTestId("pet-row")).toBeInTheDocument()
  })

  it("opens the edit dialog from the row actions", async () => {
    const user = userEvent.setup()
    mocks.petsApi.listPets.mockResolvedValue([mia])
    renderPage()

    const row = await screen.findByTestId("pet-row")
    await user.click(within(row).getByTestId("pet-actions"))
    await user.click(within(row).getByTestId("pet-menu-edit"))
    expect(screen.getByTestId("pet-edit-dialog")).toBeInTheDocument()
    expect(screen.getByTestId("pet-edit-name")).toHaveValue("Mia")
  })
})
