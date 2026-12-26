import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { RemoveWorktreeDialog, removeWorktreeCopySeat } from "../src/worktrees/RemoveWorktreeDialog"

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

const EN_TITLE = "Remove this worktree?"
const EN_BODY = (directory: string) =>
  `Removing ${directory} deletes the working directory; the branch itself stays.`
const EN_DIRTY =
  "The removal is refused while the worktree has uncommitted changes. Forcing it discards those changes permanently."
const DE_TITLE = "Diesen Worktree entfernen?"
const DE_BODY = (directory: string) =>
  `Das Entfernen von ${directory} löscht das Arbeitsverzeichnis; der Branch selbst bleibt.`
const DE_DIRTY =
  "Solange der Worktree unbestätigte Änderungen hat, wird das Entfernen abgelehnt. Erzwingen verwirft diese Änderungen endgültig."
const SHORT_DIRECTORY = "foo"
const LONG_DIRECTORY = "/workspace/.worktrees/notes"

function renderDialog(
  locale: "en" | "de",
  directory = SHORT_DIRECTORY,
  overrides: { removing?: boolean; problem?: "dirty" | "unknown" | "failed" | null } = {},
) {
  const onCancel = vi.fn()
  const onRemove = vi.fn()
  const view = render(
    <I18nProvider initialLocale={locale}>
      <RemoveWorktreeDialog
        target={{ directory, branch: "feat/notes", projectID: "proj_1" }}
        removing={overrides.removing ?? false}
        problem={overrides.problem ?? null}
        onCancel={onCancel}
        onRemove={onRemove}
      />
    </I18nProvider>,
  )
  return { onCancel, onRemove, ...view }
}

beforeEach(() => {
  seen.length = 0
})

