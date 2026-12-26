import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { CreatedMcpServer } from "@openchat/contracts"
import {
  AddServerCreatedPhase,
  addServerCreatedCopySeat,
  type ToolPreview,
  type ToolsState,
} from "../src/apps/AddServerCreatedPhase"
import type { AppNotice } from "../src/apps/errors"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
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

const EN_ACTIVE = "Server added."
const EN_DISABLED = "Server added. It starts disabled until it connects."
const DE_ACTIVE = "Server hinzugefügt."
const DE_DISABLED = "Server hinzugefügt. Er bleibt deaktiviert, bis er sich verbindet."

const createdDisabled: CreatedMcpServer = {
  name: "docs-mcp",
  description: null,
  transport: "http",
  status: "disabled",
  managedBy: "api",
}
const createdActive: CreatedMcpServer = { ...createdDisabled, status: "connected" }
const tools: ToolPreview[] = [
  { name: "ping", classification: "read" },
  { name: "write_file", classification: "write" },
]

function LocaleSwitch() {
  const { locale, setLocale } = useI18n()
  return (
    <button
      type="button"
      data-testid="switch-locale"
      onClick={() => setLocale(locale === "en" ? "de" : "en")}
    >
      {locale === "en" ? "de" : "en"}
    </button>
  )
}

interface PhaseProps {
  created?: CreatedMcpServer
  locale?: "en" | "de"
  statusText?: string | null
  tools?: ToolPreview[] | null
  toolsState?: ToolsState
  toolsOffered?: boolean
  testOffered?: boolean
  testing?: boolean
  testFailure?: string | null
  testError?: AppNotice | null
  onTest?: () => void
  onClose?: () => void
  withSwitch?: boolean
}

