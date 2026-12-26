import type { Companion, PetRecord } from "@openchat/contracts"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionEntry, companionEntryOnboardingCardCopySeat } from "../src/companion/CompanionEntry"
import {
  COMPANION_ENTRY_ONBOARDING_CARD_COPY_MAX_SEAT,
  COMPANION_ENTRY_ONBOARDING_CARD_COPY_MIN_SEAT,
} from "../src/companion/CompanionEntry"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

// jsdom has no wasm: record the strict island contract and track mounted
// RuneSurface instances while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks, inner radius and a11y hiding.
const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
  longTitle: null as string | null,
  longBody: null as string | null,
}))

const mocks = vi.hoisted(() => ({
  listCompanions: vi.fn(),
  agents: vi.fn(),
  createCompanion: vi.fn(),
  listPets: vi.fn(),
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
}))

const signals = vi.hoisted(() => ({
  sessions: [] as Array<{ id: string; paused?: boolean }>,
  requests: [] as Array<{ sessionID: string }>,
  approvalsLoaded: true,
  approvalsFailed: false,
}))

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
    if (!harness.seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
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

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

vi.mock("../src/api/pets", () => ({
  petsApi: { listPets: mocks.listPets, petSheetUrl: mocks.petSheetUrl },
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({ sessions: signals.sessions, refresh: vi.fn() }),
}))

vi.mock("../src/approvals/usePendingApprovals", () => ({
  usePendingApprovals: () => ({
    data: signals.approvalsLoaded
      ? { requests: signals.requests, handoffs: [] }
      : null,
    loading: !signals.approvalsLoaded,
    failed: signals.approvalsFailed,
    reload: vi.fn(),
  }),
}))

vi.mock("../src/i18n/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/i18n/provider")>()
  return {
    ...actual,
    useT: () => {
      const t = actual.useT()
      return (key: Parameters<typeof t>[0], vars?: Parameters<typeof t>[1]) => {
        if (key === "companion.onboarding.cardTitle" && harness.longTitle !== null) {
          return harness.longTitle
        }
        if (key === "companion.onboarding.cardBody" && harness.longBody !== null) {
          return harness.longBody
        }
        return t(key, vars)
      }
    },
  }
})

