import type { PetRecord } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"
import {
  PETS_SETTINGS_HEADER_COPY_MAX_SEAT,
  PETS_SETTINGS_HEADER_COPY_MIN_SEAT,
  PetsSettings,
  petsSettingsHeaderCopySeat,
} from "../src/settings/PetsSettings"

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
    listPets: vi.fn(),
    uploadPet: vi.fn(),
    petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
    updatePet: vi.fn(),
    deletePet: vi.fn(),
  },
}))
vi.mock("../src/api/pets", () => ({ petsApi: mocks.petsApi }))

const EN = {
  heading: "Pets",
  description:
    "Manage the pets your Companion can use. Uploaded sprite sheets are stored on the server, never in the app.",
  seat: 154,
}
const DE = {
  heading: "Haustiere",
  description:
    "Verwalte die Haustiere deines Begleiters. Hochgeladene Sprite-Sheets liegen auf dem Server, nie in der App.",
  seat: 154,
}

const mia: PetRecord = {
  id: "pet_1",
  name: "Mia",
  description: "A small cat",
  atlas: { width: 1536, height: 2288, version: 2 },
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

function renderSection(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <MotionProvider>
      <I18nProvider initialLocale={locale}>
        {withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter>
          <PetsSettings />
        </MemoryRouter>
      </I18nProvider>
    </MotionProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-pets-settings-header-copy")
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  for (const fn of Object.values(mocks.petsApi)) fn.mockReset()
  mocks.petsApi.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  mocks.petsApi.listPets.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("pets settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 14 heading / 18 description conservative columns.
    expect([...EN.heading].length).toBe(4)
    expect([...EN.description].length).toBe(106)
    expect([...DE.heading].length).toBe(9)
    expect([...DE.description].length).toBe(107)
    expect(petsSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(petsSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(PETS_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(petsSettingsHeaderCopySeat("x", "y")).toBe(54)
    expect(petsSettingsHeaderCopySeat("", "")).toBe(54)
    expect(petsSettingsHeaderCopySeat("x", "x".repeat(18 * 10))).toBe(234)
    expect(petsSettingsHeaderCopySeat("x", "x".repeat(18 * 11))).toBeNull()
    expect(petsSettingsHeaderCopySeat("x".repeat(14 * 7), "y")).toBe(234)
    expect(petsSettingsHeaderCopySeat("x".repeat(14 * 8), "y")).toBeNull()
    expect(PETS_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the host frame, upload, presets and rows", async () => {
    mocks.petsApi.listPets.mockResolvedValue([mia])
    const user = userEvent.setup()
    renderSection("en")

    const frame = screen.getByTestId("settings-pets")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    // Only the h2 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--pets-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--pets-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--pets-settings-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-pets-settings-header-copy"]'))
      .toHaveClass("h-[var(--pets-settings-header-copy-seat)]", "w-full")

    const upload = screen.getByTestId("pet-upload")
    const uploadInput = screen.getByTestId("pet-upload-input")
    const creation = screen.getByTestId("pet-creation")
    const preset = screen.getByTestId("pet-preset-row")
    const row = await screen.findByTestId("pet-row")
    expect(screen.getByText("The active pet is remembered in this browser.")).toBeVisible()
    for (const hostEl of [upload, uploadInput, creation, preset, row]) {
      expect(copyBox.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-pets-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    // Programmatic focus target and the upload/radio flows stay host-owned.
    heading.focus()
    expect(heading).toHaveFocus()
    await user.click(upload)
    expect(uploadInput).toHaveAttribute("type", "file")
    await user.click(within(row).getByTestId("pet-radio"))
    expect(within(row).getByTestId("pet-radio")).toBeChecked()
    expect(document.querySelector('[data-rune-island="openchat-pets-settings-header-copy"]'))
      .toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 154 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(document.querySelector('[data-rune-island="openchat-pets-settings-header-copy"]'))
      .toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--pets-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-pets-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps upload errors outside the overlay and the island mounted", async () => {
    renderSection("en")
    await screen.findByTestId("pets-empty")

    fireEvent.change(screen.getByTestId("pet-upload-input"), {
      target: { files: [new File(["x"], "evil.txt", { type: "text/plain" })] },
    })
    const error = await screen.findByTestId("pet-upload-error")
    expect(error).toHaveTextContent("Choose a PNG sprite sheet.")
    const overlay = screen.getByRole("heading", { name: EN.heading, level: 2 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    expect(overlay.contains(error)).toBe(false)
    expect(overlay.contains(screen.getByTestId("pet-upload-input"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-pets-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(18 * 11)
    i18n.load({ en: { "pets.description": oversized } })
    try {
      expect(petsSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderSection("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByTestId("pets-loading")).toBeInTheDocument()
      expect(document.querySelector('[data-rune-island="openchat-pets-settings-header-copy"]'))
        .toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "pets.description": EN.description } })
    }
  })
})
