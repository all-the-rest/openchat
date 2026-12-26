import type { Companion } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionOnboarding, companionOnboardingCopySeat } from "../src/companion/CompanionOnboarding"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

const harness = vi.hoisted(() => ({
  create: vi.fn(),
  listPets: vi.fn(),
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

vi.mock("../src/companion/useCompanions", () => ({
  useCompanions: () => ({ create: harness.create }),
}))

vi.mock("../src/api/pets", () => ({
  petsApi: { listPets: harness.listPets, petSheetUrl: harness.petSheetUrl },
}))

// jsdom has no wasm: record the island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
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
    const last = harness.seen[harness.seen.length - 1]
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

const EN = {
  intro: {
    heading: "An always-on helper",
    body: "Your Companion keeps one conversation across visits and works between chats. Nothing is sent until you write to it.",
    seat: 164,
  },
  apps: {
    heading: "Connect apps (optional)",
    body: "Apps and MCP servers extend what your Companion can do. You can connect them any time on the Apps page.",
    seat: 144,
  },
  finish: {
    heading: "Ready to chat",
    body: "Your Companion starts with one long-lived conversation. You can change its pet later from the profile.",
    named: (name: string) => `Your Companion will be called ${name}.`,
    seat: 172,
  },
}

const DE = {
  intro: {
    heading: "Ein immer aktiver Helfer",
    body: "Dein Begleiter führt ein Gespräch über Besuche hinweg und arbeitet zwischen Chats. Es wird nichts gesendet, bis du ihm schreibst.",
    seat: 164,
  },
  apps: {
    heading: "Apps verbinden (optional)",
    body: "Apps und MCP-Server erweitern, was dein Begleiter kann. Du kannst sie jederzeit auf der Apps-Seite verbinden.",
    seat: 144,
  },
  finish: {
    heading: "Bereit zum Chatten",
    body: "Dein Begleiter startet mit einem langlebigen Gespräch. Du kannst sein Haustier später im Profil ändern.",
    named: (name: string) => `Dein Begleiter heißt ${name}.`,
    seat: 172,
  },
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderOnboarding(appsAvailable = false, onClose = vi.fn(), withSwitch = false) {
  render(
    <I18nProvider initialLocale="en">
      <MotionProvider>
        <MemoryRouter initialEntries={["/"]}>
          {withSwitch ? <LocaleSwitch /> : null}
          <CompanionOnboarding appsAvailable={appsAvailable} onClose={onClose} />
          <Routes>
            <Route path="/agent/:companionId" element={<p data-testid="agent-route">agent</p>} />
            <Route path="/apps" element={<p data-testid="apps-route">apps</p>} />
          </Routes>
        </MemoryRouter>
      </MotionProvider>
    </I18nProvider>,
  )
  return onClose
}

function companion(id: string, name: string): Companion {
  return {
    id,
    agentID: "general",
    sessionID: `ses_${id}`,
    displayName: name,
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
  }
}

beforeEach(() => {
  harness.create.mockReset()
  harness.listPets.mockReset().mockResolvedValue([])
  harness.seen.length = 0
  harness.nextInstance = 0
})

describe("companion onboarding copy island (#165, #261)", () => {
  it("computes exact host seats for en/de steps, the floor and the cap", () => {
    // 20 pt per text-sm line: 18 heading / 22 body / 20 summary columns,
    // mt-1 (4), mt-2 (8), in the 246 pt narrowest copy column.
    expect(companionOnboardingCopySeat(EN.intro.heading, EN.intro.body, null)).toBe(164)
    expect(companionOnboardingCopySeat(DE.intro.heading, DE.intro.body, null)).toBe(164)
    expect(companionOnboardingCopySeat(EN.apps.heading, EN.apps.body, null)).toBe(144)
    expect(companionOnboardingCopySeat(DE.apps.heading, DE.apps.body, null)).toBe(144)
    expect(companionOnboardingCopySeat(EN.finish.heading, EN.finish.body, EN.finish.named("Companion"))).toBe(172)
    expect(companionOnboardingCopySeat(DE.finish.heading, DE.finish.body, DE.finish.named("Begleiter"))).toBe(172)
    // One heading line + mt-1 + one body line; finish adds mt-2 + one summary line.
    expect(companionOnboardingCopySeat("x", "x", null)).toBe(44)
    expect(companionOnboardingCopySeat("x", "x", "x")).toBe(72)
    // The 80-code-point name cap stays inside the 320 pt canvas.
    const longName = "X".repeat(80)
    expect(companionOnboardingCopySeat(EN.finish.heading, EN.finish.body, EN.finish.named(longName))).toBe(252)
    expect(companionOnboardingCopySeat(DE.finish.heading, DE.finish.body, DE.finish.named(longName))).toBe(252)
    // Above the cap: no island, visible DOM copy.
    expect(companionOnboardingCopySeat("x", "x".repeat(22 * 15), null)).toBeNull()
    expect(companionOnboardingCopySeat("x", "x".repeat(22 * 12), "x".repeat(20 * 3))).toBeNull()
    expect(companionOnboardingCopySeat("x".repeat(400), "x", null)).toBeNull()
  })

  it("updates props on the SAME mounted island across intro, apps and finish", async () => {
    const user = userEvent.setup()
    harness.create.mockResolvedValue(companion("c1", "Companion"))
    renderOnboarding(true)

    const introSurface = screen.getByTestId("rune-surface")
    expect(introSurface).toHaveAttribute("data-rune-island", "openchat-companion-onboarding-copy")
    expect(introSurface).toHaveAttribute("data-rune-instance", "1")
    expect(introSurface).toHaveClass("h-full", "w-full")
    expect(harness.seen).toEqual([{
      instance: 1,
      island: "openchat-companion-onboarding-copy",
      props: { headingText: EN.intro.heading, bodyText: EN.intro.body, summaryText: null, seat: 164 },
    }])
    expect(screen.getByTestId("companion-onboarding-intro")).toBeVisible()
    expect((screen.getByRole("heading", { name: EN.intro.heading, level: 3 }).parentElement as HTMLElement)
      .style.height).toBe("164px")

    // The name step has no island at all; label, input and sprite stay DOM.
    await user.click(screen.getByTestId("companion-onboarding-next"))
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(screen.getByTestId("companion-onboarding-name")).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-name-input")).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-name")
      .querySelector('[aria-hidden="true"][style*="--pet-size: 40px"]')).not.toBeNull()

    await user.type(screen.getByTestId("companion-onboarding-name-input"), "Mia")
    await user.click(screen.getByTestId("companion-onboarding-next"))
    const appsSurface = screen.getByTestId("rune-surface")
    expect(appsSurface).toHaveAttribute("data-rune-instance", "2")
    expect(screen.getByTestId("companion-onboarding-apps")).toBeVisible()
    expect((screen.getByRole("heading", { name: EN.apps.heading, level: 3 }).parentElement as HTMLElement)
      .style.height).toBe("144px")

    await user.click(screen.getByTestId("companion-onboarding-next"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "2")
    expect(screen.getByTestId("companion-onboarding-finish")).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-summary"))
      .toHaveTextContent(EN.finish.named("Mia"))

    expect(harness.seen).toEqual([
      { instance: 1, island: "openchat-companion-onboarding-copy", props: {
        headingText: EN.intro.heading, bodyText: EN.intro.body, summaryText: null, seat: 164,
      } },
      { instance: 2, island: "openchat-companion-onboarding-copy", props: {
        headingText: EN.apps.heading, bodyText: EN.apps.body, summaryText: null, seat: 144,
      } },
      { instance: 2, island: "openchat-companion-onboarding-copy", props: {
        headingText: EN.finish.heading, bodyText: EN.finish.body,
        summaryText: EN.finish.named("Mia"), seat: 172,
      } },
    ])
    await user.click(screen.getByTestId("companion-onboarding-create"))
    await waitFor(() => expect(harness.create).toHaveBeenCalledWith({ displayName: "Mia" }))
    expect(await screen.findByTestId("agent-route")).toBeVisible()
  })

  it("updates intro → finish directly on one mounted surface via apply_props", async () => {
    const user = userEvent.setup()
    harness.create.mockResolvedValue(companion("c2", "Companion"))
    renderOnboarding(false)

    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    await user.click(screen.getByTestId("companion-onboarding-skip-setup"))
    // The name step is skipped entirely, so the same RuneSurface receives new
    // props (seat 172 + host-interpolated summary) without remounting.
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByTestId("companion-onboarding-summary"))
      .toHaveTextContent(EN.finish.named("Companion"))
    expect(harness.seen).toEqual([
      { instance: 1, island: "openchat-companion-onboarding-copy", props: {
        headingText: EN.intro.heading, bodyText: EN.intro.body, summaryText: null, seat: 164,
      } },
      { instance: 1, island: "openchat-companion-onboarding-copy", props: {
        headingText: EN.finish.heading, bodyText: EN.finish.body,
        summaryText: EN.finish.named("Companion"), seat: 172,
      } },
    ])
  })

  it("covers only the active copy block, never the dialog shell, link, error or actions", async () => {
    const user = userEvent.setup()
    harness.create.mockRejectedValue(new Error("offline"))
    renderOnboarding(true)

    const dialog = screen.getByTestId("companion-onboarding")
    expect(dialog).toHaveAttribute("role", "dialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy()
    const intro = screen.getByTestId("companion-onboarding-intro")
    const copyBox = screen.getByRole("heading", { name: EN.intro.heading, level: 3 }).parentElement!
    const overlay = intro.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(overlay?.querySelector('[data-rune-island="openchat-companion-onboarding-copy"]'))
      .toBeInTheDocument()
    for (const hostEl of [
      dialog.querySelector("h2")!,
      screen.getByTestId("companion-onboarding-step"),
      screen.getByTestId("companion-onboarding-close"),
      screen.getByTestId("companion-onboarding-skip-setup"),
      screen.getByTestId("companion-onboarding-next"),
    ]) {
      expect(copyBox.contains(hostEl)).toBe(false)
    }
    expect(copyBox.tagName).toBe("DIV")

    await user.click(screen.getByTestId("companion-onboarding-next"))
    await user.click(screen.getByTestId("companion-onboarding-next"))
    const appsCopyBox = screen.getByRole("heading", { name: EN.apps.heading, level: 3 }).parentElement!
    const link = screen.getByTestId("companion-onboarding-apps-link")
    expect(appsCopyBox.contains(link)).toBe(false)
    expect(link).toHaveAttribute("href", "/apps")

    await user.click(screen.getByTestId("companion-onboarding-next"))
    await user.click(screen.getByTestId("companion-onboarding-create"))
    const error = await screen.findByTestId("companion-onboarding-error")
    const finishCopyBox = screen.getByRole("heading", { name: EN.finish.heading, level: 3 }).parentElement!
    expect(error).toHaveAttribute("role", "alert")
    expect(finishCopyBox.contains(error)).toBe(false)
    expect(finishCopyBox.contains(screen.getByTestId("companion-onboarding-create"))).toBe(false)
    expect(finishCopyBox.contains(screen.getByTestId("companion-onboarding-summary"))).toBe(true)
    expect(harness.seen.every((entry) => entry.island === "openchat-companion-onboarding-copy")).toBe(true)
  })

  it("updates localized props on the same island name when the locale changes", async () => {
    const user = userEvent.setup()
    renderOnboarding(true, vi.fn(), true)

    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-companion-onboarding-copy",
      props: { headingText: EN.intro.heading, bodyText: EN.intro.body, summaryText: null, seat: 164 },
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-island", "openchat-companion-onboarding-copy")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.intro.heading, level: 3 })).toBeVisible()
    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-companion-onboarding-copy",
      props: { headingText: DE.intro.heading, bodyText: DE.intro.body, summaryText: null, seat: 164 },
    })
    await user.click(screen.getByTestId("companion-onboarding-next"))
    // The name step has no island; the apps/finish copy steps share one mount.
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    await user.click(screen.getByTestId("companion-onboarding-next"))
    const appsInstance = screen.getByTestId("rune-surface").getAttribute("data-rune-instance")
    expect(appsInstance).toBe("2")
    await user.click(screen.getByTestId("companion-onboarding-next"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", appsInstance!)
    expect(harness.seen.at(-1)).toEqual({
      instance: 2,
      island: "openchat-companion-onboarding-copy",
      props: {
        headingText: DE.finish.heading,
        bodyText: DE.finish.body,
        summaryText: DE.finish.named("Begleiter"),
        seat: 172,
      },
    })
    expect(harness.seen.every((entry) => entry.island === "openchat-companion-onboarding-copy"))
      .toBe(true)
  })

  it("keeps DOM copy visible and omits the island when the conservative seat exceeds the cap", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(22 * 15)
    i18n.load({ en: { "companion.onboarding.intro.body": oversized } })
    try {
      expect(companionOnboardingCopySeat(EN.intro.heading, oversized, null)).toBeNull()
      renderOnboarding()
      expect(screen.getByRole("heading", { name: EN.intro.heading, level: 3 })).toBeVisible()
      expect(screen.getByText(oversized)).toBeVisible()
      expect(screen.getByTestId("companion-onboarding-intro")).toBeVisible()
      expect(screen.getByTestId("companion-onboarding-next")).toBeVisible()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(harness.seen).toEqual([])
    } finally {
      i18n.load({ en: { "companion.onboarding.intro.body": EN.intro.body } })
    }
  })

  it("keeps Escape and the Tab cycle host-owned", async () => {
    const user = userEvent.setup()
    const onClose = renderOnboarding(true)
    const close = screen.getByTestId("companion-onboarding-close")
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByTestId("companion-onboarding-next")).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(harness.create).not.toHaveBeenCalled()
  })
})
