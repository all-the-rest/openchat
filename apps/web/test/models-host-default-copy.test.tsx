import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, type ReactElement } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { MODELS_HOST_DEFAULT_COPY_MAX_SEAT, MODELS_HOST_DEFAULT_COPY_MIN_SEAT, ModelsSettings, modelsHostDefaultCopySeat } from "../src/settings/ModelsSettings"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"
import { CATALOGUE, MODELS } from "./model-fixtures"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
  overrideActive: false,
  overrideHostDefault: null as unknown,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string; props: Record<string, unknown>; className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen.filter((seen) => seen.island === island).at(-1)
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
    return <div data-testid="rune-surface" data-rune-island={island} data-rune-status="ready" data-rune-instance={instance.current} className={className} />
  },
}))

// Wraps the real hook so a dynamic test can drive hostDefault transitions
// (loading -> label -> error -> long label) on one mounted RuneSurface.
vi.mock("../src/settings/useModelsSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/settings/useModelsSettings")>()
  return {
    ...actual,
    useModelsSettings: () => {
      const state = actual.useModelsSettings()
      return harness.overrideActive
        ? { ...state, hostDefault: harness.overrideHostDefault }
        : state
    },
  }
})

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  hostDefaultModel: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))

const EN = {
  heading: "Host default model", unset: "Not set", loading: "Loading…",
  unavailable: "The host default could not be read.",
  hint: "OpenCode chooses this on the host. Change it in the OpenCode configuration; OpenChat only reads it.",
  seat: 157, errorSeat: 197,
}
const DE = {
  heading: "Standardmodell des Hosts", unset: "Nicht gesetzt", loading: "Wird geladen…",
  unavailable: "Das Standardmodell des Hosts konnte nicht gelesen werden.",
  hint: "OpenCode legt das auf dem Host fest. Ändere es in der OpenCode-Konfiguration; OpenChat liest es nur.",
  seat: 157, errorSeat: 217,
}
const HEADER_EN = {
  heading: "Models", seat: 134,
  description: "Models reported by the host. Provider credentials are configured on the host and never shown here.",
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>de</button>
}

function tree(locale: "en" | "de" = "en", withSwitch = false): ReactElement {
  return (
    <ThemeProvider initialTheme="dark"><MotionProvider><I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter initialEntries={["/settings/models"]}>
        <CompletionProvider catalogue={CATALOGUE}><ModelsSettings /></CompletionProvider>
      </MemoryRouter>
    </I18nProvider></MotionProvider></ThemeProvider>
  )
}

