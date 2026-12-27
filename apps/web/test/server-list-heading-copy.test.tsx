import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { AppServer } from "@openchat/contracts"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  SERVER_LIST_HEADING_COPY_MAX_SEAT,
  SERVER_LIST_HEADING_COPY_MIN_SEAT,
  ServerList,
  serverListHeadingCopySeat,
} from "../src/apps/ServerList"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import type { McpAdminCapabilities } from "../src/apps/capabilities"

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

const EN = { heading: "Servers", seat: 20 }
const DE = { heading: "Server", seat: 20 }

const CAPABILITIES: McpAdminCapabilities = {
  create: true,
  test: true,
  reconnect: true,
  delete: true,
  listTools: false,
}

const SERVERS: AppServer[] = [
  { name: "local", title: "Local MCP", status: "connected" },
  { name: "broken", title: "Broken MCP", status: "failed", error: "dial tcp: refused" },
  { name: "operator", title: "Operator MCP", status: "disabled" },
  { name: "mine", title: "My MCP", status: "connected", managedBy: "api" },
]

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderList(
  locale: "en" | "de" = "en",
  withSwitch = false,
  overrides: {
    servers?: AppServer[]
    capabilities?: McpAdminCapabilities
    onAction?: (server: AppServer, action: string) => void
    onRemove?: (server: AppServer, opener: HTMLElement) => void
    onUnsupported?: (capability: string) => void
  } = {},
) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <ServerList
        servers={overrides.servers ?? []}
        busyName={null}
        googleState={undefined}
        capabilities={overrides.capabilities ?? CAPABILITIES}
        onAction={overrides.onAction ?? (() => {})}
        onRemove={overrides.onRemove ?? (() => {})}
        onUnsupported={overrides.onUnsupported ?? (() => {})}
      />
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-server-list-heading-copy")
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("server list heading copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20 * lines over 20 conservative columns at 14.40 pt/col.
    expect([...EN.heading].length).toBe(7)
    expect([...DE.heading].length).toBe(6)
    expect(serverListHeadingCopySeat(EN.heading)).toBe(EN.seat)
    expect(serverListHeadingCopySeat(DE.heading)).toBe(DE.seat)
    // One line = 20 pt, equal to the defensive floor.
    expect(SERVER_LIST_HEADING_COPY_MIN_SEAT).toBe(20)
    expect(serverListHeadingCopySeat("x")).toBe(20)
    expect(serverListHeadingCopySeat("")).toBe(20)
    expect(serverListHeadingCopySeat("x".repeat(20 * 5 + 1))).toBe(120)
    expect(serverListHeadingCopySeat("x".repeat(20 * 6))).toBe(120)
    expect(serverListHeadingCopySeat("x".repeat(20 * 6 + 1))).toBeNull()
    expect(SERVER_LIST_HEADING_COPY_MAX_SEAT).toBe(120)
  })

  it("keeps the host section aria-labelledby target, h2 id and strict en props", () => {
    renderList("en")

    // Accessible name resolution: section[aria-labelledby] -> host h2#id.
    const section = screen.getByRole("region", { name: EN.heading })
    expect(section).toHaveAttribute("aria-labelledby", "apps-servers-heading")
    expect(section).toHaveClass("flex", "flex-col", "gap-2")

    const heading = within(section).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveAttribute("id", "apps-servers-heading")
    expect(heading).toHaveClass("text-sm", "font-semibold", "break-words")

    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--server-list-heading-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--server-list-heading-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--server-list-heading-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-server-list-heading-copy"]'))
      .toHaveClass("h-[var(--server-list-heading-copy-seat)]", "w-full")

    // The empty note is a separate gap-2 sibling, outside the overlay.
    const emptyNote = screen.getByText("No MCP servers are configured.")
    expect(emptyNote).toHaveClass("text-sm", "text-muted")
    expect(copyBox.contains(emptyNote)).toBe(false)
    expect(overlay!.contains(emptyNote)).toBe(false)

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-server-list-heading-copy",
      props: { headingText: EN.heading, seat: EN.seat },
    }])
  })

  it("passes German props with the exact 20 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderList("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    const section = screen.getByRole("region", { name: DE.heading })
    expect(section).toHaveAttribute("aria-labelledby", "apps-servers-heading")
    const heading = within(section).getByRole("heading", { name: DE.heading, level: 2 })
    expect(heading).toHaveAttribute("id", "apps-servers-heading")
    expect(heading.parentElement!.style.getPropertyValue("--server-list-heading-copy-seat"))
      .toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-server-list-heading-copy",
      props: { headingText: DE.heading, seat: DE.seat },
    })
  })

  it("keeps dynamic server rows, errors, notes and buttons host-owned", async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()
    const onRemove = vi.fn()
    renderList("en", false, { servers: SERVERS, onAction, onRemove })

    const section = screen.getByRole("region", { name: EN.heading })
    const overlay = within(section).getByRole("heading", { name: EN.heading, level: 2 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    const rows = screen.getAllByTestId("apps-server")
    expect(rows).toHaveLength(SERVERS.length)
    for (const row of rows) {
      expect(overlay.contains(row)).toBe(false)
    }
    expect(screen.getAllByTestId("apps-server-status")).toHaveLength(SERVERS.length)
    expect(screen.getByText("dial tcp: refused")).toBeInTheDocument()
    expect(screen.getByText("Disabled in the host configuration.")).toBeInTheDocument()
    expect(screen.getAllByTestId("apps-server-owner")).toHaveLength(3)
    expect(screen.getAllByText("Configured by the host operator.")).toHaveLength(3)

    await user.click(screen.getByRole("button", { name: "Disconnect Local MCP" }))
    expect(onAction).toHaveBeenCalledWith(SERVERS[0], "disconnect")
    await user.click(screen.getByRole("button", { name: "Test Broken MCP" }))
    expect(onAction).toHaveBeenCalledWith(SERVERS[1], "test")
    await user.click(screen.getByRole("button", { name: "Remove My MCP" }))
    expect(onRemove).toHaveBeenCalledWith(SERVERS[3], expect.any(HTMLElement))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-server-list-heading-copy",
      props: { headingText: EN.heading, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 7)
    i18n.load({ en: { "apps.servers": oversized } })
    try {
      expect(serverListHeadingCopySeat(oversized)).toBeNull()
      renderList("en")
      // The host h2 keeps the id so aria-labelledby still resolves.
      const section = screen.getByRole("region", { name: oversized })
      const heading = within(section).getByRole("heading", { name: oversized, level: 2 })
      expect(heading).toHaveAttribute("id", "apps-servers-heading")
      expect(heading).toHaveClass("break-words")
      expect(heading.parentElement!.className).toBe("")
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "apps.servers": EN.heading } })
    }
  })
})
