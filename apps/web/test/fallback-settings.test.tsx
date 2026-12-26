import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FALLBACK_SETTINGS_ROWS_SEAT, FallbackSettings } from "../src/components/FallbackSettings"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: record the island contract while the React host keeps the
// accessible `<dl>` fallback (and heading/status/retry) under the overlay.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const mocks = vi.hoisted(() => ({
  fallback: vi.fn(),
}))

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

vi.mock("../src/api/client", () => ({ api: mocks }))

function wrap(children: ReactNode, locale: "en" | "de" = "en") {
  return render(<I18nProvider initialLocale={locale}>{children}</I18nProvider>)
}

beforeEach(() => {
  seen.length = 0
  mocks.fallback.mockReset()
})

const configured = {
  configured: true,
  invalid: false,
  chain: [
    { providerID: "free", modelID: "glm", isFree: true },
    { providerID: "paid", modelID: "gpt", variant: "fast", contextLimit: 128_000 },
  ],
  paidDailyCap: 3,
  paidTurnsToday: 2,
  turnsToday: 4,
}

describe("fallback settings", () => {
  it("shows a one-line hint when no chain is configured", async () => {
    mocks.fallback.mockResolvedValue({
      configured: false,
      invalid: false,
      chain: [],
      paidDailyCap: 0,
      paidTurnsToday: 0,
      turnsToday: 0,
    })
    wrap(<FallbackSettings />)

    const hint = await screen.findByTestId("fallback-unconfigured")
    expect(hint).toHaveTextContent("No fallback chain is configured.")
    expect(screen.queryByTestId("fallback-chain")).toBeNull()
  })

  it("lists the chain, the paid-turn cap and today's usage", async () => {
    mocks.fallback.mockResolvedValue({
      configured: true,
      invalid: false,
      chain: [
        { providerID: "free", modelID: "glm", isFree: true },
        { providerID: "paid", modelID: "gpt", variant: "fast", contextLimit: 128_000 },
      ],
      paidDailyCap: 3,
      paidTurnsToday: 2,
      turnsToday: 4,
    })
    wrap(<FallbackSettings />)

    const entries = await screen.findAllByTestId("fallback-entry")
    expect(entries).toHaveLength(2)
    expect(entries[0]).toHaveTextContent("free/glm")
    expect(entries[0]).toHaveTextContent("Free")
    expect(entries[1]).toHaveTextContent("paid/gpt")
    expect(entries[1]).toHaveTextContent("Variant: fast")
    expect(screen.getByTestId("fallback-cap")).toHaveTextContent("3 paid turns per day")
    expect(screen.getByTestId("fallback-paid-today")).toHaveTextContent("2")
    expect(screen.getByTestId("fallback-turns-today")).toHaveTextContent("4")
  })

  it("renders a cap of zero as off", async () => {
    mocks.fallback.mockResolvedValue({
      configured: true,
      invalid: false,
      chain: [{ providerID: "free", modelID: "glm", isFree: true }],
      paidDailyCap: 0,
      paidTurnsToday: 0,
      turnsToday: 1,
    })
    wrap(<FallbackSettings />)

    expect(await screen.findByTestId("fallback-cap")).toHaveTextContent("Off")
  })

  it("warns that a configured but invalid chain leaves fallback off", async () => {
    mocks.fallback.mockResolvedValue({
      configured: false,
      invalid: true,
      invalidReasonCode: "chain_json",
      chain: [],
      paidDailyCap: 0,
      paidTurnsToday: 0,
      turnsToday: 0,
    })
    wrap(<FallbackSettings />)

    const warning = await screen.findByTestId("fallback-invalid")
    expect(warning).toHaveTextContent(
      "The configured fallback chain is invalid; fallback is off.",
    )
    // Localized detail from the stable code, never the server's raw English.
    expect(warning).toHaveTextContent("The chain setting is not valid JSON.")
    expect(screen.getByTestId("fallback-invalid-code")).toHaveTextContent("chain_json")
    // It must not read like "nothing was configured": that hides the misconfig.
    expect(screen.queryByTestId("fallback-unconfigured")).toBeNull()
    expect(screen.queryByTestId("fallback-chain")).toBeNull()
  })

  it("warns when a turn outcome could not be written to the ledger", async () => {
    mocks.fallback.mockResolvedValue({
      configured: true,
      invalid: false,
      chain: [{ providerID: "free", modelID: "glm", isFree: true }],
      paidDailyCap: 0,
      paidTurnsToday: 0,
      turnsToday: 1,
      ledgerError: true,
    })
    wrap(<FallbackSettings />)

    const warning = await screen.findByTestId("fallback-ledger-error")
    expect(warning).toHaveTextContent(
      "Turn accounting could not be written; today's usage may be incomplete.",
    )
    // The settings still render; only accounting is degraded.
    expect(await screen.findByTestId("fallback-chain")).toBeInTheDocument()
  })

  it("offers a retry after a failed read", async () => {
    mocks.fallback
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        configured: false,
        invalid: false,
        chain: [],
        paidDailyCap: 0,
        paidTurnsToday: 0,
        turnsToday: 0,
      })
    const user = userEvent.setup()
    wrap(<FallbackSettings />)

    expect(await screen.findByTestId("fallback-error")).toHaveTextContent(
      "Fallback settings could not be loaded.",
    )
    await user.click(screen.getByTestId("fallback-retry"))
    expect(await screen.findByTestId("fallback-unconfigured")).toBeInTheDocument()
    expect(mocks.fallback).toHaveBeenCalledTimes(2)
    // Successful retry: focus settles on the section heading, not the
    // always-empty status paragraph.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Model fallback", level: 2 })).toHaveFocus(),
    )
  })

  it("mounts the dl rows island with exact host-resolved props and keeps host DOM", async () => {
    mocks.fallback.mockResolvedValue(configured)
    wrap(<FallbackSettings />)

    const section = await screen.findByTestId("fallback-settings")
    expect(section).toHaveAttribute("aria-label", "Model fallback")
    const heading = within(section).getByRole("heading", { name: "Model fallback", level: 2 })
    expect(heading).toHaveAttribute("tabindex", "-1")
    const status = screen.getByTestId("fallback-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")

    expect(screen.getAllByTestId("fallback-entry")).toHaveLength(2)
    const dl = section.querySelector("dl")
    expect(dl).toHaveClass("relative", "mt-2")
    expect(dl?.style.getPropertyValue("--fallback-settings-rows-seat")).toBe("111px")
    expect(FALLBACK_SETTINGS_ROWS_SEAT).toBe(111)

    const rows = dl?.querySelectorAll(":scope > div.border-b")
    expect(rows).toHaveLength(3)
    for (const row of rows ?? []) {
      expect(row.className).toBe(
        "flex items-center justify-between gap-4 border-b border-subtle py-2 text-sm",
      )
      expect(row.querySelector("dt")).toHaveClass("min-w-0", "truncate")
      expect(row.querySelector("dd")).toHaveClass("min-w-0", "truncate", "text-end")
    }
    expect(screen.getByTestId("fallback-cap")).toHaveTextContent("3 paid turns per day")
    expect(screen.getByTestId("fallback-paid-today")).toHaveTextContent("2")
    expect(screen.getByTestId("fallback-turns-today")).toHaveTextContent("4")
    expect(screen.getByText("Configured on the server. This page only reads the effective settings.")).toBeInTheDocument()

    const overlay = dl?.querySelector(':scope > div[aria-hidden="true"]')
    expect(overlay).not.toBeNull()
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(overlay?.querySelector('[data-rune-island="openchat-fallback-settings-rows"]')).not.toBeNull()
    expect(overlay?.querySelector('[data-rune-island="openchat-fallback-settings-rows"]')).toHaveClass(
      "h-[var(--fallback-settings-rows-seat)]",
      "w-full",
    )
    expect(seen).toEqual([
      {
        island: "openchat-fallback-settings-rows",
        props: {
          capText: "3 paid turns per day",
          paidTodayText: "2",
          turnsTodayText: "4",
          seat: 111,
        },
      },
    ])
  })

  it("passes localized cap and counter display strings in German", async () => {
    mocks.fallback.mockResolvedValue({ ...configured, paidDailyCap: 0, paidTurnsToday: 12, turnsToday: 34 })
    wrap(<FallbackSettings />, "de")

    expect(await screen.findByTestId("fallback-cap")).toHaveTextContent("Aus")
    expect(screen.getByTestId("fallback-paid-today")).toHaveTextContent("12")
    expect(screen.getByTestId("fallback-turns-today")).toHaveTextContent("34")
    expect(seen).toEqual([
      {
        island: "openchat-fallback-settings-rows",
        props: { capText: "Aus", paidTodayText: "12", turnsTodayText: "34", seat: 111 },
      },
    ])
  })

  it("keeps loading, error and invalid branches host-only with no island", async () => {
    mocks.fallback.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
      configured: false,
      invalid: true,
      invalidReasonCode: "chain_json",
      chain: [],
      paidDailyCap: 0,
      paidTurnsToday: 0,
      turnsToday: 0,
    })
    wrap(<FallbackSettings />)

    expect(await screen.findByTestId("fallback-error")).toBeInTheDocument()
    expect(screen.getByTestId("fallback-retry")).toBeInTheDocument()
    expect(seen).toEqual([])

    await userEvent.click(screen.getByTestId("fallback-retry"))
    expect(await screen.findByTestId("fallback-invalid")).toHaveTextContent(
      "The chain setting is not valid JSON.",
    )
    expect(screen.getByTestId("fallback-invalid-code")).toHaveTextContent("chain_json")
    expect(seen).toEqual([])
  })
})
