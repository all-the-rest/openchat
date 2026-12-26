import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { documentConflictSeat } from "../src/artifacts/DocumentConflict"
import { I18nProvider } from "../src/i18n/provider"
import {
  CURRENT_CONTENT,
  CURRENT_SOURCE,
  DOCUMENT_ID,
  EditorHarness,
  HEAD_SOURCE,
  conflict,
  endpoints,
  renderEditor,
  type,
} from "./document-editor-harness"

// jsdom has no wasm: record the island contract while the React fallback text,
// <pre> panes and action buttons keep their accessible/visible DOM presence.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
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

const TITLE_EN = "The document changed"
const TITLE_DE = "Das Dokument wurde geändert"
const BODY_EN = "Version 3 is now current; your draft is based on version 1."
const BODY_DE = "Version 3 ist jetzt aktuell; dein Entwurf basiert auf Version 1."
const BODY_EN_LONG =
  "Version 2147483647 is now current; your draft is based on version 2147483646."
const BODY_DE_LONG =
  "Version 2147483647 ist jetzt aktuell; dein Entwurf basiert auf Version 2147483646."

beforeEach(() => {
  vi.restoreAllMocks()
  seen.length = 0
})

async function showConflict(locale: "en" | "de" = "en") {
  const user = userEvent.setup()
  const api = endpoints({
    saveVersion: vi.fn(async () => ({ ok: false as const, reason: "conflict" as const, conflict: conflict() })),
  })
  if (locale === "en") {
    renderEditor({ api })
  } else {
    render(
      <I18nProvider initialLocale="de">
        <EditorHarness api={api} />
      </I18nProvider>,
    )
  }
  await waitFor(() => expect(screen.getByTestId("document-editor-source")).toHaveValue(HEAD_SOURCE))
  await type("my draft")
  await user.click(screen.getByTestId("document-save"))
  const card = await screen.findByTestId("document-conflict")
  return { card, user, api }
}

describe("document conflict copy island (#165, #261)", () => {
  it("computes exact host seats for real and long-version en/de bodies", () => {
    expect(documentConflictSeat(TITLE_EN, BODY_EN)).toBe(62)
    expect(documentConflictSeat(TITLE_DE, BODY_DE)).toBe(82)
    expect(documentConflictSeat(TITLE_EN, BODY_EN_LONG)).toBe(79)
    expect(documentConflictSeat(TITLE_DE, BODY_DE_LONG)).toBe(99)
    expect(documentConflictSeat(TITLE_EN, "x")).toBe(45)
    expect(documentConflictSeat(TITLE_EN, "x".repeat(4_000))).toBe(320)
  })

  it("passes strict title/body/seat props and keeps host semantics, panes and buttons", async () => {
    const { card, user, api } = await showConflict()

    expect(card).toHaveAttribute("role", "alert")
    expect(card).toHaveAttribute("aria-labelledby", "document-conflict-title")
    expect(card).toHaveClass("rounded-card", "border-warning/40", "bg-warning/5", "p-3")

    const heading = screen.getByRole("heading", { name: TITLE_EN, level: 3 })
    expect(heading).toHaveAttribute("id", "document-conflict-title")
    expect(heading).toHaveClass("text-sm", "font-semibold")
    const body = screen.getByText(BODY_EN)
    expect(body.tagName).toBe("P")
    expect(body).toHaveClass("text-xs", "text-muted")

    // Only h3 + p sit inside the relative seated overlay.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative", "flex", "flex-col", "gap-2")
    expect(overlay).toHaveStyle({ "--document-conflict-copy-seat": "62px" })
    expect(overlay.getAttribute("style")).toContain("--document-conflict-copy-seat: 62px")
    expect(overlay.contains(body)).toBe(true)
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-document-conflict-copy"]'))
      .toHaveClass("h-[var(--document-conflict-copy-seat)]", "w-full")

    // Both scrollable <pre> panes, both buttons and their testids stay DOM
    // outside the overlay, so user content and actions are never islanded.
    const draft = screen.getByTestId("document-conflict-draft")
    const current = await screen.findByTestId("document-conflict-current")
    expect(draft.tagName).toBe("PRE")
    expect(current.tagName).toBe("PRE")
    expect(draft).toHaveTextContent("my draft")
    expect(current).toHaveTextContent(CURRENT_SOURCE.trimEnd())
    expect(overlay.contains(draft)).toBe(false)
    expect(overlay.contains(current)).toBe(false)

    const loadCurrent = screen.getByTestId("document-load-current")
    const saveOnTop = screen.getByTestId("document-save-on-top")
    expect(overlay.contains(loadCurrent)).toBe(false)
    expect(overlay.contains(saveOnTop)).toBe(false)
    expect(loadCurrent).toHaveClass("btn", "btn-sm")
    expect(saveOnTop).toHaveClass("btn", "btn-primary", "btn-sm")
    // The overlay is pointer-events-none and ends at the seat: buttons work.
    await user.click(loadCurrent)
    await waitFor(() => expect(api.listDocumentVersions).toHaveBeenCalledWith(DOCUMENT_ID))
    expect(screen.queryByTestId("document-conflict")).toBeNull()

    expect(seen.length).toBeGreaterThan(0)
    for (const entry of seen) {
      expect(entry).toEqual({
        island: "openchat-document-conflict-copy",
        props: { titleText: TITLE_EN, bodyText: BODY_EN, seat: 62 },
      })
    }
  })

  it("passes German title/body and seat to the island", async () => {
    await showConflict("de")
    expect(screen.getByRole("heading", { name: TITLE_DE, level: 3 })).toBeInTheDocument()
    expect(screen.getByText(BODY_DE)).toBeInTheDocument()
    expect(seen).toEqual([{
      island: "openchat-document-conflict-copy",
      props: { titleText: TITLE_DE, bodyText: BODY_DE, seat: 82 },
    }])
  })

  it("keeps the current-version loading and error paragraphs in the DOM", async () => {
    let release: ((value: string | null) => void) | undefined
    const pending = new Promise<string | null>((resolve) => {
      release = resolve
    })
    const user = userEvent.setup()
    renderEditor({
      api: endpoints({
        saveVersion: vi.fn(async () => ({ ok: false as const, reason: "conflict" as const, conflict: conflict() })),
      }),
      read: vi.fn((contentID: string) =>
        contentID === CURRENT_CONTENT ? pending : Promise.resolve(HEAD_SOURCE),
      ),
    })
    await waitFor(() => expect(screen.getByTestId("document-editor-source")).toHaveValue(HEAD_SOURCE))
    await type("my draft")
    await user.click(screen.getByTestId("document-save"))
    const card = await screen.findByTestId("document-conflict")
    expect(within(card).getByRole("status")).toHaveTextContent(/Loading/i)
    release?.(null)
    expect(await within(card).findByTestId("document-conflict-current-error")).toBeInTheDocument()
    expect(seen.length).toBeGreaterThan(0)
    for (const entry of seen) {
      expect(entry).toEqual({
        island: "openchat-document-conflict-copy",
        props: { titleText: TITLE_EN, bodyText: BODY_EN, seat: 62 },
      })
    }
  })
})
