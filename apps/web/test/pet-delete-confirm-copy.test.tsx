import type { PetRecord } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  PET_DELETE_CONFIRM_COPY_MAX_SEAT,
  PET_DELETE_CONFIRM_COPY_MIN_SEAT,
  PetRow,
  petDeleteConfirmCopySeat,
} from "../src/settings/PetRow"
import { I18nProvider } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

// jsdom has no wasm: record the strict island contract while the host copy and
// every control stay in the DOM. Rust tests cover visuals, AA inks, inner
// radius and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const longBody = vi.hoisted(() => ({ text: null as string | null }))
const mocks = vi.hoisted(() => ({
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
}))

vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
      />
    )
  },
}))
vi.mock("../src/api/pets", () => ({
  petsApi: { petSheetUrl: mocks.petSheetUrl },
}))
vi.mock("../src/i18n/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/i18n/provider")>()
  return {
    ...actual,
    useT: () => {
      const t = actual.useT()
      return (key: Parameters<typeof t>[0], vars?: Parameters<typeof t>[1]) =>
        key === "pets.delete.confirmBody" && longBody.text !== null ? longBody.text : t(key, vars)
    },
  }
})

const TITLE_EN = "Delete this pet?"
const BODY_EN = "The sprite sheet and its details are removed. This cannot be undone."
const TITLE_DE = "Dieses Haustier löschen?"
const BODY_DE = "Das Sprite-Sheet und seine Angaben werden entfernt. Das lässt sich nicht rückgängig machen."

