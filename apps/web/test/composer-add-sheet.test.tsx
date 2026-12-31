import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ uploadChatFile: vi.fn() }))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: { ...actual.api, uploadChatFile: mocks.uploadChatFile } }
})

const SESSION = "ses_addmenu"

/** Media-query stub in the mobile-flow.test.tsx convention. */
function stubMatchMedia(queries: Record<string, boolean>) {
  return vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: queries[query] ?? false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  )
}

/**
 * Live media-query stub: `set` flips a query's `matches` and notifies the
 * listeners `useMediaQuery` registered, so a breakpoint crossing while the
 * panel is open can be driven mid-test (the static stub above cannot).
 */
function stubMatchMediaLive(initial: Record<string, boolean>) {
  const state = { ...initial }
  const listeners = new Map<string, Set<() => void>>()
  const lists = new Map<string, MediaQueryList>()
  const listFor = (query: string) => {
    const existing = lists.get(query)
    if (existing) return existing
    const queryListeners = new Set<() => void>()
    listeners.set(query, queryListeners)
    const list = {
      get matches() {
        return state[query] ?? false
      },
      media: query,
      onchange: null,
      addListener: (cb: () => void) => {
        queryListeners.add(cb)
      },
      removeListener: (cb: () => void) => {
        queryListeners.delete(cb)
      },
      addEventListener: (_type: string, cb: () => void) => {
        queryListeners.add(cb)
      },
      removeEventListener: (_type: string, cb: () => void) => {
        queryListeners.delete(cb)
      },
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList
    lists.set(query, list)
    return list
  }
  const spy = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => listFor(query))
  return {
    spy,
    set(query: string, value: boolean) {
      state[query] = value
      listeners.get(query)?.forEach((cb) => cb())
    },
  }
}

const DESKTOP = { "(min-width: 640px)": true, "(pointer: coarse)": false }
const SHEET_COARSE = { "(min-width: 640px)": false, "(pointer: coarse)": true }

function renderComposer(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <Composer
        onSend={vi.fn(async (_text: string) => undefined)}
        onStop={vi.fn()}
        running={false}
        sessionID={SESSION}
        dictation={null}
      />
    </I18nProvider>,
  )
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.getByTestId("attach-button")
  await user.click(trigger)
  return trigger
}

