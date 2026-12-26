import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { STT_MODEL_TOTAL_BYTES } from "@openchat/contracts"
import { DictationFeedback, dictationConsentCopySeat } from "../src/dictation/DictationFeedback"
import type { DictationController } from "../src/dictation/dictation-controller"
import { formatBytes } from "../src/dictation/format"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { translate } from "../src/i18n"

// jsdom has no wasm: record the island contract while the React h3/p and the
// whole native dialog keep the accessible copy and interactive controls. Rust
// tests cover the visuals, AA inks and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const oversized = vi.hoisted(() => ({ body: null as string | null }))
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
vi.mock("../src/i18n/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/i18n/provider")>()
  return {
    ...actual,
    useT: () => {
      const t = actual.useT()
      return ((key: Parameters<typeof t>[0], vars?: Parameters<typeof t>[1]) =>
        oversized.body !== null && key === "dictation.download.body"
          ? oversized.body
          : t(key, vars)) as typeof t
    },
  }
})

/** Exact value the host interpolates into `dictation.download.body`. */
const SIZE = formatBytes(STT_MODEL_TOTAL_BYTES)
const EN_TITLE = translate("en", "dictation.download.title")
const EN_BODY = translate("en", "dictation.download.body", { size: SIZE })
const DE_TITLE = translate("de", "dictation.download.title")
const DE_BODY = translate("de", "dictation.download.body", { size: SIZE })

function stub(overrides: Partial<DictationController>): DictationController {
  return {
    enabled: true,
    path: "local",
    localAvailable: true,
    serverAvailable: false,
    consentPending: true,
    progress: null,
    status: "idle",
    elapsedMs: 0,
    level: 0,
    error: null,
    notice: null,
    press: vi.fn(),
    release: vi.fn(),
    toggle: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
    dismiss: vi.fn(),
    chooseLocal: vi.fn(),
    chooseServer: vi.fn(),
    decline: vi.fn(),
    forgetModel: async () => {},
    ...overrides,
  }
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="locale-en" onClick={() => setLocale("en")}>
      en
    </button>
  )
}

function renderFeedback(
  locale: "en" | "de",
  overrides: Partial<DictationController> = {},
) {
  const dictation = stub(overrides)
  const view = render(
    <I18nProvider initialLocale={locale}>
      <DictationFeedback dictation={dictation} />
    </I18nProvider>,
  )
  return { dictation, ...view }
}

beforeEach(() => {
  seen.length = 0
  oversized.body = null
})