function tree({
  created = createdDisabled,
  locale = "en",
  statusText = null,
  tools: preview = tools,
  toolsState = "ready",
  toolsOffered = true,
  testOffered = true,
  testing = false,
  testFailure = null,
  testError = null,
  onTest = vi.fn(),
  onClose = vi.fn(),
  withSwitch = false,
}: PhaseProps = {}) {
  return (
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <AddServerCreatedPhase
        created={created}
        statusText={statusText}
        tools={preview}
        toolsState={toolsState}
        toolsOffered={toolsOffered}
        testOffered={testOffered}
        testing={testing}
        testFailure={testFailure}
        testError={testError}
        onTest={onTest}
        onClose={onClose}
      />
    </I18nProvider>
  )
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

describe("add server created copy island (#165, #261)", () => {
  it("computes exact host seats for en/de active and disabled variants, floor and cap", () => {
    // 20 pt per text-sm line over 18 conservative code-point columns in the
    // narrowest 254 pt card column (320 - 32 overlay - 2 border - 32 p-4).
    expect(addServerCreatedCopySeat(EN_ACTIVE)).toBe(20)
    expect(addServerCreatedCopySeat(EN_DISABLED)).toBe(60)
    expect(addServerCreatedCopySeat(DE_ACTIVE)).toBe(40)
    expect(addServerCreatedCopySeat(DE_DISABLED)).toBe(80)
    // One line = the 20 pt floor.
    expect(addServerCreatedCopySeat("")).toBe(20)
    expect(addServerCreatedCopySeat("x")).toBe(20)
    // Exact 160 pt boundary (8 lines) and the next line above the cap.
    expect(addServerCreatedCopySeat("x".repeat(18 * 8))).toBe(160)
    expect(addServerCreatedCopySeat("x".repeat(18 * 9))).toBeNull()
    expect(addServerCreatedCopySeat("界".repeat(400))).toBeNull()
    expect(addServerCreatedCopySeat("🙂".repeat(400))).toBeNull()
  })

  it("passes strict props below the uncovered heading and keeps host DOM controls", async () => {
    const user = userEvent.setup()
    const onTest = vi.fn()
    const onClose = vi.fn()
    render(tree({ onTest, onClose }))

    const heading = screen.getByRole("heading", { level: 3, name: "docs-mcp" })
    expect(heading).toHaveAttribute("tabindex", "-1")
    await waitFor(() => expect(document.activeElement).toBe(heading))

    const body = screen.getByText(EN_DISABLED)
    expect(body.tagName).toBe("P")
    expect(body).toHaveClass("break-words", "text-sm", "text-secondary")

    // Only the status p sits inside the seated overlay, strictly below h3.
    const copyBox = body.parentElement as HTMLElement
    expect(copyBox).toHaveClass("relative", "min-h-[var(--add-server-created-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--add-server-created-copy-seat")).toBe("60px")
    expect(copyBox.contains(heading)).toBe(false)
    expect(heading.parentElement).toBe(copyBox.parentElement)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--add-server-created-copy-seat)]",
    )
    expect(overlay?.querySelector('[data-rune-island="openchat-add-server-created-copy"]'))
      .toHaveClass("h-full", "w-full")

    expect(harness.seen).toEqual([{
      instance: 1,
      island: "openchat-add-server-created-copy",
      props: { bodyText: EN_DISABLED, seat: 60 },
    }])
    expect(Object.keys(harness.seen[0]!.props).sort().join(",")).toBe("bodyText,seat")

    // Live region, tools, test controls and Done stay host-owned outside the seat.
    const ready = screen.getByTestId("apps-add-test-ready")
    expect(ready).toHaveAttribute("role", "status")
    expect(ready).toHaveAttribute("aria-live", "polite")
    expect(copyBox.contains(ready)).toBe(false)
    expect(copyBox.contains(screen.getByText("Discovered tools"))).toBe(false)
    expect(screen.getAllByTestId("apps-add-tool")).toHaveLength(2)
    const testButton = screen.getByTestId("apps-add-test")
    const done = screen.getByTestId("apps-add-done")
    expect(copyBox.contains(testButton)).toBe(false)
    expect(copyBox.contains(done)).toBe(false)

    // Heading focus stays visible and keyboard flow is untouched.
    await user.tab()
    expect(testButton).toHaveFocus()
    await user.click(testButton)
    expect(onTest).toHaveBeenCalledTimes(1)
    await user.click(done)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("updates props and the CSS seat on the SAME island when created.status changes", () => {
    const { rerender } = render(tree({ created: createdDisabled }))
    const heading = screen.getByRole("heading", { level: 3, name: "docs-mcp" })
    expect(document.activeElement).toBe(heading)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect((screen.getByText(EN_DISABLED).parentElement as HTMLElement)
      .style.getPropertyValue("--add-server-created-copy-seat")).toBe("60px")

    // A status variant resolves host-side into bodyText; apply_props updates
    // the same mounted island without remounting or moving heading focus.
    rerender(tree({ created: createdActive }))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(document.activeElement).toBe(heading)
    expect(screen.getByText(EN_ACTIVE)).toBeVisible()
    expect((screen.getByText(EN_ACTIVE).parentElement as HTMLElement)
      .style.getPropertyValue("--add-server-created-copy-seat")).toBe("20px")

    rerender(tree({ created: createdDisabled }))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(document.activeElement).toBe(heading)
    expect(screen.getByText(EN_DISABLED)).toBeVisible()
    expect((screen.getByText(EN_DISABLED).parentElement as HTMLElement)
      .style.getPropertyValue("--add-server-created-copy-seat")).toBe("60px")

    expect(harness.seen).toEqual([
      { instance: 1, island: "openchat-add-server-created-copy", props: {
        bodyText: EN_DISABLED, seat: 60,
      } },
      { instance: 1, island: "openchat-add-server-created-copy", props: {
        bodyText: EN_ACTIVE, seat: 20,
      } },
      { instance: 1, island: "openchat-add-server-created-copy", props: {
        bodyText: EN_DISABLED, seat: 60,
      } },
    ])
  })

  it("updates localized props on the same island when the locale changes", async () => {
    const user = userEvent.setup()
    render(tree({ created: createdDisabled, withSwitch: true }))

    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-add-server-created-copy",
      props: { bodyText: EN_DISABLED, seat: 60 },
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByText(DE_DISABLED)).toBeVisible()
    expect((screen.getByText(DE_DISABLED).parentElement as HTMLElement)
      .style.getPropertyValue("--add-server-created-copy-seat")).toBe("80px")
    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-add-server-created-copy",
      props: { bodyText: DE_DISABLED, seat: 80 },
    })
    expect(screen.getByText("Erkannte Werkzeuge")).toBeVisible()

    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByText(EN_DISABLED)).toBeVisible()
    expect((screen.getByText(EN_DISABLED).parentElement as HTMLElement)
      .style.getPropertyValue("--add-server-created-copy-seat")).toBe("60px")
  })

  it("keeps DOM copy visible and omits the island when the conservative seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(18 * 9)
    i18n.load({ en: { "apps.add.created": oversized } })
    try {
      expect(addServerCreatedCopySeat(oversized)).toBeNull()
      const user = userEvent.setup()
      const onTest = vi.fn()
      render(tree({ created: createdDisabled, onTest }))

      const heading = screen.getByRole("heading", { level: 3, name: "docs-mcp" })
      await waitFor(() => expect(document.activeElement).toBe(heading))
      const body = screen.getByText(oversized)
      expect(body).toBeVisible()
      expect(body).toHaveClass("break-words", "text-sm", "text-secondary")
      const copyBox = body.parentElement as HTMLElement
      expect(copyBox).not.toHaveClass("relative")
      expect(copyBox.style.getPropertyValue("--add-server-created-copy-seat")).toBe("")
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(harness.seen).toEqual([])
      expect(within(copyBox.parentElement!).getByTestId("apps-add-test-ready"))
        .toHaveAttribute("role", "status")
      await user.click(screen.getByTestId("apps-add-test"))
      expect(onTest).toHaveBeenCalledTimes(1)
    } finally {
      i18n.load({ en: { "apps.add.created": EN_DISABLED } })
    }
  })

  it("keeps ErrorBanners, tool branches and the live region outside the island overlay", () => {
    const { rerender } = render(tree({
      created: createdActive,
      statusText: "The server answered. It is now connected.",
      toolsState: "loading",
      testFailure: "The probe failed.",
    }))
    const body = screen.getByText(EN_ACTIVE)
    const copyBox = body.parentElement as HTMLElement
    expect(screen.getByTestId("apps-add-test-ready")).toHaveTextContent(
      "The server answered. It is now connected.",
    )
    expect(screen.getByText("Loading tools…")).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent("The probe failed.")
    expect(copyBox.contains(screen.getByRole("alert"))).toBe(false)
    expect(copyBox.contains(screen.getByTestId("apps-add-test-ready"))).toBe(false)

    rerender(tree({
      created: createdDisabled,
      tools: null,
      toolsState: "unavailable",
      toolsOffered: false,
      testing: true,
      testError: { key: "apps.error.failed" },
    }))
    expect(harness.seen.filter((entry) => entry.island === "openchat-add-server-created-copy"))
      .toEqual([
        { instance: 1, island: "openchat-add-server-created-copy", props: {
          bodyText: EN_ACTIVE, seat: 20,
        } },
        { instance: 1, island: "openchat-add-server-created-copy", props: {
          bodyText: EN_DISABLED, seat: 60,
        } },
      ])
    expect(screen.getByTestId("apps-add-test")).toBeDisabled()
    expect(screen.getByTestId("apps-add-done")).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("The action failed.")
    expect((screen.getByText(EN_DISABLED).parentElement as HTMLElement)
      .contains(screen.getByRole("alert"))).toBe(false)
  })
})
