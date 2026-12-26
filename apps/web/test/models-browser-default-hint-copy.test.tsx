import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, type ReactElement } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  MODELS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT,
  MODELS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT,
  ModelsSettings,
  modelsBrowserDefaultHintCopySeat,
} from "../src/settings/ModelsSettings"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"
import { CATALOGUE, MODELS } from "./model-fixtures"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
  throwOnSet: false,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) {
      harness.nextInstance[island] = (harness.nextInstance[island] ?? 0) + 1
      instance.current = harness.nextInstance[island]
    }
    const entry = { instance: instance.current, island, props }
    const previous = harness.seen.find(
      (seen) => seen.instance === instance.current && seen.island === island,
    )
    if (!previous || JSON.stringify(previous.props) !== JSON.stringify(props)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

vi.mock("../src/chat/completion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/completion")>()
  return {
    ...actual,
    useCompletionOrNull: () => {
      const value = actual.useCompletionOrNull()
      if (!value || !harness.throwOnSet) return value
      return {
        ...value,
        setModel: () => {
          throw new Error("storage unavailable")
        },
      }
    },
  }
})

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  hostDefaultModel: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))

const EN_HINT = "This choice applies only in this browser; the host default below is unchanged."
const DE_HINT = "Diese Auswahl gilt nur in diesem Browser; der Host-Standard unten bleibt unverändert."
const ISLAND = "openchat-models-browser-default-hint-copy"
const W13_ISLAND = "openchat-models-settings-header-copy"
const W14_ISLAND = "openchat-models-host-default-copy"

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>de</button>
}

function tree(locale: "en" | "de" = "en", withSwitch = false): ReactElement {
  return (
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          {withSwitch ? <LocaleSwitch /> : null}
          <MemoryRouter initialEntries={["/settings/models"]}>
            <CompletionProvider catalogue={CATALOGUE}><ModelsSettings /></CompletionProvider>
          </MemoryRouter>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>
  )
}

