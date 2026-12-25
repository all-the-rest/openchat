import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { COMPANION_STATUS_SEAT, type CompanionStatus } from "../src/companion/companion-status"
import { CompanionStatusLine } from "../src/companion/CompanionStatusLine"
import { I18nProvider } from "../src/i18n/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the island contract while the React host keeps the
// accessible/visible dot and status text as the fallback.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className="h-full w-full"
      />
    )
  },
}))

function renderLine(status?: CompanionStatus, locale: "en" | "de" = "en", selected = false) {
  seen.length = 0
  return render(
    <I18nProvider initialLocale={locale}>
      <CompanionStatusLine status={status} selected={selected} />
    </I18nProvider>,
  )
}

describe("CompanionStatusLine island host", () => {
  it.each([
    ["active", "Active", "Aktiv", "bg-success"],
    ["paused", "Paused", "Pausiert", "bg-warning"],
    ["waiting", "Waiting for you", "Wartet auf dich", "bg-primary"],
  ] as const)("passes strict props and keeps host content for %s", (status, en, de, dot) => {
    const { container } = renderLine(status)
    const line = screen.getByTestId("companion-status")
    expect(line).toHaveAttribute("data-status", status)
    expect(line).toHaveTextContent(en)
    expect(line).toHaveClass("relative", "min-w-0", "items-center", "gap-1", "text-xs", "text-muted", "group-hover:text-secondary")
    expect(line.style.getPropertyValue("--companion-status-seat")).toBe("17px")
    expect(line.className).toContain("h-[var(--companion-status-seat)]")

    const dotSpan = line.querySelector('span[aria-hidden="true"]')
    expect(dotSpan).not.toBeNull()
    expect(dotSpan).toHaveClass("size-2", "shrink-0", "rounded-full", dot)

    const overlay = line.querySelector(':scope > span.pointer-events-none[aria-hidden="true"]')
    expect(overlay).not.toBeNull()
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0", "block", "group-hover:hidden")
    expect(container.querySelector('[data-rune-island="openchat-companion-status-line"]')).not.toBeNull()

    expect(seen).toEqual([
      { island: "openchat-companion-status-line", props: { text: en, status, seat: 17, selected: false } },
    ])
    expect(COMPANION_STATUS_SEAT).toBe(17)

    // A locale switch changes only the host-localized text prop.
    renderLine(status, "de")
    expect(seen[0]?.props).toEqual({ text: de, status, seat: 17, selected: false })
  })

  it("passes the selected row tone through as a strict boolean prop", () => {
    renderLine("active", "en", true)
    expect(seen).toEqual([
      { island: "openchat-companion-status-line", props: { text: "Active", status: "active", seat: 17, selected: true } },
    ])
  })

  it("renders nothing for an unknown status", () => {
    const { container } = renderLine(undefined)
    expect(screen.queryByTestId("companion-status")).toBeNull()
    expect(container.querySelector('[data-rune-island="openchat-companion-status-line"]')).toBeNull()
    expect(seen).toEqual([])

    // Also unknown at runtime, not guessed as active.
    renderLine("running" as CompanionStatus)
    expect(screen.queryByTestId("companion-status")).toBeNull()
    expect(seen).toEqual([])
  })
})