describe("dictation consent copy island (#165, #261)", () => {
  it("computes exact host seats from the formatted size, floor and cap", () => {
    // The interpolated `{size}` comes from formatBytes(STT_MODEL_TOTAL_BYTES)
    // on the host; assert the real formatted string before deriving seats.
    expect(SIZE).toBe("129 MB")
    expect([...EN_TITLE].length).toBe(26)
    expect([...EN_BODY].length).toBe(65)
    expect([...DE_TITLE].length).toBe(27)
    expect([...DE_BODY].length).toBe(74)
    // 245 pt narrow modal-box column: 16 title columns (15.3 pt/col), 15 body
    // columns (16.3 pt/col), 28 pt title line, py-4 (32 pt), 26 pt body line.
    expect(Math.ceil([...EN_TITLE].length / 16)).toBe(2)
    expect(Math.ceil([...EN_BODY].length / 15)).toBe(5)
    expect(Math.ceil([...DE_TITLE].length / 16)).toBe(2)
    expect(Math.ceil([...DE_BODY].length / 15)).toBe(5)
    expect(28 * 2 + 32 + 26 * 5).toBe(218)
    expect(dictationConsentCopySeat(EN_TITLE, EN_BODY)).toBe(218)
    expect(dictationConsentCopySeat(DE_TITLE, DE_BODY)).toBe(218)
    // One title line + py-4 + one body line = 86 pt floor.
    expect(dictationConsentCopySeat("x", "x")).toBe(86)
    expect(dictationConsentCopySeat("", "")).toBe(86)
    // Exact cap boundary (one title line + 10 body lines) and the next line.
    expect(dictationConsentCopySeat("x".repeat(16), "x".repeat(15 * 10))).toBe(320)
    expect(dictationConsentCopySeat("x".repeat(16), "x".repeat(15 * 11))).toBeNull()
    expect(dictationConsentCopySeat(EN_TITLE, "x".repeat(15 * 8))).toBe(296)
    expect(dictationConsentCopySeat(EN_TITLE, "x".repeat(15 * 9))).toBeNull()
    expect(dictationConsentCopySeat("x".repeat(400), "x")).toBeNull()
    expect(dictationConsentCopySeat(EN_TITLE, "界".repeat(400))).toBeNull()
    expect(dictationConsentCopySeat(EN_TITLE, "🙂".repeat(400))).toBeNull()
  })

  it("passes strict title/body/seat props while keeping the host dialog and actions", async () => {
    const user = userEvent.setup()
    const { dictation } = renderFeedback("en")

    const dialog = screen.getByTestId("dictation-consent")
    expect(dialog.tagName).toBe("DIALOG")
    expect(dialog).toHaveAttribute("open")
    expect(dialog).toHaveAttribute("aria-label", EN_TITLE)
    expect(dialog).toHaveClass("modal", "modal-open")
    const box = dialog.firstElementChild!
    expect(box).toHaveClass("modal-box")

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 3 })
    expect(heading).toHaveClass("text-lg", "font-bold", "break-words")
    const body = screen.getByText(EN_BODY)
    expect(body.tagName).toBe("P")
    expect(body).toHaveClass("py-4", "break-words")

    // Only h3 + p sit inside the relative seated overlay; modal-action and
    // its buttons stay React/DOM outside it and reachable.
    const copy = heading.parentElement!
    expect(copy).toHaveClass("relative")
    expect((copy as HTMLElement).style.height).toBe("218px")
    expect(copy.contains(body)).toBe(true)
    const surfaceWrap = copy.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-dictation-consent-copy"]'))
      .toHaveClass("h-full", "w-full")

    const download = screen.getByTestId("dictation-consent-download")
    const cancel = screen.getByTestId("dictation-consent-cancel")
    const action = download.parentElement!
    expect(action).toHaveClass("modal-action", "flex-wrap", "justify-end", "gap-2")
    expect(copy.contains(action)).toBe(false)
    expect(copy.contains(download)).toBe(false)
    expect(copy.contains(cancel)).toBe(false)
    expect(screen.queryByTestId("dictation-consent-server")).toBeNull()
    expect(dictation.chooseLocal).not.toHaveBeenCalled()

    await user.click(download)
    expect(dictation.chooseLocal).toHaveBeenCalledTimes(1)
    await user.click(cancel)
    expect(dictation.decline).toHaveBeenCalledTimes(1)

    expect(seen).toEqual([{
      island: "openchat-dictation-consent-copy",
      props: { titleText: EN_TITLE, bodyText: EN_BODY, seat: 218 },
    }])
  })

  it("passes German props with the server choice and keeps feedback outside the overlay", async () => {
    const user = userEvent.setup()
    const dictation = stub({
      serverAvailable: true,
      progress: { loaded: 1024, total: 2048, resumed: true },
      notice: { kind: "time", value: "2:00" },
    })
    render(
      <I18nProvider initialLocale="de">
        <LocaleSwitch />
        <DictationFeedback dictation={dictation} />
      </I18nProvider>,
    )

    expect(screen.getByRole("heading", { name: DE_TITLE, level: 3 })).toBeInTheDocument()
    expect(screen.getByText(DE_BODY)).toBeInTheDocument()
    const copy = screen.getByRole("heading", { name: DE_TITLE, level: 3 }).parentElement!
    expect((copy as HTMLElement).style.height).toBe("218px")
    expect(copy.contains(screen.getByTestId("dictation-progress"))).toBe(false)
    expect(copy.contains(screen.getByTestId("dictation-notice"))).toBe(false)
    expect(copy.contains(screen.getByTestId("dictation-path"))).toBe(false)
    expect(copy.contains(screen.getByTestId("dictation-consent-server"))).toBe(false)

    const server = screen.getByTestId("dictation-consent-server")
    expect(server).toHaveTextContent(translate("de", "dictation.download.server"))
    await user.click(server)
    expect(dictation.chooseServer).toHaveBeenCalledTimes(1)

    expect(seen.find((entry) => entry.island === "openchat-dictation-consent-copy")).toEqual({
      island: "openchat-dictation-consent-copy",
      props: { titleText: DE_TITLE, bodyText: DE_BODY, seat: 218 },
    })

    // A locale switch updates props on the same mounted island.
    await user.click(screen.getByTestId("locale-en"))
    expect(screen.getByRole("heading", { name: EN_TITLE, level: 3 })).toBeInTheDocument()
    expect(seen).toContainEqual({
      island: "openchat-dictation-consent-copy",
      props: { titleText: EN_TITLE, bodyText: EN_BODY, seat: 218 },
    })
  })

  it("keeps oversized copy in visible host DOM without mounting the island", async () => {
    const user = userEvent.setup()
    for (const long of ["A".repeat(400), "界".repeat(400), "🙂".repeat(400)]) {
      oversized.body = long
      expect(dictationConsentCopySeat(DE_TITLE, long)).toBeNull()
      const { dictation, unmount } = renderFeedback("de")
      const dialog = screen.getByTestId("dictation-consent")
      const heading = screen.getByRole("heading", { name: DE_TITLE, level: 3 })
      const body = screen.getByText(long)
      const copy = heading.parentElement!

      expect(body.tagName).toBe("P")
      expect(copy).not.toHaveClass("relative")
      expect((copy as HTMLElement).style.height).toBe("")
      expect(heading).toHaveClass("break-words")
      expect(body).toHaveClass("break-words", "py-4")
      expect(dialog.querySelector('[data-rune-island="openchat-dictation-consent-copy"]'))
        .toBeNull()
      expect(seen).toEqual([])

      await user.click(screen.getByTestId("dictation-consent-download"))
      expect(dictation.chooseLocal).toHaveBeenCalledTimes(1)
      unmount()
      seen.length = 0
    }
    oversized.body = null
  })
})