const renderModels = (locale: "en" | "de" = "en", withSwitch = false) => render(tree(locale, withSwitch))
const hintEntries = () => harness.seen.filter((entry) => entry.island === ISLAND)
const hintSurface = () => document.querySelector(`[data-rune-island="${ISLAND}"]`)
const hintSeatBox = (text = EN_HINT) => {
  const hint = screen.getByText(text, { selector: "p" })
  return { hint, wrapper: hint.parentElement as HTMLElement }
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = {}
  harness.throwOnSet = false
  for (const fn of Object.values(mocks)) fn.mockReset()
  mocks.models.mockResolvedValue(MODELS)
  mocks.hostDefaultModel.mockResolvedValue({ model: MODELS[0] })
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("models browser default hint copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*lines over 22 conservative code-point columns.
    expect([...EN_HINT].length).toBe(78)
    expect([...DE_HINT].length).toBe(85)
    expect(modelsBrowserDefaultHintCopySeat(EN_HINT)).toBe(68)
    expect(modelsBrowserDefaultHintCopySeat(DE_HINT)).toBe(68)
    expect(MODELS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT).toBe(17)
    expect(MODELS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT).toBe(160)
    expect(modelsBrowserDefaultHintCopySeat("x")).toBe(17)
    expect(modelsBrowserDefaultHintCopySeat("")).toBe(17)
    expect(modelsBrowserDefaultHintCopySeat("x".repeat(22 * 9))).toBe(153)
    expect(modelsBrowserDefaultHintCopySeat("x".repeat(22 * 10))).toBeNull()
    expect(modelsBrowserDefaultHintCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the single hint paragraph", async () => {
    renderModels("en")
    expect(await screen.findAllByTestId("model-row")).toHaveLength(3)

    const frame = screen.getByTestId("settings-models")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const { hint, wrapper } = hintSeatBox()
    expect(hint).toHaveClass("text-xs", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(frame)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--models-browser-default-hint-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--models-browser-default-hint-copy-seat")).toBe("68px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--models-browser-default-hint-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--models-browser-default-hint-copy-seat)]", "w-full")

    // The 24 pt gaps on both sides keep every neighbour outside the overlay.
    const header = within(frame).getByRole("heading", { name: "Models", level: 2 })
    const status = screen.getByTestId("models-status")
    const hostDefault = screen.getByTestId("host-default")
    for (const hostEl of [
      header,
      status,
      hostDefault,
      ...screen.getAllByTestId("model-row"),
      ...screen.getAllByTestId("model-set-default"),
    ]) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(hintEntries()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("passes German props with the exact 68 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderModels("en", true)
    await screen.findAllByTestId("model-row")
    expect(hintEntries().at(-1)?.props).toEqual({ hintText: EN_HINT, seat: 68 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_HINT)).toHaveClass("text-xs", "text-muted", "break-words")
    expect(screen.getByText(DE_HINT).parentElement!.style
      .getPropertyValue("--models-browser-default-hint-copy-seat")).toBe("68px")
    expect(hintSurface()).toHaveAttribute("data-rune-instance", "1")
    expect(hintEntries().at(-1)).toEqual({
      instance: 1,
      island: ISLAND,
      props: { hintText: DE_HINT, seat: 68 },
    })
    expect(Object.keys(hintEntries().at(-1)!.props)).toEqual(["hintText", "seat"])
  })

  it("keeps set/clear focus lifecycle and W13/W14 islands outside the overlay", async () => {
    const user = userEvent.setup()
    renderModels("en")
    await screen.findAllByTestId("model-row")
    await user.click(screen.getByRole("button", {
      name: /Use as default for new chats on this browser: OpenAI GPT X \(gpt-x\)/,
    }))
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ model: "gpt-x" })
    const { wrapper } = hintSeatBox()
    const clear = screen.getByTestId("model-clear-default")
    expect(clear).toHaveAttribute("aria-label", "Use the host default instead: OpenAI GPT X (gpt-x)")
    expect(wrapper.contains(clear)).toBe(false)
    expect(wrapper.querySelector('[aria-hidden="true"]')!.contains(clear)).toBe(false)
    await waitFor(() => expect(screen.getByTestId("models-status")).toHaveFocus())
    expect(screen.getByTestId("models-status")).toHaveTextContent(
      "GPT X is now the default for new chats on this browser.",
    )

    await user.click(clear)
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ model: null })
    await waitFor(() => expect(screen.getByTestId("models-status")).toHaveFocus())
    expect(screen.getByTestId("models-status")).toHaveTextContent(
      "New chats on this browser use the host default again.",
    )
    expect(hintEntries()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
    const w13 = document.querySelector(`[data-rune-island="${W13_ISLAND}"]`)
    const w14 = document.querySelector(`[data-rune-island="${W14_ISLAND}"]`)
    expect(w13).not.toBeNull()
    expect(w14).not.toBeNull()
    expect(harness.seen.filter((entry) => entry.island === W13_ISLAND)).toHaveLength(1)
  })

  it("restores focus to the clear button when clearing fails without remounting the island", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(
      COMPLETION_STORAGE_KEY,
      JSON.stringify({ model: "gpt-x", variant: null, agent: null }),
    )
    harness.throwOnSet = true
    renderModels("en")
    await screen.findAllByTestId("model-row")
    const clear = screen.getByRole("button", {
      name: /Use the host default instead: OpenAI GPT X \(gpt-x\)/,
    })
    await user.click(clear)
    await waitFor(() => expect(clear).toHaveFocus())
    expect(hintEntries()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("keeps the loading and empty branches outside the overlay and never mounts there", async () => {
    let resolveModels!: (value: typeof MODELS) => void
    mocks.models.mockReturnValueOnce(new Promise((resolve) => { resolveModels = resolve }))
    renderModels("en")
    expect(screen.queryByTestId(ISLAND)).toBeNull()
    expect(hintEntries()).toEqual([])

    resolveModels([])
    expect(await screen.findByText("No models are reported by the host. Configure a model on the host."))
      .toBeVisible()
    expect(hintEntries()).toEqual([])
    expect(screen.queryByTestId(ISLAND)).toBeNull()
  })

  it("keeps the retry alert and focus host-owned without mounting the hint until recovery", async () => {
    mocks.models
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
    renderModels("en")

    const alert = await screen.findByText("The models could not be loaded.")
    expect(alert).toHaveAttribute("role", "alert")
    const retry = screen.getByTestId("models-retry")
    const header = screen.getByRole("heading", { name: "Models", level: 2 })
    header.focus()
    expect(header).toHaveFocus()
    await userEvent.setup().click(retry)
    await waitFor(() => expect(screen.getByTestId("models-retry")).toHaveFocus())
    expect(hintEntries()).toEqual([])
    expect(screen.queryByTestId(ISLAND)).toBeNull()

    mocks.models.mockResolvedValueOnce(MODELS)
    await userEvent.setup().click(screen.getByTestId("models-retry"))
    expect(await screen.findAllByTestId("model-row")).toHaveLength(3)
    expect(hintEntries()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("omits the island above the cap and keeps the visible break-words DOM hint", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(22 * 10)
    i18n.load({ en: { "settings.modelsBrowserDefaultHint": oversized } })
    try {
      expect(modelsBrowserDefaultHintCopySeat(oversized)).toBeNull()
      renderModels("en")
      await screen.findAllByTestId("model-row")
      expect(screen.getByText(oversized)).toHaveClass("text-xs", "text-muted", "break-words")
      const wrapper = screen.getByText(oversized).parentElement as HTMLElement
      expect(wrapper).not.toHaveClass("relative", "min-h-[var(--models-browser-default-hint-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--models-browser-default-hint-copy-seat")).toBe("0px")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(hintSurface()).toBeNull()
      expect(hintEntries()).toEqual([])
      // W13 and W14 stay mounted.
      expect(document.querySelector(`[data-rune-island="${W13_ISLAND}"]`)).not.toBeNull()
      expect(document.querySelector(`[data-rune-island="${W14_ISLAND}"]`)).not.toBeNull()
    } finally {
      i18n.load({ en: { "settings.modelsBrowserDefaultHint": EN_HINT } })
    }
  })
})
