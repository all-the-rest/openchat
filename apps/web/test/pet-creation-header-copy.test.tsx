import type { PetRecord } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  PET_CREATION_HEADER_COPY_MAX_SEAT,
  PET_CREATION_HEADER_COPY_MIN_SEAT,
  PET_CREATION_STORAGE_KEY,
  PetCreation,
  petCreationHeaderCopySeat,
} from "../src/settings/PetCreation"
import { MotionProvider } from "../src/theme/motion"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen.findLast((seen) => seen.island === island)
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const mocks = vi.hoisted(() => ({
  petsApi: {
    startCreationSession: vi.fn(),
    dismissCreationSession: vi.fn(),
    importPet: vi.fn(),
    petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
    listPets: vi.fn(),
    uploadPet: vi.fn(),
    updatePet: vi.fn(),
    deletePet: vi.fn(),
  },
}))

vi.mock("../src/api/pets", () => ({ petsApi: mocks.petsApi }))

const EN = {
  heading: "Create with the assistant",
  description:
    "Start an assistant session that only sees the pet-creation skill. It draws a sprite sheet; you import the result here.",
  seat: 164,
}
const DE = {
  heading: "Mit dem Assistenten erstellen",
  description:
    "Startet eine Assistenten-Sitzung mit dem Haustier-Skill. Sie zeichnet ein Sprite-Sheet; das Ergebnis importierst du hier.",
  seat: 184,
}

const mochi: PetRecord = {
  id: "pet_1",
  name: "Mochi",
  atlas: { width: 1536, height: 2288, version: 2 },
  creationSessionID: "ses_9",
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderCreation(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <MemoryRouter>
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          {withSwitch ? <LocaleSwitch /> : null}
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

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-pet-creation-header-copy")
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  for (const fn of Object.values(mocks.petsApi)) fn.mockReset()
  mocks.petsApi.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  mocks.petsApi.listPets.mockResolvedValue([])
})

describe("pet creation header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 4 + 20*d at 20 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(25)
    expect([...EN.description].length).toBe(118)
    expect([...DE.heading].length).toBe(29)
    expect([...DE.description].length).toBe(121)
    expect(petCreationHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(petCreationHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 20 + 4 + 20 = 44 pt, equal to the defensive floor.
    expect(PET_CREATION_HEADER_COPY_MIN_SEAT).toBe(44)
    expect(petCreationHeaderCopySeat("x", "y")).toBe(44)
    expect(petCreationHeaderCopySeat("", "")).toBe(44)
    expect(petCreationHeaderCopySeat("x", "x".repeat(20 * 11))).toBe(244)
    expect(petCreationHeaderCopySeat("x", "x".repeat(20 * 12))).toBeNull()
    expect(petCreationHeaderCopySeat("x".repeat(20 * 11), "y")).toBe(244)
    expect(petCreationHeaderCopySeat("x".repeat(20 * 12), "y")).toBeNull()
    expect(PET_CREATION_HEADER_COPY_MAX_SEAT).toBe(260)
  })

  it("passes strict en props and keeps the section frame and start button outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.petsApi.startCreationSession.mockResolvedValue({
      sessionID: "ses_7",
      creationID: "cre_7",
    })
    renderCreation("en")

    const frame = screen.getByTestId("pet-creation")
    expect(frame).toHaveAttribute("aria-label", EN.heading)
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 3 })
    expect(heading).toHaveClass("text-sm", "font-semibold", "text-secondary", "break-words")
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    // Only the h3 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--pet-creation-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--pet-creation-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--pet-creation-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-pet-creation-header-copy"]'))
      .toHaveClass("h-[var(--pet-creation-header-copy-seat)]", "w-full")

    const startButton = screen.getByTestId("pet-creation-start")
    expect(startButton.parentElement).toHaveClass("mt-2")
    expect(startButton).toHaveClass("min-h-11")
    expect(copyBox.contains(startButton)).toBe(false)
    expect(overlay!.contains(startButton)).toBe(false)

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-pet-creation-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    // The start / open / import / dismiss flows stay host-owned.
    await user.click(startButton)
    expect(await screen.findByTestId("pet-creation-open")).toHaveAttribute("href", "/c/ses_7")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(overlay!.contains(screen.getByTestId("pet-creation-pending"))).toBe(false)
  })

  it("passes German props with the exact 184 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderCreation("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 3 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 3 }).parentElement!.style
      .getPropertyValue("--pet-creation-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-pet-creation-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps alerts, the pending card and imported status outside the overlay", async () => {
    const user = userEvent.setup()
    seedPending()
    mocks.petsApi.importPet.mockResolvedValue(mochi)
    renderCreation("en")

    const overlay = screen.getByRole("heading", { name: EN.heading, level: 3 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    const pending = screen.getByTestId("pet-creation-pending")
    const openLink = screen.getByTestId("pet-creation-open")
    const nameInput = screen.getByTestId("pet-creation-name")
    const importButton = screen.getByTestId("pet-creation-import")
    const dismissButton = screen.getByTestId("pet-creation-dismiss")
    for (const hostEl of [pending, openLink, nameInput, importButton, dismissButton]) {
      expect(overlay.contains(hostEl)).toBe(false)
    }

    await user.type(nameInput, "Mochi")
    await user.click(importButton)
    expect(await screen.findByTestId("pet-creation-imported")).toHaveTextContent(
      "Mochi was added to your pets.",
    )
    expect(overlay.contains(screen.getByTestId("pet-creation-imported"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-pet-creation-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    mocks.petsApi.startCreationSession.mockRejectedValue(
      new ApiError(501, "unsupported", "unsupported"),
    )
    await user.click(screen.getByTestId("pet-creation-start"))
    const error = await screen.findByTestId("pet-creation-error")
    expect(error).toHaveTextContent("Pet creation is not available on this server.")
    expect(overlay.contains(error)).toBe(false)
    await waitFor(() => expect(screen.getByTestId("pet-creation-start")).toBeEnabled())
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 12)
    i18n.load({ en: { "pets.creation.description": oversized } })
    try {
      expect(petCreationHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderCreation("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 3 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(screen.getByTestId("pet-creation-start")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "pets.creation.description": EN.description } })
    }
  })
})
