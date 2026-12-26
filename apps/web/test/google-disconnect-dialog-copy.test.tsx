import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import * as i18n from "../src/i18n"
import { I18nProvider } from "../src/i18n/provider"
import {
  GoogleDisconnectDialog,
  googleDisconnectDialogCopySeat,
} from "../src/apps/GoogleDisconnectDialog"
import type { AppNotice } from "../src/apps/errors"

// jsdom has no wasm: record the island contract while the React h2/p and the
// whole alertdialog keep the accessible copy and interactive controls. Rust
// tests cover the visuals, AA inks and a11y hiding.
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

const EN_TITLE = "Disconnect Google?"
const EN_BODY =
  "The grant is revoked at Google and the stored tokens are deleted. Gmail and Calendar tools stop working until you connect again."
const DE_TITLE = "Google trennen?"
const DE_BODY =
  "Die Freigabe wird bei Google widerrufen und die gespeicherten Tokens werden gelöscht. Gmail- und Kalender-Tools funktionieren nicht mehr, bis du dich erneut verbindest."
const ISLAND = "openchat-google-disconnect-dialog-copy"

function renderDialog(
  locale: "en" | "de",
  overrides: { removing?: boolean; problem?: AppNotice | null } = {},
) {
  const onCancel = vi.fn()
  const onConfirm = vi.fn()
  const view = render(
    <I18nProvider initialLocale={locale}>
      <GoogleDisconnectDialog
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

describe("google disconnect dialog copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 254 pt narrow copy column: 16 title columns at 26 pt/line (--text-base--
    // line-height 1.625rem), 12 pt gap-3, 18 body columns at 20 pt/line.
    expect(googleDisconnectDialogCopySeat(EN_TITLE, EN_BODY)).toBe(224)
    expect(googleDisconnectDialogCopySeat(DE_TITLE, DE_BODY)).toBe(238)
    // One title line + gap-3 + one body line = 58 pt floor.
    expect(googleDisconnectDialogCopySeat("x", "x")).toBe(58)
    expect(googleDisconnectDialogCopySeat("", "")).toBe(58)
    // Exact 320 pt boundary (8 title lines + 5 body lines) and the next line.
    expect(googleDisconnectDialogCopySeat("x".repeat(128), "x".repeat(90))).toBe(320)
    expect(googleDisconnectDialogCopySeat("x".repeat(128), "x".repeat(108))).toBeNull()
    // Oversized copy returns null instead of clipping.
    expect(googleDisconnectDialogCopySeat("X".repeat(400), EN_BODY)).toBeNull()
    expect(googleDisconnectDialogCopySeat(EN_TITLE, "界".repeat(400))).toBeNull()
    expect(googleDisconnectDialogCopySeat(EN_TITLE, "🙂".repeat(400))).toBeNull()
  })

  it("passes strict en props while keeping the host alertdialog and controls", async () => {
    const user = userEvent.setup()
    const { onCancel, onConfirm } = renderDialog("en")

    const dialog = screen.getByTestId("apps-google-disconnect-dialog")
    expect(dialog).toHaveAttribute("role", "alertdialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog).toHaveAttribute("aria-labelledby", "apps-google-disconnect-title")
    expect(dialog).toHaveAttribute("aria-describedby", "apps-google-disconnect-body")
    expect(dialog).toHaveAttribute("tabindex", "-1")
    const card = dialog.firstElementChild!
    expect(card).toHaveClass(
      "flex", "max-h-[calc(100dvh-2rem)]", "w-full", "max-w-md", "flex-col",
      "gap-3", "overflow-y-auto", "rounded-card", "border", "border-subtle", "bg-elevated", "p-4",
    )

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 2 })
    expect(heading).toHaveAttribute("id", "apps-google-disconnect-title")
    expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
    const body = screen.getByText(EN_BODY)
    expect(body.tagName).toBe("P")
    expect(body).toHaveAttribute("id", "apps-google-disconnect-body")
    expect(body).toHaveClass("break-words", "text-sm", "text-secondary")

    // Only h2 + p sit inside the relative seated overlay; the error banner
    // and buttons stay React/DOM outside it and reachable.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative", "flex", "flex-col", "gap-3")
    expect((overlay as HTMLElement).style.height).toBe("224px")
    expect(overlay.contains(body)).toBe(true)
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-full", "w-full")

    const cancel = screen.getByRole("button", { name: "Cancel" })
    const confirm = screen.getByTestId("apps-google-disconnect-confirm")
    expect(confirm).toHaveTextContent("Disconnect")
    expect(overlay.contains(cancel)).toBe(false)
    expect(overlay.contains(confirm)).toBe(false)
    expect(document.activeElement).toBe(cancel)

    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await user.click(cancel)
    expect(onCancel).toHaveBeenCalledTimes(1)

    expect(seen).toEqual([{
      island: ISLAND,
      props: { titleText: EN_TITLE, bodyText: EN_BODY, seat: 224 },
    }])
  })

  it("passes German props with the 238 pt seat and keeps error/busy states host-owned", () => {
    const problem: AppNotice = { key: "apps.error.failed" }
    const { rerender } = renderDialog("de", { problem })
    expect(screen.getByRole("heading", { name: DE_TITLE, level: 2 }))
      .toHaveAttribute("id", "apps-google-disconnect-title")
    expect(screen.getByText(DE_BODY)).toHaveAttribute("id", "apps-google-disconnect-body")
    expect(screen.getByRole("alert")).toHaveTextContent("Die Aktion ist fehlgeschlagen.")
    const overlay = screen.getByRole("heading", { name: DE_TITLE, level: 2 }).parentElement!
    expect((overlay as HTMLElement).style.height).toBe("238px")
    expect(overlay.contains(screen.getByRole("alert"))).toBe(false)
    expect(overlay.contains(screen.getByRole("button", { name: "Abbrechen" }))).toBe(false)
    expect(seen.filter((entry) => entry.island === ISLAND)).toEqual([{
      island: ISLAND,
      props: { titleText: DE_TITLE, bodyText: DE_BODY, seat: 238 },
    }])
    expect(seen.some((entry) => entry.island === "openchat-error-banner")).toBe(true)

    rerender(
      <I18nProvider initialLocale="de">
        <GoogleDisconnectDialog
          removing
          problem={problem}
          onCancel={vi.fn()}
          onConfirm={vi.fn()}
        />
      </I18nProvider>,
    )
    expect(screen.getByRole("button", { name: "Abbrechen" })).toBeDisabled()
    expect(screen.getByTestId("apps-google-disconnect-confirm")).toBeDisabled()
    expect(screen.getByTestId("apps-google-disconnect-confirm")).toHaveTextContent("Trenne…")
    expect(screen.getByTestId("apps-google-disconnect-dialog")).toHaveFocus()
    expect(seen.filter((entry) => entry.island === ISLAND)).toEqual([{
      island: ISLAND,
      props: { titleText: DE_TITLE, bodyText: DE_BODY, seat: 238 },
    }])
  })

  it("keeps over-cap copy in scrolling host DOM without mounting the island", async () => {
    const user = userEvent.setup()
    const { translate: original } = await vi.importActual<typeof import("../src/i18n")>(
      "../src/i18n",
    )
    const translate = vi.spyOn(i18n, "translate")
    try {
      for (const body of ["x".repeat(400), "界".repeat(400), "🙂".repeat(400)]) {
        translate.mockImplementation((locale, key, vars) =>
          key === "apps.google.disconnectBody" ? body : original(locale, key, vars))
        expect(googleDisconnectDialogCopySeat(EN_TITLE, body)).toBeNull()
        const { onConfirm, unmount } = renderDialog("en", {
          problem: { key: "apps.error.failed" },
        })
        const dialog = screen.getByTestId("apps-google-disconnect-dialog")
        const card = dialog.firstElementChild!
        const heading = screen.getByRole("heading", { name: EN_TITLE, level: 2 })
        const paragraph = screen.getByText(body)

        expect(card).toHaveClass("max-h-[calc(100dvh-2rem)]", "overflow-y-auto")
        expect(heading).toHaveAttribute("id", "apps-google-disconnect-title")
        expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
        expect(paragraph).toHaveAttribute("id", "apps-google-disconnect-body")
        expect(paragraph).toHaveClass("break-words", "text-sm", "text-secondary")
        expect(heading.parentElement).toHaveClass("flex", "flex-col", "gap-3")
        expect(heading.parentElement).not.toHaveClass("relative")
        expect((heading.parentElement as HTMLElement).style.height).toBe("")
        expect(dialog.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(seen.some((entry) => entry.island === ISLAND)).toBe(false)
        expect(screen.getByRole("alert")).toHaveTextContent("The action failed.")

        await user.click(screen.getByTestId("apps-google-disconnect-confirm"))
        expect(onConfirm).toHaveBeenCalledTimes(1)
        unmount()
        seen.length = 0
      }
    } finally {
      translate.mockRestore()
    }
  })

  it("keeps Tab wrap, Escape and the busy focus park host-only", async () => {
    const user = userEvent.setup()
    const { onCancel, rerender } = renderDialog("en")
    const dialog = screen.getByTestId("apps-google-disconnect-dialog")
    const cancel = screen.getByRole("button", { name: "Cancel" })
    const confirm = screen.getByTestId("apps-google-disconnect-confirm")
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
        <GoogleDisconnectDialog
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
