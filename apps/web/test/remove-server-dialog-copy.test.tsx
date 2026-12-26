import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { RemoveServerDialog, removeServerDialogCopySeat } from "../src/apps/RemoveServerDialog"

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

const EN_TITLE = (server: string) => `Remove ${server}?`
const EN_BODY =
  "The server configuration stored on the host will be deleted. This cannot be undone."
const DE_TITLE = (server: string) => `${server} entfernen?`
const DE_BODY =
  "Die auf dem Host gespeicherte Serverkonfiguration wird gelöscht. Das kann nicht rückgängig gemacht werden."
const SHORT_SERVER = "foo"
const LONG_NAME = "a".repeat(40)

function renderDialog(
  locale: "en" | "de",
  serverLabel = SHORT_SERVER,
  overrides: { removing?: boolean; problem?: { key: "apps.error.failed" } | null } = {},
) {
  const onCancel = vi.fn()
  const onConfirm = vi.fn()
  const view = render(
    <I18nProvider initialLocale={locale}>
      <RemoveServerDialog
        serverLabel={serverLabel}
        removing={overrides.removing ?? false}
        problem={overrides.problem ?? null}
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

describe("remove server dialog copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, long server names, the floor and the cap", () => {
    // 254 pt narrow copy column: 16 title columns at 26 pt/line (--text-base--
    // line-height 1.625rem), 12 pt gap-3, 18 body columns at 20 pt/line.
    expect(removeServerDialogCopySeat(EN_TITLE(SHORT_SERVER), EN_BODY)).toBe(138)
    expect(removeServerDialogCopySeat(DE_TITLE(SHORT_SERVER), DE_BODY)).toBe(158)
    // A 40-char arbitrary server name grows the title to 3 (en) / 4 (de) lines.
    expect(removeServerDialogCopySeat(EN_TITLE(LONG_NAME), EN_BODY)).toBe(190)
    expect(removeServerDialogCopySeat(DE_TITLE(LONG_NAME), DE_BODY)).toBe(236)
    // One title line + gap-3 + one body line = 58 pt floor.
    expect(removeServerDialogCopySeat("x", "x")).toBe(58)
    expect(removeServerDialogCopySeat("", "")).toBe(58)
    // Exact 320 pt boundary (8 title lines + 5 body lines) and the next line.
    expect(removeServerDialogCopySeat("x".repeat(128), "x".repeat(90))).toBe(320)
    expect(removeServerDialogCopySeat("x".repeat(128), "x".repeat(108))).toBeNull()
    // Oversized server names or body copy return null instead of clipping.
    expect(removeServerDialogCopySeat(EN_TITLE("X".repeat(400)), EN_BODY)).toBeNull()
    expect(removeServerDialogCopySeat(DE_TITLE("界".repeat(400)), DE_BODY)).toBeNull()
    expect(removeServerDialogCopySeat(EN_TITLE("🙂".repeat(400)), EN_BODY)).toBeNull()
    expect(removeServerDialogCopySeat(EN_TITLE(SHORT_SERVER), "x".repeat(400))).toBeNull()
  })

  it("passes strict title/body/seat props while keeping the host dialog and controls", async () => {
    const user = userEvent.setup()
    const { onCancel, onConfirm } = renderDialog("en")

    const dialog = screen.getByTestId("apps-remove-dialog")
    expect(dialog).toHaveAttribute("role", "alertdialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog).toHaveAttribute("aria-labelledby", "apps-remove-title")
    expect(dialog).toHaveAttribute("aria-describedby", "apps-remove-body")
    expect(dialog).toHaveAttribute("tabindex", "-1")
    const card = dialog.firstElementChild!
    expect(card).toHaveClass(
      "flex", "max-h-[calc(100dvh-2rem)]", "w-full", "max-w-md", "flex-col",
      "gap-3", "overflow-y-auto", "rounded-card", "border", "border-subtle", "bg-elevated", "p-4",
    )

    const heading = screen.getByRole("heading", { name: EN_TITLE(SHORT_SERVER), level: 2 })
    expect(heading).toHaveAttribute("id", "apps-remove-title")
    expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
    const body = screen.getByText(EN_BODY)
    expect(body.tagName).toBe("P")
    expect(body).toHaveAttribute("id", "apps-remove-body")
    expect(body).toHaveClass("break-words", "text-sm", "text-secondary")

    // Only h2 + p sit inside the relative seated overlay; the error banner
    // and buttons stay React/DOM outside it and reachable.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative", "flex", "flex-col", "gap-3")
    expect((overlay as HTMLElement).style.height).toBe("138px")
    expect(overlay.contains(body)).toBe(true)
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-remove-server-dialog-copy"]'))
      .toHaveClass("h-full", "w-full")

    const cancel = screen.getByRole("button", { name: "Cancel" })
    const confirm = screen.getByTestId("apps-remove-confirm")
    expect(confirm).toHaveTextContent("Remove foo")
    expect(overlay.contains(cancel)).toBe(false)
    expect(overlay.contains(confirm)).toBe(false)
    expect(document.activeElement).toBe(cancel)

    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await user.click(cancel)
    expect(onCancel).toHaveBeenCalledTimes(1)

    expect(seen).toEqual([{
      island: "openchat-remove-server-dialog-copy",
      props: {
        titleText: EN_TITLE(SHORT_SERVER),
        bodyText: EN_BODY,
        seat: 138,
      },
    }])
  })

  it("passes German props with a long name, error and busy state while keeping the banner outside", () => {
    const { rerender } = renderDialog("de", LONG_NAME, { problem: { key: "apps.error.failed" } })
    expect(screen.getByRole("heading", { name: DE_TITLE(LONG_NAME), level: 2 }))
      .toHaveAttribute("id", "apps-remove-title")
    expect(screen.getByText(DE_BODY)).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("Die Aktion ist fehlgeschlagen.")
    expect((screen.getByTestId("apps-remove-dialog").firstElementChild!.firstElementChild! as HTMLElement)
      .style.height).toBe("236px")
    expect(seen.find((entry) => entry.island === "openchat-remove-server-dialog-copy")).toEqual({
      island: "openchat-remove-server-dialog-copy",
      props: {
        titleText: DE_TITLE(LONG_NAME),
        bodyText: DE_BODY,
        seat: 236,
      },
    })
    expect(seen.some((entry) => entry.island === "openchat-error-banner")).toBe(true)

    rerender(
      <I18nProvider initialLocale="de">
        <RemoveServerDialog
          serverLabel={LONG_NAME}
          removing
          problem={{ key: "apps.error.failed" }}
          onCancel={vi.fn()}
          onConfirm={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(screen.getByRole("button", { name: "Abbrechen" })).toBeDisabled()
    expect(screen.getByTestId("apps-remove-confirm")).toBeDisabled()
    expect(screen.getByTestId("apps-remove-confirm")).toHaveTextContent("Wird entfernt…")
    expect(screen.getByTestId("apps-remove-dialog")).toHaveFocus()
    expect(screen.getByRole("heading", { name: DE_TITLE(LONG_NAME), level: 2 }).parentElement!
      .contains(screen.getByRole("alert"))).toBe(false)
  })

  it("keeps long-name and over-cap copy in scrolling host DOM without mounting the island", async () => {
    const user = userEvent.setup()
    for (const serverLabel of [
      LONG_NAME + LONG_NAME + LONG_NAME + LONG_NAME,
      "X".repeat(400),
      "界".repeat(400),
      "🙂".repeat(400),
    ]) {
      expect(removeServerDialogCopySeat(EN_TITLE(serverLabel), EN_BODY)).toBeNull()
      const { onConfirm, unmount } = renderDialog("en", serverLabel, {
        problem: { key: "apps.error.failed" },
      })
      const dialog = screen.getByTestId("apps-remove-dialog")
      const card = dialog.firstElementChild!
      const heading = screen.getByRole("heading", { name: EN_TITLE(serverLabel), level: 2 })
      const body = screen.getByText(EN_BODY)

      expect(card).toHaveClass("max-h-[calc(100dvh-2rem)]", "overflow-y-auto")
      expect(heading).toHaveAttribute("id", "apps-remove-title")
      expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
      expect(body).toHaveAttribute("id", "apps-remove-body")
      expect(body).toHaveClass("break-words", "text-sm", "text-secondary")
      expect(heading.parentElement).toHaveClass("flex", "flex-col", "gap-3")
      expect(heading.parentElement).not.toHaveClass("relative")
      expect((heading.parentElement as HTMLElement).style.height).toBe("")
      expect(dialog.querySelector('[data-rune-island="openchat-remove-server-dialog-copy"]')).toBeNull()
      expect(seen.some((entry) => entry.island === "openchat-remove-server-dialog-copy")).toBe(false)
      expect(screen.getByRole("alert")).toHaveTextContent("The action failed.")

      await user.click(screen.getByTestId("apps-remove-confirm"))
      expect(onConfirm).toHaveBeenCalledTimes(1)
      unmount()
      seen.length = 0
    }
  })

  it("keeps the Tab cycle, Escape and focus park host-only", async () => {
    const user = userEvent.setup()
    const { onCancel, rerender } = renderDialog("en")
    const dialog = screen.getByTestId("apps-remove-dialog")
    const cancel = screen.getByRole("button", { name: "Cancel" })
    const confirm = screen.getByTestId("apps-remove-confirm")
    expect(cancel).toHaveFocus()
    await user.tab()
    expect(confirm).toHaveFocus()
    await user.tab()
    expect(cancel).toHaveFocus()
    await user.tab({ shift: true })
    expect(confirm).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(onCancel).toHaveBeenCalledTimes(1)

    rerender(
      <I18nProvider initialLocale="en">
        <RemoveServerDialog
          serverLabel={SHORT_SERVER}
          removing
          problem={null}
          onCancel={onCancel}
          onConfirm={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(dialog).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
