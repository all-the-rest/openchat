import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { WorktreesResponse } from "@openchat/contracts"
import {
  WORKTREES_NOTE_COPY_MAX_SEAT,
  WORKTREES_NOTE_COPY_MIN_SEAT,
  WorktreesPage,
  worktreesNoteCopySeat,
} from "../src/worktrees/WorktreesPage"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: record the strict island contract while the host role=note
// copy and every control stay in the DOM. Rust tests cover visuals, AA inks,
// inner radius and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const longNote = vi.hoisted(() => ({ text: null as string | null }))
const mocks = vi.hoisted(() => ({
  worktrees: vi.fn(),
  createWorktree: vi.fn(),
  removeWorktree: vi.fn(),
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
vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {
    code?: string
  },
}))
vi.mock("../src/i18n/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/i18n/provider")>()
  return {
    ...actual,
    useT: () => {
      const t = actual.useT()
      return (key: Parameters<typeof t>[0], vars?: Parameters<typeof t>[1]) =>
        key === "worktrees.note" && longNote.text !== null ? longNote.text : t(key, vars)
    },
  }
})

const EN_NOTE =
  "Parallel tasks should each run in their own worktree. Removal is refused while uncommitted changes exist; forcing it discards them."
const DE_NOTE =
  "Parallele Aufgaben sollten jeweils in einem eigenen Worktree laufen. Solange unbestätigte Änderungen existieren, wird das Entfernen abgelehnt; Erzwingen verwirft sie."

const FIXTURE: WorktreesResponse = {
  projectID: "proj_1",
  worktrees: [{ directory: "/workspace/.worktrees/notes", branch: "feat/notes", projectID: "proj_1" }],
}

function renderPage(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={["/worktrees"]}>
        <WorktreesPage />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function noteIsland() {
  return seen.filter((entry) => entry.island === "openchat-worktrees-note-copy")
}

beforeEach(() => {
  seen.length = 0
  longNote.text = null
  vi.clearAllMocks()
  mocks.worktrees.mockResolvedValue(FIXTURE)
  mocks.createWorktree.mockResolvedValue(FIXTURE.worktrees[0])
  mocks.removeWorktree.mockResolvedValue({ ok: true })
})

afterEach(() => {
  longNote.text = null
})

describe("worktrees note copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines + 16 (py-2) over 18 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(131)
    expect([...DE_NOTE].length).toBe(166)
    expect(worktreesNoteCopySeat(EN_NOTE)).toBe(176)
    expect(worktreesNoteCopySeat(DE_NOTE)).toBe(216)
    expect(WORKTREES_NOTE_COPY_MIN_SEAT).toBe(36)
    expect(WORKTREES_NOTE_COPY_MAX_SEAT).toBe(320)
    expect(worktreesNoteCopySeat("x")).toBe(WORKTREES_NOTE_COPY_MIN_SEAT)
    expect(worktreesNoteCopySeat("")).toBe(WORKTREES_NOTE_COPY_MIN_SEAT)
    expect(worktreesNoteCopySeat("x".repeat(18 * 15))).toBe(316)
    expect(worktreesNoteCopySeat("x".repeat(18 * 16))).toBeNull()
    expect(worktreesNoteCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the note border inset", async () => {
    renderPage("en")
    expect(await screen.findByRole("heading", { level: 1, name: "Worktrees" }))
      .toHaveAttribute("tabIndex", "-1")
    expect(screen.getByText("Worktrees of this workspace, read from the host.")).toHaveClass(
      "text-sm", "text-muted",
    )

    const note = screen.getByRole("note")
    expect(note).toHaveAttribute("data-testid", "worktrees-note")
    expect(note).toHaveTextContent(EN_NOTE)
    expect(note).toHaveClass(
      "relative", "rounded-row", "border", "border-subtle", "bg-surface",
      "px-3", "py-2", "text-sm", "text-secondary",
      "min-h-[calc(var(--worktrees-note-copy-seat)+2px)]",
    )
    // The host border-subtle remains the sole border and sole 8 pt radius;
    // the overlay is inset 1 px on all four sides of that border, and its
    // height (seat = py-2 + lines) stops 1 px above the bottom border
    // (host min-height = seat + 2 px).
    const wrapper = note.parentElement!
    expect(wrapper).toHaveClass("relative")
    expect(wrapper.style.getPropertyValue("--worktrees-note-copy-seat")).toBe("176px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-[1px]", "top-[1px]",
      "h-[var(--worktrees-note-copy-seat)]",
    )
    expect(overlay).not.toHaveClass("border", "border-subtle", "rounded-row")
    expect(overlay?.querySelector('[data-rune-island="openchat-worktrees-note-copy"]'))
      .toHaveClass("h-full", "w-full")

    // Nothing outside the callout is covered: header, project, rows and form.
    expect(wrapper.contains(screen.getByRole("heading", { level: 1 }))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("worktrees-project"))).toBe(false)
    await screen.findByTestId("worktrees-list")
    expect(wrapper.contains(screen.getByTestId("worktrees-list"))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("worktree-create-submit"))).toBe(false)

    expect(noteIsland()).toEqual([{
      island: "openchat-worktrees-note-copy",
      props: { noteText: EN_NOTE, seat: 176 },
    }])
  })

  it("passes German props with the exact 216 pt seat", async () => {
    renderPage("de")
    await screen.findByTestId("worktrees-loading")

    const note = screen.getByRole("note")
    expect(note).toHaveTextContent(DE_NOTE)
    expect(note.parentElement!.style.getPropertyValue("--worktrees-note-copy-seat")).toBe("216px")
    expect(noteIsland()).toEqual([{
      island: "openchat-worktrees-note-copy",
      props: { noteText: DE_NOTE, seat: 216 },
    }])
  })

  it("omits the island above the cap and keeps the visible break-words DOM note", async () => {
    longNote.text = "x".repeat(18 * 16)
    renderPage("en")
    await screen.findByTestId("worktrees-loading")

    const note = screen.getByRole("note")
    expect(note).toHaveTextContent(longNote.text)
    expect(note).toHaveClass("break-words", "rounded-row", "border", "border-subtle")
    expect(note).not.toHaveClass("relative", "min-h-[calc(var(--worktrees-note-copy-seat)+2px)]")
    expect(note.parentElement!.style.getPropertyValue("--worktrees-note-copy-seat")).toBe("")
    expect(note.parentElement!.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(noteIsland()).toEqual([])
  })

  it("keeps the create form, remove dialog and focus/keyboard flows host-owned", async () => {
    const user = userEvent.setup()
    renderPage("en")
    await screen.findByTestId("worktrees-list")

    await user.type(screen.getByLabelText("Branch"), "feat/new")
    await user.click(screen.getByTestId("worktree-create-submit"))
    await waitFor(() => expect(mocks.createWorktree).toHaveBeenCalledWith({ branch: "feat/new" }))
    expect(await screen.findByTestId("worktrees-notice")).toBeInTheDocument()

    const removeButton = within(screen.getByTestId("worktree-row")).getByRole("button", {
      name: /Remove/,
    })
    await user.click(removeButton)
    const dialog = screen.getByRole("alertdialog", { name: "Remove this worktree?" })
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus()
    expect(screen.getByRole("note").parentElement!.contains(dialog)).toBe(false)

    await user.keyboard("{Escape}")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(removeButton).toHaveFocus()
    expect(noteIsland()).toEqual([{
      island: "openchat-worktrees-note-copy",
      props: { noteText: EN_NOTE, seat: 176 },
    }])
  })
})
