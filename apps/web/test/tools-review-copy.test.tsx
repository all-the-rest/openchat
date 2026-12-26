import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ApproveMcpToolsRequest, McpToolPolicy } from "@openchat/contracts"
import { ToolReview, toolsReviewCopySeat } from "../src/apps/ToolReview"
import type { ToolDiff } from "../src/apps/toolDiff"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { toolRowData } from "./apps-mock"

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

const EN_TITLE = "Review tool changes"
const EN_BODY_REVIEW =
  "New and changed tools stay disabled until you approve them. Approving a tool does not turn it on — enable it separately."
const EN_BODY_REMOVED = "Removed tools are no longer available and cannot be approved."
const DE_TITLE = "Werkzeugänderungen prüfen"
const DE_BODY_REVIEW =
  "Neue und geänderte Werkzeuge bleiben deaktiviert, bis du sie freigibst. Die Freigabe schaltet ein Werkzeug nicht ein — aktiviere es separat."
const DE_BODY_REMOVED =
  "Entfernte Werkzeuge sind nicht mehr verfügbar und können nicht freigegeben werden."

const addedTool: McpToolPolicy = toolRowData({
  name: "list_directory",
  description: "List a workspace directory.",
  classification: "read",
  pending: true,
  approved: false,
})
const changedTool: McpToolPolicy = toolRowData({
  name: "write_file",
  description: "Overwrite a workspace file.",
  classification: "write",
  pending: true,
  approved: false,
})
const removedTool: McpToolPolicy = toolRowData({
  name: "stat_file",
  description: "Show metadata for a workspace file.",
})
const reviewDiff: ToolDiff = {
  added: [addedTool],
  changed: [changedTool],
  removed: [removedTool],
}
const removedDiff: ToolDiff = {
  added: [],
  changed: [],
  removed: [removedTool],
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

interface ReviewProps {
  diff: ToolDiff | null
  pendingTools: McpToolPolicy[]
  busyAny?: boolean
  onApprove?: (input: ApproveMcpToolsRequest, control: string) => void
  withSwitch?: boolean
}

function tree({
  diff,
  pendingTools,
  busyAny = false,
  onApprove = vi.fn(),
  withSwitch = false,
}: ReviewProps) {
  return (
    <I18nProvider initialLocale="en">
      {withSwitch ? <LocaleSwitch /> : null}
      <ToolReview diff={diff} pendingTools={pendingTools} busyAny={busyAny} onApprove={onApprove} />
    </I18nProvider>
  )
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

describe("tools review copy island (#165, #261)", () => {
  it("computes exact host seats for en/de review and removed variants, floor and cap", () => {
    // 20 pt per text-sm line over 18 heading / 18 body conservative columns,
    // plus 8 pt section gap-2, in the 236 pt narrowest copy column.
    expect(toolsReviewCopySeat(EN_TITLE, EN_BODY_REVIEW)).toBe(188)
    expect(toolsReviewCopySeat(EN_TITLE, EN_BODY_REMOVED)).toBe(128)
    expect(toolsReviewCopySeat(DE_TITLE, DE_BODY_REVIEW)).toBe(208)
    expect(toolsReviewCopySeat(DE_TITLE, DE_BODY_REMOVED)).toBe(148)
    // One heading line + gap-2 + one body line = the 48 pt floor.
    expect(toolsReviewCopySeat("x", "x")).toBe(48)
    expect(toolsReviewCopySeat("", "")).toBe(48)
    // 13 total lines = 268 pt; 14 total lines = 288 pt > 280 pt cap.
    expect(toolsReviewCopySeat("x", "y".repeat(18 * 12))).toBe(268)
    expect(toolsReviewCopySeat("x", "y".repeat(18 * 13))).toBeNull()
    expect(toolsReviewCopySeat("x".repeat(400), "y")).toBeNull()
  })

  it("passes strict localized props and keeps the section, heading id, diff groups and approvals", async () => {
    const user = userEvent.setup()
    const onApprove = vi.fn()
    render(tree({ diff: reviewDiff, pendingTools: [addedTool, changedTool], onApprove }))

    const section = screen.getByTestId("apps-tools-review")
    expect(section).toHaveAttribute("aria-labelledby")
    expect(section).toHaveClass("flex", "flex-col", "gap-2", "rounded-row", "border", "border-subtle", "bg-app", "px-3", "py-2")

    const heading = within(section).getByRole("heading", { name: EN_TITLE, level: 3 })
    expect(document.getElementById(section.getAttribute("aria-labelledby")!)).toBe(heading)
    expect(heading).toHaveClass("break-words", "text-sm", "font-semibold")
    const body = screen.getByText(EN_BODY_REVIEW)
    expect(body.tagName).toBe("P")
    expect(body).toHaveClass("break-words", "text-sm", "text-secondary")

    // Only the heading + body block sits inside the seated overlay.
    const copyBox = heading.parentElement as HTMLElement
    expect(copyBox).toHaveClass("relative", "flex", "flex-col", "gap-2")
    expect(copyBox.style.height).toBe("188px")
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(overlay?.querySelector('[data-rune-island="openchat-tools-review-copy"]'))
      .toHaveClass("h-full", "w-full")

    expect(harness.seen).toEqual([{
      instance: 1,
      island: "openchat-tools-review-copy",
      props: { headingText: EN_TITLE, bodyText: EN_BODY_REVIEW, seat: 188 },
    }])

    // Diff groups and approve buttons are outside the overlay and host-owned.
    expect(copyBox.contains(screen.getByText("Added"))).toBe(false)
    expect(copyBox.contains(screen.getByText("Changed"))).toBe(false)
    expect(copyBox.contains(screen.getByText("Removed"))).toBe(false)
    expect(within(section).getAllByTestId("apps-tools-diff-item")).toHaveLength(3)
    expect(within(section).getAllByTestId("apps-tools-pending")).toHaveLength(2)

    await user.click(screen.getByRole("button", { name: "Approve list_directory" }))
    expect(onApprove).toHaveBeenCalledWith({ tools: ["list_directory"] }, "approve:list_directory")
    await user.click(screen.getByRole("button", { name: "Approve all pending" }))
    expect(onApprove).toHaveBeenCalledWith({ all: true }, "approve-all:")
  })

  it("updates props on the SAME mounted island when the onlyRemoved variant changes", () => {
    const { rerender } = render(tree({ diff: reviewDiff, pendingTools: [addedTool, changedTool] }))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-tools-review-copy",
      props: { headingText: EN_TITLE, bodyText: EN_BODY_REVIEW, seat: 188 },
    })
    expect((screen.getByRole("heading", { name: EN_TITLE, level: 3 }).parentElement as HTMLElement)
      .style.height).toBe("188px")

    // A pure-removal refresh resolves onlyRemoved host-side into bodyText.
    rerender(tree({ diff: removedDiff, pendingTools: [] }))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByText(EN_BODY_REMOVED)).toBeVisible()
    expect((screen.getByRole("heading", { name: EN_TITLE, level: 3 }).parentElement as HTMLElement)
      .style.height).toBe("128px")
    expect(within(screen.getByTestId("apps-tools-review")).queryByRole("button", { name: "Approve all pending" }))
      .toBeNull()

    rerender(tree({ diff: reviewDiff, pendingTools: [addedTool, changedTool] }))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByText(EN_BODY_REVIEW)).toBeVisible()
    expect(harness.seen).toEqual([
      { instance: 1, island: "openchat-tools-review-copy", props: {
        headingText: EN_TITLE, bodyText: EN_BODY_REVIEW, seat: 188,
      } },
      { instance: 1, island: "openchat-tools-review-copy", props: {
        headingText: EN_TITLE, bodyText: EN_BODY_REMOVED, seat: 128,
      } },
      { instance: 1, island: "openchat-tools-review-copy", props: {
        headingText: EN_TITLE, bodyText: EN_BODY_REVIEW, seat: 188,
      } },
    ])
    expect(harness.seen.every((entry) =>
      Object.keys(entry.props).sort().join(",") === "bodyText,headingText,seat")).toBe(true)
  })

  it("updates localized props on the same island when the locale changes", async () => {
    const user = userEvent.setup()
    render(tree({ diff: reviewDiff, pendingTools: [addedTool], withSwitch: true }))

    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-tools-review-copy",
      props: { headingText: EN_TITLE, bodyText: EN_BODY_REVIEW, seat: 188 },
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-island", "openchat-tools-review-copy")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE_TITLE, level: 3 })).toBeVisible()
    expect(screen.getByText(DE_BODY_REVIEW)).toBeVisible()
    expect((screen.getByRole("heading", { name: DE_TITLE, level: 3 }).parentElement as HTMLElement)
      .style.height).toBe("208px")
    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-tools-review-copy",
      props: { headingText: DE_TITLE, bodyText: DE_BODY_REVIEW, seat: 208 },
    })
    expect(within(screen.getByTestId("apps-tools-review")).getByText("Hinzugefügt")).toBeVisible()
    expect(screen.getByRole("button", { name: "list_directory freigeben" })).toBeVisible()
  })

  it("keeps approval controls host-focused and disables them while busyAny", async () => {
    const user = userEvent.setup()
    const onApprove = vi.fn()
    const { rerender } = render(tree({ diff: reviewDiff, pendingTools: [addedTool, changedTool], onApprove, busyAny: true }))

    const approve = screen.getByRole("button", { name: "Approve list_directory" })
    const approveAll = screen.getByRole("button", { name: "Approve all pending" })
    expect(approve).toBeDisabled()
    expect(approveAll).toBeDisabled()
    expect(harness.seen).toHaveLength(1)

    rerender(tree({ diff: reviewDiff, pendingTools: [addedTool, changedTool], onApprove, busyAny: false }))
    expect(approve).toBeEnabled()
    expect(approveAll).toBeEnabled()
    await user.tab()
    expect(approve).toHaveFocus()
    await user.click(approve)
    expect(onApprove).toHaveBeenCalledWith({ tools: ["list_directory"] }, "approve:list_directory")
    expect(harness.seen).toHaveLength(1)
  })

  it("keeps DOM copy visible and omits the island when the conservative seat exceeds the cap", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(18 * 15)
    i18n.load({ en: { "apps.tools.reviewBody": oversized } })
    try {
      expect(toolsReviewCopySeat(EN_TITLE, oversized)).toBeNull()
      render(tree({ diff: reviewDiff, pendingTools: [addedTool] }))

      expect(screen.getByRole("heading", { name: EN_TITLE, level: 3 })).toBeVisible()
      expect(screen.getByText(oversized)).toBeVisible()
      expect(screen.getByTestId("apps-tools-review")).toBeVisible()
      expect(screen.getByRole("button", { name: "Approve list_directory" })).toBeVisible()
      expect((screen.getByRole("heading", { name: EN_TITLE, level: 3 }).parentElement as HTMLElement)
        .style.height).toBe("")
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(harness.seen).toEqual([])
    } finally {
      i18n.load({ en: { "apps.tools.reviewBody": EN_BODY_REVIEW } })
    }
  })
})
