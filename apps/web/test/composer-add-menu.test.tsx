import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ uploadChatFile: vi.fn() }))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: { ...actual.api, uploadChatFile: mocks.uploadChatFile } }
})

/** What the attachment strip island was last given (the rest is Rust-tested). */
const rune = vi.hoisted(() => ({
  seen: [] as Array<{ island: string; props: Record<string, unknown> }>,
}))

vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    rune.seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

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
  rune.seen.length = 0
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

describe("composer add menu (desktop panel)", () => {
  it("opens a menu above the composer from the plus button with only the Add files row", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      // Closed: aria-controls is omitted (no dangling IDREF to a panel that
      // is not rendered); it appears only while open, both presentations.
      const closedTrigger = screen.getByTestId("attach-button")
      expect(closedTrigger).toHaveAttribute("aria-expanded", "false")
      expect(closedTrigger).not.toHaveAttribute("aria-controls")
      const trigger = await openMenu(user)

      expect(trigger).toHaveAttribute("aria-haspopup", "menu")
      expect(trigger).toHaveAttribute("aria-expanded", "true")
      const panel = screen.getByTestId("composer-add-menu")
      expect(panel).toHaveAttribute("role", "menu")
      expect(trigger).toHaveAttribute("aria-controls", panel.id)

      const items = screen.getAllByRole("menuitem")
      expect(items).toHaveLength(1)
      expect(items[0]).toHaveTextContent("Add files")
      expect(items[0]).toHaveTextContent("Attach a file from this device")
      // First row is the highlighted default target (spec 04), at the spec 08
      // add-menu radius (`radius-md` = rounded-card 16px, not rounded-row).
      expect(items[0]).toHaveClass("bg-hover", "min-h-9", "rounded-card")
      expect(items[0]).not.toHaveClass("rounded-row")
      // No optional capability rows: no host advertises a composer tool
      // toggle today (docs/implementation/43), so nothing fake-disabled.
      expect(screen.queryByText(/web search/i)).toBeNull()
      expect(screen.queryByText(/image generation/i)).toBeNull()
      expect(screen.queryByText(/deep research/i)).toBeNull()
      // Focus moved to the first row on open (ChatMenu precedent).
      expect(document.activeElement).toBe(items[0])
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("Add files invokes the existing picker path, closes, and returns focus to the plus button", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      const input = screen.getByTestId("attachment-input") as HTMLInputElement
      const clickSpy = vi.spyOn(input, "click").mockImplementation(() => undefined)

      await user.click(screen.getByTestId("composer-add-files"))

      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(screen.queryByTestId("composer-add-menu")).toBeNull()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("still uploads through the hidden input after the menu action and refocuses the plus button", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      const input = screen.getByTestId("attachment-input") as HTMLInputElement
      vi.spyOn(input, "click").mockImplementation(() => undefined)
      await user.click(screen.getByTestId("composer-add-files"))

      fireEvent.change(input, {
        target: { files: [new File(["%PDF-1.7\n"], "report.pdf", { type: "application/pdf" })] },
      })

      await waitFor(() => {
        const props = rune.seen.at(-1)?.props as
          | { items?: Array<{ status: string }> }
          | undefined
        expect(props?.items?.[0]?.status).toBe("ready")
      })
      expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File))
      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("a cancelled picker refocuses the plus button (native cancel event)", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      const input = screen.getByTestId("attachment-input") as HTMLInputElement
      vi.spyOn(input, "click").mockImplementation(() => undefined)

      await user.click(screen.getByTestId("composer-add-files"))
      expect(document.activeElement).toBe(trigger)

      // Simulate the browser parking focus elsewhere while the picker is
      // open, then firing `cancel` when the user dismisses it: the native
      // listener (React has no typed onCancel) must re-park focus.
      screen.getByTestId("composer").focus()
      expect(document.activeElement).not.toBe(trigger)
      fireEvent(input, new Event("cancel"))

      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("Escape closes and returns focus to the plus button", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      expect(screen.getByTestId("composer-add-menu")).toBeInTheDocument()

      await user.keyboard("{Escape}")

      expect(screen.queryByTestId("composer-add-menu")).toBeNull()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(document.activeElement).toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("an outside click closes without stealing focus from the displaced target", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      expect(document.activeElement).toBe(screen.getByTestId("composer-add-files"))

      await user.click(screen.getByTestId("composer"))

      expect(screen.queryByTestId("composer-add-menu")).toBeNull()
      expect(document.activeElement).toBe(screen.getByTestId("composer"))
      expect(document.activeElement).not.toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("Tab out of the desktop menu closes it displaced-only (focus not forced to the plus button)", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      // Focus is on the only row (first and last); Tab leaves the menu like
      // the ChatMenu contract: close(false), no focus steal back to trigger.
      expect(document.activeElement).toBe(screen.getByTestId("composer-add-files"))

      await user.tab()

      expect(screen.queryByTestId("composer-add-menu")).toBeNull()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(trigger).not.toHaveAttribute("aria-controls")
      expect(document.activeElement).not.toBe(trigger)
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("clicking the plus button again toggles the panel closed; arrows wrap and Home/End are no-op-safe on the single row", async () => {
    const matchMedia = stubMatchMedia(DESKTOP)
    try {
      const user = userEvent.setup()
      renderComposer()
      const trigger = await openMenu(user)
      const row = screen.getByTestId("composer-add-files")

      await user.keyboard("{ArrowDown}")
      expect(document.activeElement).toBe(row)
      await user.keyboard("{ArrowUp}")
      expect(document.activeElement).toBe(row)
      // Home/End on the single row: first and last are the same element, so
      // both are no-ops — focus stays on the row and the panel stays open.
      await user.keyboard("{Home}")
      expect(document.activeElement).toBe(row)
      await user.keyboard("{End}")
      expect(document.activeElement).toBe(row)
      expect(screen.getByTestId("composer-add-menu")).toBeInTheDocument()
      expect(trigger).toHaveAttribute("aria-expanded", "true")

      await user.click(trigger)
      expect(screen.queryByTestId("composer-add-menu")).toBeNull()
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    } finally {
      matchMedia.mockRestore()
    }
  })
})