beforeEach(() => {
  mocks.uploadChatFile.mockReset()
  mocks.uploadChatFile.mockResolvedValue({
    name: "report.pdf",
    displayName: "report.pdf",
    size: 11,
    mtime: "2026-11-18T12:00:00.000Z",
    mime: "application/pdf",
    origin: "upload",
    sha256: "a".repeat(64),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("composer add sheet (below 640px)", () => {
  it("renders the same row set as the desktop panel in a labelled modal dialog", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    const user = userEvent.setup()
    const desktop = renderComposer()
    await openMenu(user)
    const desktopRows = screen.getAllByRole("menuitem").map((item) => item.textContent)
    desktop.unmount()
    matchMedia.mockRestore()

    const sheetMatch = stubMatchMedia(SHEET_COARSE)
    try {
      renderComposer()
      // Closed sheet trigger: aria-controls omitted, as on desktop.
      expect(screen.getByTestId("attach-button")).not.toHaveAttribute("aria-controls")
      const trigger = await openMenu(user)

      expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const sheet = screen.getByTestId("composer-add-sheet")
      expect(sheet).toHaveAttribute("role", "dialog")
      expect(sheet).toHaveAttribute("aria-modal", "true")
      expect(sheet).toHaveAccessibleName("Add to message")
      expect(screen.getByTestId("composer-add-close")).toHaveAccessibleName("Close")

      // Same visual rows as the desktop panel, but inside the modal dialog
      // the row is a plain button (role=button by name), never an orphan
      // menuitem: there is no menu ancestor in the sheet presentation.
      expect(screen.queryAllByRole("menuitem")).toHaveLength(0)
      const items = screen.getAllByRole("button", { name: /Add files/ })
      expect(items).toHaveLength(1)
      expect(items[0]).not.toHaveAttribute("role")
      expect(items.map((item) => item.textContent)).toEqual(desktopRows)
      expect(trigger).toHaveAttribute("aria-controls", sheet.id)
      // Coarse pointers get 44px rows in the sheet, at the spec 08 radius.
      expect(items[0]).toHaveClass("min-h-11", "rounded-card")
      expect(document.activeElement).toBe(screen.getByTestId("composer-add-files"))
    } finally {
      sheetMatch.mockRestore()
    }
  })

  it("Escape closes the sheet and returns focus to the plus button", async () => {
    const matchMedia = stubMatchMedia(SHEET_COARSE)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      expect(screen.getByTestId("composer-add-sheet")).toBeInTheDocument()

      await user.keyboard("{Escape}")

      expect(screen.queryByTestId("composer-add-sheet")).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("the backdrop closes the sheet and restores focus to the plus button", async () => {
    const matchMedia = stubMatchMedia(SHEET_COARSE)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)

      fireEvent.click(screen.getByTestId("composer-add-sheet-backdrop"))

      expect(screen.queryByTestId("composer-add-sheet")).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("Tab wraps inside the sheet instead of escaping to the composer behind it", async () => {
    const matchMedia = stubMatchMedia(SHEET_COARSE)
    try {
      const user = userEvent.setup()
      renderComposer()
      await openMenu(user)
      const row = screen.getByTestId("composer-add-files")
      const close = screen.getByTestId("composer-add-close")
      expect(document.activeElement).toBe(row)

      await user.tab()
      expect(document.activeElement).toBe(close)
      await user.tab()
      expect(document.activeElement).toBe(row)
      await user.tab({ shift: true })
      expect(document.activeElement).toBe(close)
      await user.tab({ shift: true })
      expect(document.activeElement).toBe(row)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("the close button dismisses the sheet with focus back on the plus button", async () => {
    const matchMedia = stubMatchMedia(SHEET_COARSE)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)

      await user.click(screen.getByTestId("composer-add-close"))

      expect(screen.queryByTestId("composer-add-sheet")).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("crossing the breakpoint while open refocuses the row in the new presentation", async () => {
    const live = stubMatchMediaLive(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      const desktopRow = screen.getByTestId("composer-add-files")
      expect(desktopRow).toHaveAttribute("role", "menuitem")
      expect(document.activeElement).toBe(desktopRow)

      // Desktop -> sheet: the menuitem row unmounts; focus must land on the
      // sheet's plain-button row, not drop to <body> (modal focus maintained).
      act(() => live.set("(min-width: 640px)", false))

      const sheet = screen.getByTestId("composer-add-sheet")
      expect(screen.queryByTestId("composer-add-menu")).toBeNull()
      expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
      expect(trigger).toHaveAttribute("aria-controls", sheet.id)
      const sheetRow = screen.getByRole("button", { name: /Add files/ })
      expect(sheetRow).toBe(screen.getByTestId("composer-add-files"))
      expect(sheetRow).not.toHaveAttribute("role")
      expect(screen.queryAllByRole("menuitem")).toHaveLength(0)
      expect(document.activeElement).toBe(sheetRow)

      // Sheet -> desktop: back to a menuitem, still focused after remount.
      act(() => live.set("(min-width: 640px)", true))

      expect(screen.getByTestId("composer-add-menu")).toBeInTheDocument()
      expect(screen.queryByTestId("composer-add-sheet")).toBeNull()
      expect(trigger).toHaveAttribute("aria-haspopup", "menu")
      const menuRow = screen.getByTestId("composer-add-files")
      expect(menuRow).toHaveAttribute("role", "menuitem")
      expect(document.activeElement).toBe(menuRow)
    } finally {
      live.spy.mockRestore()
    }
  })

  it("uses the German catalogue for the sheet heading, rows and close affordance", async () => {
    const matchMedia = stubMatchMedia(SHEET_COARSE)
    try {
      const user = userEvent.setup()
      renderComposer("de")
      await openMenu(user)

      expect(screen.getByTestId("composer-add-sheet")).toHaveAccessibleName(
        "Zur Nachricht hinzufügen",
      )
      expect(screen.getByTestId("composer-add-files")).toHaveTextContent("Dateien hinzufügen")
      expect(screen.getByTestId("composer-add-close")).toHaveAccessibleName("Schließen")
    } finally {
      matchMedia.mockRestore()
    }
  })
})
