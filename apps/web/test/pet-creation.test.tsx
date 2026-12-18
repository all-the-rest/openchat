import type { PetRecord } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { I18nProvider } from "../src/i18n/provider"
import { PET_CREATION_STORAGE_KEY, PetCreation } from "../src/settings/PetCreation"
import { MotionProvider } from "../src/theme/motion"

const mocks = vi.hoisted(() => ({
  petsApi: {
    listPets: vi.fn(),
    startCreationSession: vi.fn(),
    dismissCreationSession: vi.fn(),
    importPet: vi.fn(),
    petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
    uploadPet: vi.fn(),
    updatePet: vi.fn(),
    deletePet: vi.fn(),
  },
}))

vi.mock("../src/api/pets", () => ({ petsApi: mocks.petsApi }))

const mochi: PetRecord = {
  id: "pet_1",
  name: "Mochi",
  atlas: { width: 1536, height: 2288, version: 2 },
  creationSessionID: "ses_9",
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function renderCreation() {
  return render(
    <MemoryRouter>
      <MotionProvider>
        <I18nProvider initialLocale="en">
          <PetCreation />
        </I18nProvider>
      </MotionProvider>
    </MemoryRouter>,
  )
}

function seedPending(sessionID = "ses_9", creationID = "cre_9"): void {
  window.localStorage.setItem(
    PET_CREATION_STORAGE_KEY,
    JSON.stringify({ sessionID, creationID }),
  )
}

beforeEach(() => {
  window.localStorage.clear()
  for (const fn of Object.values(mocks.petsApi)) fn.mockReset()
  mocks.petsApi.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  mocks.petsApi.listPets.mockResolvedValue([])
})

describe("pet creation with the assistant", () => {
  it("starts a session and shows it", async () => {
    const user = userEvent.setup()
    mocks.petsApi.startCreationSession.mockResolvedValue({
      sessionID: "ses_7",
      creationID: "cre_7",
    })
    renderCreation()

    await user.click(screen.getByTestId("pet-creation-start"))

    const link = await screen.findByTestId("pet-creation-open")
    expect(link).toHaveAttribute("href", "/c/ses_7")
    expect(JSON.parse(window.localStorage.getItem(PET_CREATION_STORAGE_KEY) ?? "null")).toEqual({
      sessionID: "ses_7",
      creationID: "cre_7",
    })
  })

  it("restores a pending session after a reload without starting another", () => {
    seedPending()
    renderCreation()
    expect(screen.getByTestId("pet-creation-open")).toHaveAttribute("href", "/c/ses_9")
    expect(mocks.petsApi.startCreationSession).not.toHaveBeenCalled()
  })

  it("imports the generated sheet with the stored creation id", async () => {
    const user = userEvent.setup()
    seedPending()
    mocks.petsApi.importPet.mockResolvedValue(mochi)
    renderCreation()

    await user.type(screen.getByTestId("pet-creation-name"), "Mochi")
    await user.click(screen.getByTestId("pet-creation-import"))

    await waitFor(() =>
      expect(mocks.petsApi.importPet).toHaveBeenCalledWith({
        creationID: "cre_9",
        name: "Mochi",
      }),
    )
    expect(await screen.findByTestId("pet-creation-imported")).toHaveTextContent(
      "Mochi was added to your pets.",
    )
    expect(screen.queryByTestId("pet-creation-pending")).not.toBeInTheDocument()
    expect(window.localStorage.getItem(PET_CREATION_STORAGE_KEY)).toBeNull()
  })

  it("requires a name before importing", async () => {
    const user = userEvent.setup()
    seedPending()
    renderCreation()

    await user.click(screen.getByTestId("pet-creation-import"))

    expect(screen.getByTestId("pet-creation-import-error")).toHaveTextContent(
      "Enter a name for the pet.",
    )
    expect(mocks.petsApi.importPet).not.toHaveBeenCalled()
  })

  it("maps a missing generated sheet and keeps the session", async () => {
    const user = userEvent.setup()
    seedPending()
    mocks.petsApi.importPet.mockRejectedValue(new ApiError(404, "missing", "not_found"))
    renderCreation()

    await user.type(screen.getByTestId("pet-creation-name"), "Mochi")
    await user.click(screen.getByTestId("pet-creation-import"))

    expect(await screen.findByTestId("pet-creation-import-error")).toHaveTextContent(
      "The assistant has not saved a sheet yet.",
    )
    expect(screen.getByTestId("pet-creation-pending")).toBeInTheDocument()
  })

  it("maps an unsupported host on start", async () => {
    const user = userEvent.setup()
    mocks.petsApi.startCreationSession.mockRejectedValue(
      new ApiError(501, "unsupported", "unsupported"),
    )
    renderCreation()

    await user.click(screen.getByTestId("pet-creation-start"))

    expect(await screen.findByTestId("pet-creation-error")).toHaveTextContent(
      "Pet creation is not available on this server.",
    )
    expect(screen.queryByTestId("pet-creation-pending")).not.toBeInTheDocument()
  })

  it("dismisses and forgets the pending session on the server", async () => {
    const user = userEvent.setup()
    seedPending()
    mocks.petsApi.dismissCreationSession.mockResolvedValue({ ok: true })
    renderCreation()

    await user.click(screen.getByTestId("pet-creation-dismiss"))

    await waitFor(() =>
      expect(mocks.petsApi.dismissCreationSession).toHaveBeenCalledWith("cre_9"),
    )
    expect(screen.queryByTestId("pet-creation-pending")).not.toBeInTheDocument()
    expect(window.localStorage.getItem(PET_CREATION_STORAGE_KEY)).toBeNull()
  })

  it("keeps the panel when dismissal fails", async () => {
    const user = userEvent.setup()
    seedPending()
    mocks.petsApi.dismissCreationSession.mockRejectedValue(new Error("offline"))
    renderCreation()

    await user.click(screen.getByTestId("pet-creation-dismiss"))

    expect(await screen.findByTestId("pet-creation-dismiss-error")).toHaveTextContent(
      "The session could not be removed. Try again.",
    )
    expect(screen.getByTestId("pet-creation-pending")).toBeInTheDocument()
    expect(window.localStorage.getItem(PET_CREATION_STORAGE_KEY)).not.toBeNull()
  })

  it("forgets a pending session the server no longer has", async () => {
    const user = userEvent.setup()
    seedPending()
    mocks.petsApi.dismissCreationSession.mockRejectedValue(
      new ApiError(404, "missing", "not_found"),
    )
    renderCreation()

    await user.click(screen.getByTestId("pet-creation-dismiss"))

    await waitFor(() =>
      expect(screen.queryByTestId("pet-creation-pending")).not.toBeInTheDocument(),
    )
    expect(window.localStorage.getItem(PET_CREATION_STORAGE_KEY)).toBeNull()
  })

  it("ignores tampered pending ids", () => {
    window.localStorage.setItem(
      PET_CREATION_STORAGE_KEY,
      JSON.stringify({ sessionID: "../../escape", creationID: "cre_9" }),
    )
    renderCreation()
    expect(screen.queryByTestId("pet-creation-pending")).not.toBeInTheDocument()
  })

  it("keeps one pending creation at a time", () => {
    seedPending()
    renderCreation()
    expect(screen.getByTestId("pet-creation-start")).toBeDisabled()
  })
})
