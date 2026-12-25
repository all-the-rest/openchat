import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ArchiveSessionDialog, archiveDialogCopySeat } from "../src/chat/ArchiveSessionDialog"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: record the island contract while the React h2/p and the
// whole dialog keep the accessible copy and interactive controls. Rust tests
// cover the visuals, AA inks and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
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

const EN_TITLE = "Archive this chat?"
const EN_BODY = (title: string) =>
  `Archive ${title}? It will leave the sidebar and stay reachable through search, where you can unarchive it.`
const DE_TITLE = "Diesen Chat archivieren?"
const DE_BODY = (title: string) =>
  `Chat ${title} archivieren? Er verschwindet aus der Seitenleiste und bleibt über die Suche erreichbar, wo du ihn wiederherstellen kannst.`
const CHAT_TITLE = "Debug session"
const LONG_TITLE = "Mein sehr langer Chat-Titel über das Deployment"

function renderDialog(
  locale: "en" | "de",
  title = CHAT_TITLE,
  overrides: { busy?: boolean; failed?: boolean } = {},
) {
  const onCancel = vi.fn()
  const onConfirm = vi.fn()
  const view = render(
    <I18nProvider initialLocale={locale}>
      <ArchiveSessionDialog
        title={title}
        busy={overrides.busy ?? false}
        failed={overrides.failed ?? false}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </I18nProvider>,
  )
  return { onCancel, onConfirm, ...view }
}

beforeEach(() => {
  seen.length = 0
})

describe("archive dialog copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, long titles, the floor and the cap", () => {
    // 254 pt narrow copy column: 24 pt title + 12 pt gap-3 + 4 * 20 pt body.
    expect(archiveDialogCopySeat(EN_TITLE, EN_BODY(CHAT_TITLE))).toBe(116)
    expect(archiveDialogCopySeat(DE_TITLE, DE_BODY(CHAT_TITLE))).toBe(156)
    expect(archiveDialogCopySeat(EN_TITLE, EN_BODY(LONG_TITLE))).toBe(156)
    expect(archiveDialogCopySeat(DE_TITLE, DE_BODY(LONG_TITLE))).toBe(176)
    // One title line + gap-3 + one body line = 56 pt floor.
    expect(archiveDialogCopySeat("x", "x")).toBe(56)
    expect(archiveDialogCopySeat("", "")).toBe(56)
    // Arbitrary-length user titles reach the 320 pt cap.
    expect(archiveDialogCopySeat(EN_TITLE, EN_BODY("X".repeat(400)))).toBe(320)
    expect(archiveDialogCopySeat("X".repeat(400), "x")).toBe(320)
    // Cover the conservative wrap: 24 title columns, 28 body columns.
    expect(archiveDialogCopySeat("x".repeat(25), "x".repeat(29))).toBe(100)
  })

  it("passes strict title/body/seat props while keeping the host dialog and controls", async () => {
    const user = userEvent.setup()
    const { onCancel, onConfirm } = renderDialog("en")

    const dialog = screen.getByTestId("chat-archive-dialog")
    expect(dialog).toHaveAttribute("role", "alertdialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog).toHaveAttribute("aria-labelledby", "chat-archive-title")
    expect(dialog).toHaveAttribute("aria-describedby", "chat-archive-body")
    const card = dialog.firstElementChild!
    expect(card).toHaveClass("max-w-md", "flex-col", "gap-3", "rounded-card", "border", "border-subtle", "bg-elevated", "p-4")

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 2 })
    expect(heading).toHaveAttribute("id", "chat-archive-title")
    expect(heading).toHaveClass("text-base", "font-semibold")
    const body = screen.getByText(EN_BODY(CHAT_TITLE))
    expect(body.tagName).toBe("P")
    expect(body).toHaveAttribute("id", "chat-archive-body")
    expect(body).toHaveClass("text-sm", "text-secondary")

    // Only h2 + p sit inside the relative seated overlay; ack, buttons and
    // error banner stay React/DOM outside it and reachable.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative", "h-[var(--archive-dialog-copy-seat)]")
    expect(overlay.getAttribute("style")).toContain("--archive-dialog-copy-seat: 116px")
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-archive-dialog-copy"]'))
      .toHaveClass("h-[var(--archive-dialog-copy-seat)]", "w-full")

    const ack = screen.getByTestId("chat-archive-ack")
    const cancel = screen.getByTestId("chat-archive-cancel")
    const confirm = screen.getByTestId("chat-archive-confirm")
    expect(overlay.contains(ack)).toBe(false)
    expect(overlay.contains(cancel)).toBe(false)
    expect(overlay.contains(confirm)).toBe(false)
    expect(confirm).toBeDisabled()
    expect(document.activeElement).toBe(ack)

    await user.click(ack)
    expect(confirm).toBeEnabled()
    expect(confirm).toHaveAttribute("aria-describedby", "chat-archive-ack-label")
    expect(document.getElementById("chat-archive-ack-label")).toHaveTextContent("I understand this chat will be archived")
    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await user.click(cancel)
    expect(onCancel).toHaveBeenCalledTimes(1)

    expect(seen).toEqual([{
      island: "openchat-archive-dialog-copy",
      props: { titleText: EN_TITLE, bodyText: EN_BODY(CHAT_TITLE), seat: 116 },
    }])
  })

  it("passes German props with a long user title and keeps error/busy host state", () => {
    const { rerender } = renderDialog("de", LONG_TITLE, { failed: true })
    expect(screen.getByRole("heading", { name: DE_TITLE, level: 2 }))
      .toHaveAttribute("id", "chat-archive-title")
    expect(screen.getByText(DE_BODY(LONG_TITLE)))
      .toHaveAttribute("id", "chat-archive-body")
    expect(screen.getByRole("alert")).toBeInTheDocument()
    expect(screen.getByTestId("chat-archive-dialog").firstElementChild!.firstElementChild!
      .getAttribute("style")).toContain("--archive-dialog-copy-seat: 176px")
    expect(seen.find((entry) => entry.island === "openchat-archive-dialog-copy")).toEqual({
      island: "openchat-archive-dialog-copy",
      props: { titleText: DE_TITLE, bodyText: DE_BODY(LONG_TITLE), seat: 176 },
    })
    // The ErrorBanner remains its own island below the copy overlay.
    expect(seen.some((entry) => entry.island === "openchat-error-banner")).toBe(true)

    rerender(
      <I18nProvider initialLocale="de">
        <ArchiveSessionDialog
          title={LONG_TITLE}
          busy
          failed
          onCancel={vi.fn()}
          onConfirm={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(screen.getByTestId("chat-archive-ack")).toBeDisabled()
    expect(screen.getByTestId("chat-archive-cancel")).toBeDisabled()
    expect(screen.getByTestId("chat-archive-confirm")).toBeDisabled()
    const overlay = screen.getByRole("heading", { name: DE_TITLE, level: 2 }).parentElement!
    expect(overlay.contains(screen.getByRole("alert"))).toBe(false)
    expect(screen.getByTestId("chat-archive-dialog")
      .querySelector('[data-rune-island="openchat-archive-dialog-copy"]'))
      .toBeInTheDocument()
  })

  it("keeps the Tab cycle and Escape host-only", async () => {
    const user = userEvent.setup()
    const { onCancel } = renderDialog("en")
    const ack = screen.getByTestId("chat-archive-ack")
    expect(document.activeElement).toBe(ack)
    await user.tab()
    expect(document.activeElement).toBe(screen.getByTestId("chat-archive-cancel"))
    await user.tab()
    expect(document.activeElement).toBe(ack)
    await user.keyboard("{Escape}")
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