const renderSection = (locale: "en" | "de" = "en", withSwitch = false) => render(tree(locale, withSwitch))
const copyIsland = () => harness.seen.filter((entry) => entry.island === "openchat-models-host-default-copy")
const headerIsland = () => harness.seen.filter((entry) => entry.island === "openchat-models-settings-header-copy")
const hostDefaultSurface = () => document.querySelector('[data-rune-island="openchat-models-host-default-copy"]')
const hostDefaultOverlay = () => screen.getByTestId("host-default").querySelector('[aria-hidden="true"]')

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  harness.overrideActive = false
  harness.overrideHostDefault = null
  mocks.models.mockReset()
  mocks.hostDefaultModel.mockReset()
  mocks.models.mockResolvedValue(MODELS)
  mocks.hostDefaultModel.mockResolvedValue({ model: MODELS[0] })
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("models host default copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 8 + 20*m + 4 + 17*t at 16 heading/model and 22 hint columns.
    expect([...EN.heading].length).toBe(18)
    expect([...EN.unset].length).toBe(7)
    expect([...EN.loading].length).toBe(8)
    expect([...EN.unavailable].length).toBe(35)
    expect([...EN.hint].length).toBe(99)
    expect([...DE.heading].length).toBe(24)
    expect([...DE.unset].length).toBe(13)
    expect([...DE.loading].length).toBe(13)
    expect([...DE.unavailable].length).toBe(57)
    expect([...DE.hint].length).toBe(100)

    expect(modelsHostDefaultCopySeat(EN.heading, EN.unset, EN.hint)).toBe(EN.seat)
    expect(modelsHostDefaultCopySeat(EN.heading, EN.loading, EN.hint)).toBe(EN.seat)
    expect(modelsHostDefaultCopySeat(EN.heading, EN.unavailable, EN.hint)).toBe(EN.errorSeat)
    expect(modelsHostDefaultCopySeat(DE.heading, DE.unset, DE.hint)).toBe(DE.seat)
    expect(modelsHostDefaultCopySeat(DE.heading, DE.loading, DE.hint)).toBe(DE.seat)
    expect(modelsHostDefaultCopySeat(DE.heading, DE.unavailable, DE.hint)).toBe(DE.errorSeat)

    // Formula minimum = 20 + 8 + 20 + 4 + 17 = 69 pt, equal to the floor.
    expect(MODELS_HOST_DEFAULT_COPY_MIN_SEAT).toBe(69)
    expect(modelsHostDefaultCopySeat("x", "y", "z")).toBe(69)
    expect(modelsHostDefaultCopySeat("", "", "")).toBe(69)
    // With 2 heading / 5 hint lines, 5 model lines = 237 pt mounts;
    // 6 model lines = 257 pt drops the mount.
    expect(modelsHostDefaultCopySeat(EN.heading, "x".repeat(16 * 5), EN.hint)).toBe(237)
    expect(modelsHostDefaultCopySeat(EN.heading, "x".repeat(16 * 6), EN.hint)).toBeNull()
    expect(modelsHostDefaultCopySeat("x", "y", "x".repeat(22 * 11))).toBe(239)
    expect(modelsHostDefaultCopySeat("x", "y", "x".repeat(22 * 12))).toBeNull()
    expect(modelsHostDefaultCopySeat("x".repeat(16 * 9), "y", "z")).toBe(229)
    expect(modelsHostDefaultCopySeat("x".repeat(16 * 10), "y", "z")).toBeNull()
    expect(MODELS_HOST_DEFAULT_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the section testids, W13 header island and model rows outside the overlay", async () => {
    mocks.hostDefaultModel.mockResolvedValue({ model: null })
    renderSection("en")
    await screen.findByText(EN.unset)

    const frame = screen.getByTestId("settings-models")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const header = within(frame).getByRole("heading", { name: HEADER_EN.heading, level: 2 })
    expect(header).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(header).toHaveAttribute("tabindex", "-1")

    const section = screen.getByTestId("host-default")
    expect(section).toHaveAttribute("aria-label", EN.heading)
    expect(section).toHaveClass("relative", "min-h-[var(--models-host-default-copy-seat)]")
    expect(section.style.getPropertyValue("--models-host-default-copy-seat")).toBe(`${EN.seat}px`)
    expect(within(section).getByRole("heading", { level: 3, name: EN.heading })).toHaveClass(
      "text-sm", "font-semibold", "text-secondary", "break-words",
    )
    expect(screen.getByTestId("host-default-model")).toHaveTextContent(EN.unset)
    expect(screen.getByTestId("host-default-model")).toHaveClass("mt-2", "text-sm", "break-words")
    expect(screen.getByText(EN.hint)).toHaveClass("mt-1", "text-xs", "text-muted", "break-words")

    const overlay = hostDefaultOverlay()
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--models-host-default-copy-seat)]")
    expect(hostDefaultSurface()).toHaveClass("h-[var(--models-host-default-copy-seat)]", "w-full")

    const rows = await screen.findAllByTestId("model-row")
    expect(rows).toHaveLength(3)
    const status = screen.getByTestId("models-status")
    for (const element of [status, header, ...rows]) {
      expect(section.contains(element)).toBe(false)
      expect(overlay!.contains(element)).toBe(false)
    }

    expect(headerIsland()).toEqual([{
      instance: 1,
      island: "openchat-models-settings-header-copy",
      props: {
        headingText: HEADER_EN.heading,
        descriptionText: HEADER_EN.description,
        seat: HEADER_EN.seat,
      },
    }])
    // Loading -> unset resolved through apply_props on the same surface (2).
    expect(copyIsland()).toEqual([
      {
        instance: 2,
        island: "openchat-models-host-default-copy",
        props: { headingText: EN.heading, modelText: EN.loading, hintText: EN.hint, seat: EN.seat },
      },
      {
        instance: 2,
        island: "openchat-models-host-default-copy",
        props: { headingText: EN.heading, modelText: EN.unset, hintText: EN.hint, seat: EN.seat },
      },
    ])
  })

  it("updates modelText and seat via apply_props on ONE mounted surface without remount", async () => {
    let resolveModel!: (value: { model: typeof MODELS[number] | null }) => void
    mocks.hostDefaultModel.mockReturnValueOnce(
      new Promise((resolve) => { resolveModel = resolve }),
    )
    const view = renderSection("en")

    // Initial pending BFF call resolves host-side into the localized loading text.
    expect(screen.getByTestId("host-default-model")).toHaveTextContent(EN.loading)
    expect(hostDefaultSurface()).toHaveAttribute("data-rune-instance", "2")
    expect(copyIsland()).toEqual([{
      instance: 2,
      island: "openchat-models-host-default-copy",
      props: { headingText: EN.heading, modelText: EN.loading, hintText: EN.hint, seat: EN.seat },
    }])

    // Resolving to a displayed host model label updates props on the same surface.
    resolveModel({ model: MODELS[0]! })
    expect(await screen.findByTestId("host-default-model")).toHaveTextContent("GPT X")
    expect(hostDefaultSurface()).toHaveAttribute("data-rune-instance", "2")
    expect(screen.getByTestId("host-default").style
      .getPropertyValue("--models-host-default-copy-seat")).toBe(`${EN.seat}px`)

    // A failed read changes modelText to the longer localized unavailable text
    // and recomputes the seat (157 -> 197) through apply_props, no remount.
    harness.overrideActive = true
    harness.overrideHostDefault = "error"
    view.rerender(tree("en"))
    expect(screen.getByTestId("host-default-model")).toHaveTextContent(EN.unavailable)
    expect(hostDefaultSurface()).toHaveAttribute("data-rune-instance", "2")
    expect(screen.getByTestId("host-default").style
      .getPropertyValue("--models-host-default-copy-seat")).toBe(`${EN.errorSeat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 2,
      island: "openchat-models-host-default-copy",
      props: {
        headingText: EN.heading,
        modelText: EN.unavailable,
        hintText: EN.hint,
        seat: EN.errorSeat,
      },
    })

    // An arbitrarily long display label drops the mount and keeps visible DOM copy.
    const longName = "x".repeat(16 * 9)
    harness.overrideHostDefault = { ...MODELS[0], name: longName }
    view.rerender(tree("en"))
    expect(screen.getByTestId("host-default-model")).toHaveTextContent(longName)
    expect(hostDefaultSurface()).toBeNull()
    expect(hostDefaultOverlay()).toBeNull()
    expect(copyIsland()).toHaveLength(3)
    expect(headerIsland()).toHaveLength(1)
  })

  it("passes German props with the exact 197 pt error seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    mocks.hostDefaultModel.mockRejectedValue(new Error("offline"))
    renderSection("en", true)
    await screen.findByText(EN.unavailable)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading,
      modelText: EN.unavailable,
      hintText: EN.hint,
      seat: EN.errorSeat,
    })
    const instance = hostDefaultSurface()!.getAttribute("data-rune-instance")

    await user.click(screen.getByTestId("switch-locale"))
    expect(hostDefaultSurface()).toHaveAttribute("data-rune-instance", instance!)
    expect(screen.getByTestId("host-default")).toHaveAttribute("aria-label", DE.heading)
    expect(screen.getByTestId("host-default-model")).toHaveTextContent(DE.unavailable)
    expect(screen.getByText(DE.hint)).toBeVisible()
    expect(screen.getByTestId("host-default").style
      .getPropertyValue("--models-host-default-copy-seat")).toBe(`${DE.errorSeat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: Number(instance),
      island: "openchat-models-host-default-copy",
      props: {
        headingText: DE.heading,
        modelText: DE.unavailable,
        hintText: DE.hint,
        seat: DE.errorSeat,
      },
    })
  })

  it("keeps visible break-words DOM copy and omits the island when a long model label exceeds the cap", async () => {
    const longName = "x".repeat(16 * 9)
    mocks.hostDefaultModel.mockResolvedValue({ model: { ...MODELS[0], name: longName } })
    renderSection("en")

    expect(await screen.findByText(longName)).toHaveAttribute("data-testid", "host-default-model")
    expect(modelsHostDefaultCopySeat(EN.heading, longName, EN.hint)).toBeNull()
    const section = screen.getByTestId("host-default")
    expect(section).toHaveAttribute("aria-label", EN.heading)
    expect(section).not.toHaveClass("relative")
    expect(section.style.getPropertyValue("--models-host-default-copy-seat")).toBe("0px")
    expect(hostDefaultOverlay()).toBeNull()
    expect(hostDefaultSurface()).toBeNull()
    // The initial loading seat mounted; the oversized label dropped the mount.
    expect(copyIsland().map((entry) => entry.props.modelText)).toEqual([EN.loading])
    expect(within(section).getByRole("heading", { level: 3, name: EN.heading }))
      .toHaveClass("break-words")
    expect(screen.getByTestId("host-default-model")).toHaveClass("break-words")
    expect(screen.getByText(EN.hint)).toHaveClass("break-words")
    // The W13 header island and host model rows stay mounted.
    expect(headerIsland()).toHaveLength(1)
    expect(await screen.findAllByTestId("model-row")).toHaveLength(3)
  })

  it("keeps focus/keyboard flows, retry alert, clear-default and credential-shaped data outside the island", async () => {
    const user = userEvent.setup()
    mocks.models
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
    renderSection("en")

    const alert = await screen.findByText("The models could not be loaded.")
    expect(alert).toHaveAttribute("role", "alert")
    expect(hostDefaultOverlay()!.contains(alert)).toBe(false)
    expect(hostDefaultOverlay()!.contains(screen.getByTestId("models-retry"))).toBe(false)
    const header = screen.getByRole("heading", { name: HEADER_EN.heading, level: 2 })
    header.focus()
    expect(header).toHaveFocus()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.getByTestId("models-retry")).toHaveFocus())
    expect(hostDefaultOverlay()!.contains(screen.getByTestId("models-retry"))).toBe(false)

    mocks.models.mockResolvedValueOnce([
      ...MODELS,
      {
        id: "tiny/key", name: "Keyed", providerID: "tiny", providerName: "Tiny Models",
        variants: [], contextLimit: 0,
        capabilities: { tools: false, reasoning: false, image: false },
        status: "active", apiKey: "sk-do-not-render",
      },
    ])
    await user.click(screen.getByTestId("models-retry"))
    expect(await screen.findAllByTestId("model-row")).toHaveLength(4)
    expect(document.body.textContent).not.toContain("sk-do-not-render")
    await user.click(screen.getByRole("button", {
      name: /Use as default for new chats on this browser: OpenAI GPT X \(gpt-x\)/,
    }))
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ model: "gpt-x" })
    await waitFor(() => expect(screen.getByTestId("models-status")).toHaveFocus())
    await user.click(screen.getByRole("button", {
      name: /Use the host default instead: OpenAI GPT X \(gpt-x\)/,
    }))
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ model: null })
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading,
      modelText: "GPT X",
      hintText: EN.hint,
      seat: EN.seat,
    })
    expect(document.querySelector('[data-rune-island="openchat-models-host-default-copy"]'))
      .toHaveAttribute("data-rune-instance", "2")
  })
})