describe("remove worktree copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, long directories, the floor and the cap", () => {
    // 254 pt narrow copy column: 18 code-point columns for all three lines,
    // 24 pt title, two 12 pt gap-3 gaps, 20 pt per text-sm body line.
    expect(removeWorktreeCopySeat(EN_TITLE, EN_BODY(SHORT_DIRECTORY), EN_DIRTY)).toBe(292)
    expect(removeWorktreeCopySeat(DE_TITLE, DE_BODY(SHORT_DIRECTORY), DE_DIRTY)).toBe(312)
    // The real directories in the worktrees list push the estimate to 332 > 320.
    expect(removeWorktreeCopySeat(EN_TITLE, EN_BODY(LONG_DIRECTORY), EN_DIRTY)).toBeNull()
    expect(removeWorktreeCopySeat(DE_TITLE, DE_BODY(LONG_DIRECTORY), DE_DIRTY)).toBeNull()
    // One title line + gap-3 + one body line + gap-3 + one dirty line = 88 pt floor.
    expect(removeWorktreeCopySeat("x", "x", "x")).toBe(88)
    expect(removeWorktreeCopySeat("", "", "")).toBe(88)
    // Exact cap boundary (4 title lines + 5 body + 5 dirty lines) and the next line.
    expect(removeWorktreeCopySeat("x".repeat(55), "x".repeat(90), "x".repeat(90))).toBe(320)
    expect(removeWorktreeCopySeat("x".repeat(55), "x".repeat(108), "x".repeat(90))).toBeNull()
    expect(removeWorktreeCopySeat("x".repeat(19), "x".repeat(108), "x".repeat(108))).toBe(312)
    expect(removeWorktreeCopySeat("x".repeat(19), "x".repeat(126), "x".repeat(108))).toBeNull()
    expect(removeWorktreeCopySeat("x".repeat(19), "x".repeat(108), "x".repeat(126))).toBeNull()
    // Cover the conservative wrap of all three 18-column estimates.
    expect(removeWorktreeCopySeat("x".repeat(25), "x".repeat(29), "x".repeat(29))).toBe(152)
    expect(removeWorktreeCopySeat(EN_TITLE, EN_BODY(SHORT_DIRECTORY), "x".repeat(400))).toBeNull()
  })

  it("passes strict title/body/dirty/seat props while keeping the host dialog and controls", async () => {
    const user = userEvent.setup()
    const { onCancel, onRemove } = renderDialog("en")

    const dialog = screen.getByTestId("worktree-remove-dialog")
    expect(dialog).toHaveAttribute("role", "alertdialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog).toHaveAttribute("aria-labelledby", "worktree-remove-title")
    const card = dialog.firstElementChild!
    expect(card).toHaveClass("max-w-md", "flex-col", "gap-3", "rounded-card", "border", "border-subtle", "bg-elevated", "p-4")
    expect(card).not.toHaveClass("overflow-y-auto")

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 2 })
    expect(heading).toHaveAttribute("id", "worktree-remove-title")
    expect(heading).toHaveClass("text-base", "font-semibold", "break-words")
    const body = screen.getByText(EN_BODY(SHORT_DIRECTORY))
    expect(body.tagName).toBe("P")
    expect(body).toHaveClass("text-sm", "text-secondary", "break-words")
    const dirty = screen.getByText(EN_DIRTY)
    expect(dirty.tagName).toBe("P")
    expect(dirty).toHaveClass("text-sm", "text-secondary", "break-words")

    // Only h2 + both p sit inside the relative seated overlay; the error
    // banner and buttons stay React/DOM outside it and reachable.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative", "flex", "flex-col", "gap-3")
    expect((overlay as HTMLElement).style.height).toBe("292px")
    expect(overlay.contains(body)).toBe(true)
    expect(overlay.contains(dirty)).toBe(true)
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-remove-worktree-copy"]'))
      .toHaveClass("h-full", "w-full")

    const cancel = screen.getByRole("button", { name: "Cancel" })
    const confirm = screen.getByTestId("worktree-remove-confirm")
    const force = screen.getByTestId("worktree-remove-force")
    expect(overlay.contains(cancel)).toBe(false)
    expect(overlay.contains(confirm)).toBe(false)
    expect(overlay.contains(force)).toBe(false)
    expect(document.activeElement).toBe(cancel)

    await user.click(confirm)
    expect(onRemove).toHaveBeenCalledWith(false)
    await user.click(force)
    expect(onRemove).toHaveBeenCalledWith(true)
    await user.click(cancel)
    expect(onCancel).toHaveBeenCalledTimes(1)

    expect(seen).toEqual([{
      island: "openchat-remove-worktree-copy",
      props: {
        titleText: EN_TITLE,
        bodyText: EN_BODY(SHORT_DIRECTORY),
        dirtyBodyText: EN_DIRTY,
        seat: 292,
      },
    }])
  })

  it("passes German props with error and busy state while keeping the banner outside the overlay", () => {
    const { rerender } = renderDialog("de", SHORT_DIRECTORY, { problem: "dirty" })
    expect(screen.getByRole("heading", { name: DE_TITLE, level: 2 }))
      .toHaveAttribute("id", "worktree-remove-title")
    expect(screen.getByText(DE_BODY(SHORT_DIRECTORY))).toBeInTheDocument()
    expect(screen.getByText(DE_DIRTY)).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Der Worktree hat unbestätigte Änderungen. Erzwingen verwirft sie.",
    )
    expect((screen.getByTestId("worktree-remove-dialog").firstElementChild!.firstElementChild! as HTMLElement)
      .style.height).toBe("312px")
    expect(seen.find((entry) => entry.island === "openchat-remove-worktree-copy")).toEqual({
      island: "openchat-remove-worktree-copy",
      props: {
        titleText: DE_TITLE,
        bodyText: DE_BODY(SHORT_DIRECTORY),
        dirtyBodyText: DE_DIRTY,
        seat: 312,
      },
    })
    expect(seen.some((entry) => entry.island === "openchat-error-banner")).toBe(true)

    rerender(
      <I18nProvider initialLocale="de">
        <RemoveWorktreeDialog
          target={{ directory: SHORT_DIRECTORY, branch: "feat/notes", projectID: "proj_1" }}
          removing
          problem="dirty"
          onCancel={vi.fn()}
          onRemove={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(screen.getByRole("button", { name: "Abbrechen" })).toBeDisabled()
    expect(screen.getByTestId("worktree-remove-confirm")).toBeDisabled()
    expect(screen.getByTestId("worktree-remove-confirm")).toHaveTextContent("Wird entfernt…")
    expect(screen.getByTestId("worktree-remove-force")).toBeDisabled()
    expect(screen.getByRole("heading", { name: DE_TITLE, level: 2 }).parentElement!
      .contains(screen.getByRole("alert"))).toBe(false)
  })

  it("keeps long-directory and over-cap copy in scrolling host DOM without mounting the island", async () => {
    const user = userEvent.setup()
    for (const directory of [
      LONG_DIRECTORY,
      "/workspace/.worktrees/" + "A".repeat(400),
      "/workspace/.worktrees/" + "界".repeat(400),
      "/workspace/.worktrees/" + "🙂".repeat(400),
    ]) {
      expect(removeWorktreeCopySeat(EN_TITLE, EN_BODY(directory), EN_DIRTY)).toBeNull()
      const { onRemove, unmount } = renderDialog("en", directory, { problem: "unknown" })
      const dialog = screen.getByTestId("worktree-remove-dialog")
      const card = dialog.firstElementChild!
      const heading = screen.getByRole("heading", { name: EN_TITLE, level: 2 })
      const body = screen.getByText(EN_BODY(directory))
      const dirty = screen.getByText(EN_DIRTY)

      expect(card).toHaveClass("max-h-[calc(100dvh-2rem)]", "overflow-y-auto")
      expect(heading).toHaveAttribute("id", "worktree-remove-title")
      expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
      expect(body).toHaveClass("break-words", "text-sm", "text-secondary")
      expect(dirty).toHaveClass("break-words", "text-sm", "text-secondary")
      expect((heading.parentElement as HTMLElement).style.height).toBe("")
      expect(dialog.querySelector('[data-rune-island="openchat-remove-worktree-copy"]')).toBeNull()
      expect(seen.some((entry) => entry.island === "openchat-remove-worktree-copy")).toBe(false)
      expect(screen.getByRole("alert")).toHaveTextContent("This worktree no longer exists.")

      await user.click(screen.getByTestId("worktree-remove-force"))
      expect(onRemove).toHaveBeenCalledWith(true)
      unmount()
      seen.length = 0
    }
  })

  it("keeps the Tab cycle, Escape and focus host-only", async () => {
    const user = userEvent.setup()
    const { onCancel } = renderDialog("en")
    const cancel = screen.getByRole("button", { name: "Cancel" })
    const force = screen.getByTestId("worktree-remove-force")
    expect(cancel).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId("worktree-remove-confirm")).toHaveFocus()
    await user.tab()
    expect(force).toHaveFocus()
    await user.tab()
    expect(cancel).toHaveFocus()
    await user.tab({ shift: true })
    expect(force).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
