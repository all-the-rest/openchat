import type { PendingHandoff, PendingPermissionRequest } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { SessionLink, sessionLinkSeat } from "../src/approvals/SessionLink"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the strict island contract while the host link
// keeps the accessible name, fallback text and navigation.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} className={className} />
  },
}))

const REQUEST: PendingPermissionRequest = {
  id: "per_1",
  sessionID: "ses_1",
  tool: "bash",
  action: "Create a draft file notes.md",
  resources: ["notes.md"],
  sessionTitle: "Draft chat",
}

const HANDOFF: PendingHandoff = {
  id: "han_1",
  sessionID: "ses_2",
  ruleID: "rule_1",
  tool: "bash",
  status: "pending",
  detail: null,
  createdAt: 0,
  handledAt: null,
  sessionTitle: "",
}

function wrap(request: PendingPermissionRequest | PendingHandoff, locale: "en" | "de" = "en") {
  return render(
    <ThemeProvider initialTheme="light">
      <I18nProvider initialLocale={locale}>
        <MemoryRouter>
          <p className="mt-1 text-xs text-muted"><SessionLink request={request} /></p>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("SessionLink island host", () => {
  it("fixes the seat to one inherited text-xs line (17 pt)", () => {
    expect(sessionLinkSeat).toBe(17)
  })

  it("keeps the link classes, aria-label, route and visible fallback text", () => {
    seen.length = 0
    wrap(REQUEST)
    const link = screen.getByRole("link", { name: "Open chat Draft chat" })
    expect(link).toHaveAttribute("href", "/c/ses_1")
    expect(link).toHaveTextContent("Draft chat")
    expect(link).toHaveClass(
      "relative",
      "block",
      "min-w-0",
      "truncate",
      "font-medium",
      "text-secondary",
      "underline-offset-2",
      "hover:underline",
    )
    expect(link.style.getPropertyValue("--session-link-seat")).toBe("17px")
    expect(link).toHaveClass("h-[var(--session-link-seat)]")
    expect(link).not.toHaveAttribute("aria-hidden")

    const overlay = link.querySelector('[aria-hidden="true"]')
    expect(overlay).not.toBeNull()
    expect(overlay?.tagName).toBe("SPAN")
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0", "block", "group-hover:hidden")
    expect(link).toHaveClass("group")
    expect(overlay?.querySelector('[data-rune-island="openchat-session-link"]')).not.toBeNull()
    expect(seen).toEqual([{ island: "openchat-session-link", props: { text: "Draft chat", seat: 17 } }])
    expect(Object.keys(seen[0]?.props ?? {}).sort()).toEqual(["seat", "text"])
  })

  it("passes the localized untitled fallback with strictly two props", () => {
    seen.length = 0
    wrap(HANDOFF, "de")
    const link = screen.getByRole("link", { name: "Chat öffnen: Unbenannt" })
    expect(link).toHaveTextContent("Unbenannt")
    expect(link).toHaveAttribute("href", "/c/ses_2")
    expect(seen).toEqual([{ island: "openchat-session-link", props: { text: "Unbenannt", seat: 17 } }])
  })
})
