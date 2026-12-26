import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  MODELS_SETTINGS_HEADER_COPY_MAX_SEAT,
  MODELS_SETTINGS_HEADER_COPY_MIN_SEAT,
  ModelsSettings,
  modelsSettingsHeaderCopySeat,
} from "../src/settings/ModelsSettings"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"
import { CATALOGUE, MODELS } from "./model-fixtures"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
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
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    // Deduplicate per island: the host now mounts two Rune surfaces whose
    // props update independently through apply_props.
    const last = harness.seen.filter((seen) => seen.island === island).at(-1)
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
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

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  hostDefaultModel: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))

const EN = {
  heading: "Models",
  description:
    "Models reported by the host. Provider credentials are configured on the host and never shown here.",
  seat: 134,
}
const DE = {
  heading: "Modelle",
  description:
    "Vom Host gemeldete Modelle. Provider-Zugangsdaten werden auf dem Host konfiguriert und hier nie angezeigt.",
  seat: 154,
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderSection(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          {withSwitch ? <LocaleSwitch /> : null}
          <MemoryRouter initialEntries={["/settings/models"]}>
            <CompletionProvider catalogue={CATALOGUE}>
              <ModelsSettings />
            </CompletionProvider>
          </MemoryRouter>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-models-settings-header-copy")
}

function copyOverlay() {
  const heading = screen.getByRole("heading", { name: EN.heading, level: 2 })
  return heading.parentElement!.querySelector('[aria-hidden="true"]')!
}

function copySurface() {
  return document.querySelector('[data-rune-island="openchat-models-settings-header-copy"]')
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  mocks.models.mockReset()
  mocks.hostDefaultModel.mockReset()
  mocks.models.mockResolvedValue(MODELS)
  mocks.hostDefaultModel.mockResolvedValue({ model: MODELS[0] })
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("models settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 14 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(6)
    expect([...EN.description].length).toBe(98)
    expect([...DE.heading].length).toBe(7)
    expect([...DE.description].length).toBe(106)
    expect(modelsSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(modelsSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(MODELS_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(modelsSettingsHeaderCopySeat("x", "y")).toBe(54)
    expect(modelsSettingsHeaderCopySeat("", "")).toBe(54)
    expect(modelsSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(234)
    expect(modelsSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(modelsSettingsHeaderCopySeat("x".repeat(14 * 7), "y")).toBe(234)
    expect(modelsSettingsHeaderCopySeat("x".repeat(14 * 8), "y")).toBeNull()
    expect(MODELS_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the host frame, live region, rows and host default", async () => {
    const user = userEvent.setup()
    renderSection("en")

    const frame = screen.getByTestId("settings-models")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    // Only the h2 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--models-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--models-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--models-settings-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-models-settings-header-copy"]'))
      .toHaveClass("h-[var(--models-settings-header-copy-seat)]", "w-full")

    const status = screen.getByTestId("models-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(screen.getAllByRole("status")).toHaveLength(2)
    const rows = await screen.findAllByTestId("model-row")
    expect(rows).toHaveLength(3)
    const hostDefault = screen.getByTestId("host-default")
    expect(within(hostDefault).getByRole("heading", { level: 3 })).toBeVisible()
    expect(screen.getByTestId("host-default-model")).toHaveTextContent("GPT X")
    const browserDefaultHint = screen.getByText(/This choice applies only in this browser/)
    const hostEl = [status, ...rows, hostDefault, browserDefaultHint]
    for (const element of hostEl) {
      expect(copyBox.contains(element)).toBe(false)
      expect(overlay!.contains(element)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-models-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    // Programmatic focus target and the browser-default button stay host-owned.
    heading.focus()
    expect(heading).toHaveFocus()
    await user.click(
      screen.getByRole("button", {
        name: /Use as default for new chats on this browser: OpenAI GPT X \(gpt-x\)/,
      }),
    )
    expect(await screen.findByTestId("models-status")).toHaveTextContent(
      "GPT X is now the default for new chats on this browser.",
    )
    expect(copySurface()).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 154 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(copySurface()).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--models-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-models-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the failed-load alert and retry focus flow outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.models
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
    renderSection("en")
    const alert = await screen.findByText("The models could not be loaded.")
    expect(alert).toHaveAttribute("role", "alert")
    let overlay = copyOverlay()
    expect(overlay.contains(alert)).toBe(false)
    expect(overlay.contains(screen.getByTestId("models-retry"))).toBe(false)

    // Retry parks on the status region and settles back to Retry on failure.
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.getByTestId("models-retry")).toHaveFocus())
    overlay = copyOverlay()
    expect(overlay.contains(screen.getByTestId("models-retry"))).toBe(false)
    await user.click(screen.getByTestId("models-retry"))
    expect(await screen.findAllByTestId("model-row")).toHaveLength(3)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-models-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps the clear-default flow and credential-shaped data outside the island", async () => {
    const user = userEvent.setup()
    mocks.models.mockResolvedValueOnce([
      ...MODELS,
      {
        id: "tiny/key", name: "Keyed", providerID: "tiny", providerName: "Tiny Models",
        variants: [], contextLimit: 0,
        capabilities: { tools: false, reasoning: false, image: false },
        status: "active", apiKey: "sk-do-not-render",
      },
    ])
    renderSection("en")
    await screen.findAllByTestId("model-row")
    expect(document.body.textContent).not.toContain("sk-do-not-render")
    const set = screen.getByRole("button", {
      name: /Use as default for new chats on this browser: OpenAI GPT X \(gpt-x\)/,
    })
    await user.click(set)
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ model: "gpt-x" })
    await waitFor(() => expect(screen.getByTestId("models-status")).toHaveFocus())
    await user.click(screen.getByRole("button", {
      name: /Use the host default instead: OpenAI GPT X \(gpt-x\)/,
    }))
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ model: null })
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "settings.modelsDescription": oversized } })
    try {
      expect(modelsSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderSection("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findAllByTestId("model-row")).toHaveLength(3)
      expect(copySurface()).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.modelsDescription": EN.description } })
    }
  })
})
