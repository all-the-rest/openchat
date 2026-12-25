import type { ProviderInfo } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider } from "../src/chat/completion"
import { I18nProvider } from "../src/i18n/provider"
import { FirstRunCard, firstRunHeaderSeat } from "../src/onboarding/FirstRunCard"

// jsdom has no wasm: record the island contract while the React h2/p and the
// rest of the card keep the accessible copy and actions. Rust tests cover the
// visuals and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    // React re-renders (e.g. the catalogue load effect) do not re-mount the
    // island; record each distinct contract once.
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

const PROVIDERS: ProviderInfo[] = [{
  id: "fake-cloud",
  name: "Fake Cloud",
  connected: false,
  methods: [{
    id: "api-key",
    type: "key",
    label: "API key",
    form: [{
      key: "key",
      title: "API key",
      required: true,
      type: "string",
      secret: true,
      minLength: 8,
    }],
  }],
  connections: [],
}]

const mocks = vi.hoisted(() => ({
  providers: vi.fn(async (): Promise<ProviderInfo[]> => []),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))

function renderCard(locale: "en" | "de") {
  return render(
    <I18nProvider initialLocale={locale}>
      <CompletionProvider catalogue={{ models: [], agents: [] }}>
        <FirstRunCard />
      </CompletionProvider>
    </I18nProvider>,
  )
}

const EN_TITLE = "Connect a provider"
const EN_BODY = "No model is available yet. Connect a provider to start chatting."
const DE_TITLE = "Provider verbinden"
const DE_BODY = "Es ist noch kein Modell verfügbar. Verbinde einen Provider, um zu chatten."

beforeEach(() => {
  seen.length = 0
  mocks.providers.mockResolvedValue(PROVIDERS)
})

describe("first-run header island (#165, #261)", () => {
  it("computes exact host seats for real en/de copy, the floor and the cap", () => {
    // 248 pt narrow text column: 28 pt title + 4 pt mt-1 + 3 * 20 pt body.
    expect(firstRunHeaderSeat(EN_TITLE, EN_BODY)).toBe(92)
    expect(firstRunHeaderSeat(DE_TITLE, DE_BODY)).toBe(92)
    // One title line + mt-1 + one body line = 52 pt floor.
    expect(firstRunHeaderSeat("x", "x")).toBe(52)
    expect(firstRunHeaderSeat("", "")).toBe(52)
    expect(firstRunHeaderSeat(EN_TITLE, "x".repeat(4_000))).toBe(320)
    expect(firstRunHeaderSeat("x".repeat(4_000), "x")).toBe(320)
    // Cover the conservative wrap: 22 title columns, 25 body columns.
    expect(firstRunHeaderSeat("x".repeat(23), "x".repeat(26))).toBe(100)
  })

  it("passes strict title/body/seat props while keeping host heading semantics", async () => {
    renderCard("en")
    const card = await screen.findByTestId("first-run-card")
    expect(card.tagName).toBe("SECTION")
    expect(card).toHaveAttribute("aria-labelledby", "first-run-title")
    expect(card).toHaveClass("rounded-card", "border", "border-subtle", "bg-surface", "p-5")

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 2 })
    expect(heading).toHaveAttribute("id", "first-run-title")
    expect(heading).toHaveClass("text-lg", "font-semibold")
    const description = screen.getByText(EN_BODY)
    expect(description.tagName).toBe("P")
    expect(description).toHaveClass("mt-1", "text-sm", "text-secondary")

    // Only h2 + p sit inside the relative seated overlay; the catalogue,
    // forms, notice and verify row stay React/DOM outside it.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative", "h-[var(--first-run-header-seat)]")
    expect(overlay.getAttribute("style")).toContain("--first-run-header-seat: 92px")
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-first-run-header"]'))
      .toHaveClass("h-[var(--first-run-header-seat)]", "w-full")
    expect(overlay.querySelector('[data-testid="rune-surface"]')).not.toBeNull()

    const verify = screen.getByTestId("first-run-verify")
    const providerOption = await screen.findByTestId("provider-method-fake-cloud-api-key")
    expect(overlay.contains(verify)).toBe(false)
    expect(overlay.contains(providerOption)).toBe(false)
    expect(overlay.contains(screen.getByTestId("first-run-host-hint"))).toBe(false)
    expect(seen).toEqual([{
      island: "openchat-first-run-header",
      props: { titleText: EN_TITLE, bodyText: EN_BODY, seat: 92 },
    }])
  })

  it("passes German title/body and seat while leaving the rest of the card intact", async () => {
    renderCard("de")
    expect(await screen.findByTestId("first-run-card")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: DE_TITLE, level: 2 }))
      .toHaveAttribute("id", "first-run-title")
    expect(screen.getByText(DE_BODY)).toBeInTheDocument()
    // Catalogue, key form and verify row still work in the German card.
    expect(await screen.findByTestId("provider-method-fake-cloud-api-key")).toBeInTheDocument()
    expect(screen.getByTestId("provider-key-input")).toBeInTheDocument()
    expect(screen.getByTestId("first-run-verify")).toBeInTheDocument()
    expect(seen).toEqual([{
      island: "openchat-first-run-header",
      props: { titleText: DE_TITLE, bodyText: DE_BODY, seat: 92 },
    }])
  })
})