const EN = {
  title: "Meet your Companion",
  body: "An always-on helper with one long-lived conversation. Set it up in a few skippable steps.",
  seat: 144,
}
const DE = {
  title: "Lerne deinen Begleiter kennen",
  body: "Ein immer aktiver Helfer mit einem langlebigen Gespräch. Richte ihn in wenigen überspringbaren Schritten ein.",
  seat: 161,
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

const pet: PetRecord = {
  id: "pet_1",
  name: "Mia",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function LocaleSwitch() {
  const { locale, setLocale } = useI18n()
  return (
    <button
      type="button"
      data-testid="switch-locale"
      onClick={() => setLocale(locale === "de" ? "en" : "de")}
    >
      switch
    </button>
  )
}

function renderEntry(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <I18nProvider initialLocale={locale}>
      <MotionProvider>
        <MemoryRouter initialEntries={["/"]}>
          {withSwitch ? <LocaleSwitch /> : null}
          <CompanionEntry />
          <Routes>
            <Route path="/agent/:companionId" element={<p data-testid="chat-route">companion chat</p>} />
          </Routes>
        </MemoryRouter>
      </MotionProvider>
    </I18nProvider>,
  )
}

function cardIsland() {
  return harness.seen.filter(
    (entry) => entry.island === "openchat-companion-entry-onboarding-card-copy",
  )
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
  harness.longTitle = null
  harness.longBody = null
  mocks.listCompanions.mockReset().mockResolvedValue([])
  mocks.agents.mockReset().mockResolvedValue([{ id: "general", name: "General" }])
  mocks.createCompanion.mockReset()
  mocks.listPets.mockReset().mockResolvedValue([])
  mocks.petSheetUrl.mockReset().mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  signals.sessions = []
  signals.requests = []
  signals.approvalsLoaded = true
  signals.approvalsFailed = false
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("companion entry onboarding card copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*t + 2 (mt-0.5) + 17*b over 16 title / 17 body conservative columns.
    expect([...EN.title].length).toBe(19)
    expect([...EN.body].length).toBe(89)
    expect([...DE.title].length).toBe(29)
    expect([...DE.body].length).toBe(109)
    expect(companionEntryOnboardingCardCopySeat(EN.title, EN.body)).toBe(EN.seat)
    expect(companionEntryOnboardingCardCopySeat(DE.title, DE.body)).toBe(DE.seat)
    expect(COMPANION_ENTRY_ONBOARDING_CARD_COPY_MIN_SEAT).toBe(39)
    expect(COMPANION_ENTRY_ONBOARDING_CARD_COPY_MAX_SEAT).toBe(240)
    // Formula minimum = 20 + 2 + 17 = 39 pt, equal to the defensive floor.
    expect(companionEntryOnboardingCardCopySeat("x", "x")).toBe(39)
    expect(companionEntryOnboardingCardCopySeat("", "")).toBe(39)
    // Exact cap boundary and the first line above it.
    expect(companionEntryOnboardingCardCopySeat("x", "z".repeat(17 * 12))).toBe(226)
    expect(companionEntryOnboardingCardCopySeat("x", "z".repeat(17 * 13))).toBeNull()
    expect(companionEntryOnboardingCardCopySeat("z".repeat(16 * 11), "x")).toBe(239)
    expect(companionEntryOnboardingCardCopySeat("z".repeat(16 * 12), "x")).toBeNull()
    expect(companionEntryOnboardingCardCopySeat("x".repeat(1_000), "x")).toBeNull()
    expect(companionEntryOnboardingCardCopySeat("x", "x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the card's padding-box inset", async () => {
    renderEntry("en")

    const nav = await screen.findByTestId("companion-nav")
    expect(nav).toHaveAttribute("aria-label", "Companion navigation")
    const card = screen.getByTestId("companion-onboarding-card")
    expect(card).toHaveClass(
      "mb-1", "rounded-row", "border", "border-subtle", "bg-surface", "p-2", "relative",
    )
    const title = screen.getByText(EN.title)
    const body = screen.getByText(EN.body)
    expect(title).toHaveClass("text-sm", "font-medium")
    expect(body).toHaveClass("mt-0.5", "text-xs", "text-muted")

    // The host reserves the conservative copy seat before the mt-2 start
    // button; the overlay sits at the padding box (1 px inside the host
    // border) with height seat + 8 (p-2 top padding) and stops well above
    // the button so its focus ring and pointer hit stay untouched.
    expect(card.style.getPropertyValue("--companion-entry-onboarding-card-copy-seat")).toBe("144px")
    const copyWrapper = title.parentElement!
    expect(copyWrapper).toHaveClass("min-h-[var(--companion-entry-onboarding-card-copy-seat)]")
    const overlay = card.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[calc(var(--companion-entry-onboarding-card-copy-seat)+8px)]",
    )
    expect(overlay).not.toHaveClass("border", "border-subtle", "rounded-row")
    expect(overlay?.querySelector('[data-rune-island="openchat-companion-entry-onboarding-card-copy"]'))
      .toHaveClass("h-full", "w-full")
    expect(overlay?.contains(screen.getByTestId("companion-onboarding-start"))).toBe(false)
    expect(card.contains(nav)).toBe(false)

    expect(cardIsland()).toEqual([{
      instance: 1,
      island: "openchat-companion-entry-onboarding-card-copy",
      props: { titleText: EN.title, bodyText: EN.body, seat: 144 },
    }])
  })

  it("passes German props with the exact 161 pt seat and updates on locale switch", async () => {
    renderEntry("de", true)
    await screen.findByTestId("companion-onboarding-card")

    expect(screen.getByText(DE.title)).toBeVisible()
    expect(screen.getByText(DE.body)).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-card")
      .style.getPropertyValue("--companion-entry-onboarding-card-copy-seat")).toBe("161px")
    expect(cardIsland()).toEqual([{
      instance: 1,
      island: "openchat-companion-entry-onboarding-card-copy",
      props: { titleText: DE.title, bodyText: DE.body, seat: 161 },
    }])

    await userEvent.click(screen.getByTestId("switch-locale"))
    await waitFor(() =>
      expect(cardIsland().at(-1)?.props).toEqual({ titleText: EN.title, bodyText: EN.body, seat: 144 }),
    )
  })

  it("omits the island above the cap and keeps the visible break-words DOM copy", async () => {
    harness.longTitle = "z".repeat(16 * 12)
    renderEntry("en")
    await screen.findByTestId("companion-onboarding-card")

    const card = screen.getByTestId("companion-onboarding-card")
    expect(card).toHaveTextContent(harness.longTitle)
    expect(card).toHaveTextContent(EN.body)
    expect(screen.getByText(harness.longTitle)).toHaveClass("break-words")
    expect(screen.getByText(EN.body)).toHaveClass("break-words")
    expect(card).not.toHaveClass("relative")
    expect(card.style.getPropertyValue("--companion-entry-onboarding-card-copy-seat")).toBe("")
    expect(card.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(cardIsland()).toEqual([])
  })

  it("unmounts cleanly with the empty branch and keeps host controls and focus flows", async () => {
    const user = userEvent.setup()
    renderEntry("en")
    await screen.findByTestId("companion-onboarding-card")
    expect(screen.getByTestId("companion-new")).toBeVisible()
    expect(cardIsland()).toHaveLength(1)

    // The start button opens the host onboarding dialog (focus stays host-owned).
    await user.click(screen.getByTestId("companion-onboarding-start"))
    expect(await screen.findByTestId("companion-onboarding")).toBeVisible()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("companion-onboarding")).toBeNull())
    expect(cardIsland()).toHaveLength(1)

    // No focusable element or testid from the host is claimed by the island.
    const surface = screen.getByTestId("rune-surface")
    expect(surface.querySelectorAll("button, a, input, [tabindex]")).toHaveLength(0)
    expect(surface.getAttribute("aria-hidden")).toBeNull()
  })

  it("unmounts the canvas when companions arrive and on load failure", async () => {
    renderEntry("en")
    await screen.findByTestId("companion-onboarding-card")
    expect(cardIsland().map((entry) => entry.instance)).toEqual([1])

    // Retry with a populated inventory: the empty-branch card and canvas go away.
    mocks.listCompanions.mockResolvedValue([
      { ...companion("c1", "Mia"), petID: "pet_1" },
    ])
    mocks.listPets.mockResolvedValue([pet])
    await userEvent.click(screen.getByTestId("companion-new"))
    await userEvent.type(screen.getByTestId("companion-create-name"), "Mia")
    await userEvent.click(screen.getByTestId("companion-create-submit"))
    expect(await screen.findByTestId("companion-row")).toHaveTextContent("Mia")
    expect(screen.queryByTestId("companion-onboarding-card")).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(cardIsland().map((entry) => entry.instance)).toEqual([1])

    // A failed read shows the retry branch and no onboarding card or island.
    cleanup()
    mocks.listCompanions.mockRejectedValueOnce(new Error("offline"))
    renderEntry("en")
    expect(await screen.findByTestId("companion-load-error")).toBeVisible()
    expect(screen.queryByTestId("companion-onboarding-card")).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(cardIsland().map((entry) => entry.instance)).toEqual([1])
  })
})