const mia: PetRecord = {
  id: "pet_1",
  name: "Mia",
  description: "A small cat",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function renderRows(locale: "en" | "de" = "en", rows: PetRecord[] = [mia]) {
  const onDelete = vi.fn(() => Promise.resolve())
  const result = render(
    <MotionProvider>
      <I18nProvider initialLocale={locale}>
        <ul>
          {rows.map((pet) => (
            <PetRow
              key={pet.id}
              pet={pet}
              active={false}
              onSelect={vi.fn()}
              onEdit={vi.fn()}
              onDelete={onDelete}
            />
          ))}
        </ul>
      </I18nProvider>
    </MotionProvider>,
  )
  return { ...result, onDelete }
}

async function openConfirm(row: HTMLElement) {
  const user = userEvent.setup()
  await user.click(within(row).getByTestId("pet-actions"))
  await user.click(within(row).getByTestId("pet-menu-delete"))
  return user
}

function confirmIsland() {
  return seen.filter((entry) => entry.island === "openchat-pet-delete-confirm-copy")
}

beforeEach(() => {
  seen.length = 0
  longBody.text = null
  vi.clearAllMocks()
  mocks.petSheetUrl.mockImplementation((id: string) => `/api/pets/${id}/sheet`)
})

afterEach(() => {
  longBody.text = null
})

describe("pet delete confirm copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*title lines + 4 (mt-1) + 17*body lines over 18/24 conservative columns.
    expect([...TITLE_EN].length).toBe(16)
    expect([...BODY_EN].length).toBe(68)
    expect([...TITLE_DE].length).toBe(24)
    expect([...BODY_DE].length).toBe(91)
    expect(petDeleteConfirmCopySeat(TITLE_EN, BODY_EN)).toBe(72)
    expect(petDeleteConfirmCopySeat(TITLE_DE, BODY_DE)).toBe(106)
    expect(PET_DELETE_CONFIRM_COPY_MIN_SEAT).toBe(38)
    expect(PET_DELETE_CONFIRM_COPY_MAX_SEAT).toBe(220)
    expect(petDeleteConfirmCopySeat("x", "y")).toBe(PET_DELETE_CONFIRM_COPY_MIN_SEAT)
    expect(petDeleteConfirmCopySeat("", "")).toBe(PET_DELETE_CONFIRM_COPY_MIN_SEAT)
    expect(petDeleteConfirmCopySeat("x", "y".repeat(24 * 11))).toBe(208)
    expect(petDeleteConfirmCopySeat("x", "y".repeat(24 * 12))).toBeNull()
    expect(petDeleteConfirmCopySeat(TITLE_EN, "y".repeat(1_000))).toBeNull()
  })

  it("mounts only in confirming state with strict en props and border-inset overlay", async () => {
    renderRows("en")
    const row = screen.getByTestId("pet-row")
    expect(confirmIsland()).toEqual([])

    await openConfirm(row)
    const confirm = within(row).getByTestId("pet-delete-confirm")
    expect(confirm).toHaveTextContent(TITLE_EN)
    expect(confirm).toHaveTextContent(BODY_EN)
    expect(confirm).toHaveClass("mt-2", "rounded-row", "border", "border-error/40", "p-2", "relative")
    expect(confirm.style.getPropertyValue("--pet-delete-confirm-copy-seat")).toBe("72px")

    // Absolute insets track the padding box: inset-x-0/top-0 is 1 px inside
    // the host `border-error/40`; height = seat + 8 px covers p-2 top and
    // stops before the alert and mt-2 action row.
    const overlay = confirm.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[calc(var(--pet-delete-confirm-copy-seat)+8px)]",
    )
    expect(overlay).not.toHaveClass("border", "border-error/40", "rounded-row", "bg-error")
    expect(overlay?.querySelector('[data-rune-island="openchat-pet-delete-confirm-copy"]'))
      .toHaveClass("h-full", "w-full")
    expect(overlay?.contains(within(confirm).getByTestId("pet-delete-cancel"))).toBe(false)
    expect(overlay?.contains(within(confirm).getByTestId("pet-delete-confirm-button"))).toBe(false)
    expect(within(confirm).queryByTestId("pet-delete-error")).toBeNull()

    expect(confirmIsland()).toEqual([{
      island: "openchat-pet-delete-confirm-copy",
      props: { titleText: TITLE_EN, bodyText: BODY_EN, seat: 72 },
    }])
  })

  it("passes German props with the exact 106 pt seat", async () => {
    renderRows("de")
    const row = screen.getByTestId("pet-row")
    await openConfirm(row)

    const confirm = within(row).getByTestId("pet-delete-confirm")
    expect(confirm).toHaveTextContent(TITLE_DE)
    expect(confirm).toHaveTextContent(BODY_DE)
    expect(confirm.style.getPropertyValue("--pet-delete-confirm-copy-seat")).toBe("106px")
    expect(confirmIsland()).toEqual([{
      island: "openchat-pet-delete-confirm-copy",
      props: { titleText: TITLE_DE, bodyText: BODY_DE, seat: 106 },
    }])
  })

  it("omits the island above the cap and keeps the visible break-words DOM copy", async () => {
    longBody.text = "y".repeat(24 * 12)
    renderRows("en")
    const row = screen.getByTestId("pet-row")
    await openConfirm(row)

    const confirm = within(row).getByTestId("pet-delete-confirm")
    expect(confirm).toHaveClass("mt-2", "rounded-row", "border", "border-error/40", "p-2")
    expect(confirm).not.toHaveClass("relative")
    expect(confirm.style.getPropertyValue("--pet-delete-confirm-copy-seat")).toBe("")
    expect(confirm.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(confirmIsland()).toEqual([])
    expect(within(confirm).getByText(longBody.text)).toHaveClass("break-words", "text-xs", "text-muted")
  })

  it("keeps cancel autoFocus, focus restore, error alert and delete callback host-owned", async () => {
    const { onDelete } = renderRows("en", [mia, { ...mia, id: "pet_2", name: "Luna" }])
    const rows = screen.getAllByTestId("pet-row")
    const user = await openConfirm(rows[0]!)

    const confirm = within(rows[0]!).getByTestId("pet-delete-confirm")
    const cancel = within(confirm).getByTestId("pet-delete-cancel")
    // React's autoFocus focuses on mount without emitting an HTML attribute.
    expect(cancel).toHaveFocus()
    // One island per confirming row, never for the idle sibling.
    expect(confirmIsland()).toEqual([{
      island: "openchat-pet-delete-confirm-copy",
      props: { titleText: TITLE_EN, bodyText: BODY_EN, seat: 72 },
    }])

    await user.click(cancel)
    expect(within(rows[0]!).queryByTestId("pet-delete-confirm")).not.toBeInTheDocument()
    expect(within(rows[0]!).getByTestId("pet-actions")).toHaveFocus()
    expect(onDelete).not.toHaveBeenCalled()

    await openConfirm(rows[0]!)
    onDelete.mockRejectedValueOnce(new Error("boom"))
    await user.click(within(rows[0]!).getByTestId("pet-delete-confirm-button"))
    expect(onDelete).toHaveBeenCalledWith("pet_1")
    const error = await within(rows[0]!).findByTestId("pet-delete-error")
    expect(error).toHaveAttribute("role", "alert")
    expect(confirm.querySelector('[aria-hidden="true"]')?.contains(error)).toBe(false)
    await waitFor(() => expect(within(rows[0]!).getByTestId("pet-delete-confirm-button")).toBeEnabled())
    expect(confirmIsland()).toEqual([{
      island: "openchat-pet-delete-confirm-copy",
      props: { titleText: TITLE_EN, bodyText: BODY_EN, seat: 72 },
    }])
  })
})
