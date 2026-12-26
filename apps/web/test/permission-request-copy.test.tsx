import type { PermissionRequest } from "@openchat/contracts"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PermissionCard, PERMISSION_REQUEST_COPY_MAX_SEAT, PERMISSION_REQUEST_COPY_MIN_SEAT, permissionRequestCopySeat } from "../src/chat/PermissionCard"
import type { PermissionValue } from "../src/chat/permissions"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: capture the strict island contract while the host's
// fallback paragraphs, testids, aria and interactive controls stay in the DOM.
const seen = vi.hoisted(() => [] as Array<{
  island: string
  props: Record<string, unknown>
  className?: string
}>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const last = seen[seen.length - 1]
    const json = JSON.stringify(props)
    if (!last || last.island !== island || JSON.stringify(last.props) !== json) {
      seen.push({ island, props, className })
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

const REQUEST: PermissionRequest = {
  id: "per_1",
  sessionID: "ses_1",
  tool: "bash",
  action: "Run pnpm test",
  resources: ["pnpm test"],
}

const EN = {
  titleText: "Permission required",
  toolText: "bash requests:",
  actionText: "Run pnpm test",
  resourcesText: "Resources: pnpm test",
}

const DE = {
  titleText: "Berechtigung erforderlich",
  toolText: "bash möchte:",
  actionText: "Run pnpm test",
  resourcesText: "Ressourcen: pnpm test",
}

function cardValue(
  requests: PermissionRequest[] = [REQUEST],
  extra: Partial<PermissionValue> = {},
): PermissionValue {
  return {
    requests,
    pending: requests.length > 0,
    busy: false,
    failure: false,
    reply: vi.fn(async () => true),
    ...extra,
  }
}

function renderCard(value: PermissionValue, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <PermissionCard value={value} />
    </I18nProvider>,
  )
}

function copyIslands() {
  return seen.filter((entry) => entry.island === "openchat-permission-request-copy")
}

beforeEach(() => {
  seen.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("openchat-permission-request-copy host contract (#165, #261)", () => {
  it("mirrors the Rust seat formula with hand-computed en/de and boundary values", () => {
    // en: 1 + 1 + 1 text-sm lines + 1 text-xs line -> 20*3 + 4 + (4 + 17) = 85.
    expect(permissionRequestCopySeat(EN)).toBe(85)
    // de: title 25 chars -> 2 lines, others 1 -> 20*4 + 4 + (4 + 17) = 105.
    expect(permissionRequestCopySeat(DE)).toBe(105)
    // No resources: 20*3 + 4 = 64, floored at 68 pt.
    expect(permissionRequestCopySeat({ ...EN, resourcesText: null })).toBe(
      PERMISSION_REQUEST_COPY_MIN_SEAT,
    )
    // 300 unbroken chars -> 15 lines: 20*(1 + 1 + 15) + 4 = 344 pt.
    expect(permissionRequestCopySeat({ ...EN, actionText: "X".repeat(300), resourcesText: null }))
      .toBe(344)
    // Above the cap the host returns null instead of clipping.
    expect(permissionRequestCopySeat({ ...EN, actionText: "X".repeat(20_000) })).toBeNull()
    expect(permissionRequestCopySeat({ ...EN, actionText: "X".repeat(4000) })).toBeNull()
    // Unicode code points (not UTF-16 code units) drive conservative columns.
    expect(permissionRequestCopySeat({ ...EN, actionText: "🙂".repeat(40), resourcesText: null }))
      .toBe(20 * (1 + 1 + 2) + 4)
    expect(PERMISSION_REQUEST_COPY_MAX_SEAT).toBe(400)
  })

  it("passes strict five-field props and one island per request without ids or events", () => {
    renderCard(cardValue())
    expect(copyIslands()).toEqual([{
      island: "openchat-permission-request-copy",
      className: "h-[var(--permission-request-copy-seat)] w-full",
      props: { ...EN, seat: 85 },
    }])
    expect(Object.keys(copyIslands()[0]?.props ?? {}).sort()).toEqual([
      "actionText", "resourcesText", "seat", "titleText", "toolText",
    ])
    expect(screen.getAllByTestId("rune-surface").map((el) => el.getAttribute("data-rune-island")))
      .toEqual(["openchat-permission-request-copy", "openchat-standing-rule-text"])

    const second: PermissionRequest = {
      ...REQUEST, id: "per_2", tool: "code", action: "Read a file", resources: [],
    }
    cleanup()
    seen.length = 0
    renderCard(cardValue([REQUEST, second]))
    expect(screen.getAllByTestId("permission-request")).toHaveLength(2)
    expect(copyIslands()).toHaveLength(2)
    expect(copyIslands()[0]?.props).toEqual({ ...EN, seat: 85 })
    expect(copyIslands()[1]?.props).toEqual({
      titleText: "Permission required",
      toolText: "code requests:",
      actionText: "Read a file",
      resourcesText: null,
      seat: PERMISSION_REQUEST_COPY_MIN_SEAT,
    })
  })

  it("passes host-resolved German strings with the exact German seat", () => {
    renderCard(cardValue(), "de")
    expect(copyIslands()).toEqual([{
      island: "openchat-permission-request-copy",
      className: "h-[var(--permission-request-copy-seat)] w-full",
      props: { ...DE, seat: 105 },
    }])
    expect(screen.getByText(DE.titleText)).toBeVisible()
    expect(screen.getByText(DE.toolText)).toBeVisible()
    expect(screen.getByText(DE.resourcesText)).toBeVisible()
  })

  it("keeps fallback ids, aria targets, overlay geometry and controls outside the canvas", () => {
    renderCard(
      cardValue([REQUEST, { ...REQUEST, id: "per_2", tool: "code", resources: [] }], {
        failure: true,
      }),
    )
    const card = screen.getByTestId("permission-card")
    const first = screen.getAllByTestId("permission-request")[0] as HTMLElement
    const second = screen.getAllByTestId("permission-request")[1] as HTMLElement

    const labelID = card.getAttribute("aria-labelledby")
    const described = (card.getAttribute("aria-describedby") ?? "").split(" ")
    expect(card).toHaveAttribute("role", "alertdialog")
    expect(labelID).toBeTruthy()
    expect(described.length).toBeGreaterThan(1)
    expect(within(first).getByText(EN.titleText)).toHaveAttribute("id", labelID!)
    expect(within(first).getByText(EN.actionText)).toHaveAttribute("id", described[0]!)
    // The caveat standing-rule note of the second request is named in the description.
    const secondRule = within(second).getByTestId("permission-standing-rule")
    expect(described).toContain(secondRule.id)

    const copyBox = within(first).getByText(EN.titleText).parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--permission-request-copy-seat)]")
    expect(copyBox.getAttribute("style")).toContain("--permission-request-copy-seat: 85px")
    expect(within(first).getByText(EN.titleText)).toHaveClass("break-words", "font-semibold")
    expect(within(first).getByText(EN.toolText)).toHaveClass("mt-1", "break-words")
    expect(within(first).getByText(EN.actionText)).toHaveClass("break-words")
    expect(within(first).getByText(EN.resourcesText)).toHaveClass("mt-1", "break-words", "text-xs", "text-muted")

    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--permission-request-copy-seat)]")
    const controls = within(first).getByTestId("permission-allow-once").parentElement!.parentElement!
    expect(controls).toHaveClass("mt-2")
    for (const testId of ["permission-allow-once", "permission-allow-always", "permission-deny", "permission-standing-rule"]) {
      expect(overlay!.contains(within(first).getByTestId(testId))).toBe(false)
    }
    expect(overlay!.contains(within(first).getByRole("alert"))).toBe(false)
    expect(overlay!.contains(screen.getByText("Answer this request before sending another message.")))
      .toBe(false)
  })

  it("omits the island above the cap and keeps visible break-words DOM copy", () => {
    const action = "X".repeat(20_000)
    const long: PermissionRequest = { ...REQUEST, action }
    renderCard(cardValue([long]))
    expect(copyIslands()).toHaveLength(0)
    expect(screen.queryAllByTestId("rune-surface").map((el) => el.getAttribute("data-rune-island")))
      .toEqual(["openchat-standing-rule-text"])
    const paragraph = screen.getByText(action)
    expect(paragraph).toHaveClass("break-words")
    expect(paragraph).toHaveAttribute("id", screen.getByTestId("permission-card").getAttribute("aria-describedby")!.split(" ")[0]!)
    expect(paragraph.parentElement?.getAttribute("style")).toBeNull()
    expect(screen.getByTestId("permission-allow-once")).toBeInTheDocument()
  })

  it("keeps focus-on-open, tab order, decide/reply and discard on settle untouched", async () => {
    const user = userEvent.setup()
    const reply = vi.fn(async () => true)
    renderCard(cardValue([REQUEST], { reply }))
    await waitFor(() => expect(screen.getByTestId("permission-card")).toHaveFocus())

    await user.tab()
    expect(screen.getByTestId("permission-allow-once")).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId("permission-allow-always")).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId("permission-deny")).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(reply).toHaveBeenCalledWith("per_1", "deny")
  })

  it("disables decisions while busy and shows the failure alert host-side", () => {
    renderCard(cardValue([REQUEST], { busy: true, failure: true }))
    expect(screen.getByTestId("permission-allow-once")).toBeDisabled()
    expect(screen.getByTestId("permission-allow-always")).toBeDisabled()
    expect(screen.getByTestId("permission-deny")).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent("The reply could not be sent. Try again.")
    expect(screen.getByText("Answer this request before sending another message.")).toBeVisible()
    expect(copyIslands()).toHaveLength(1)
  })

  it("restores focus to the tracked pre-open control after the request settles", async () => {
    const user = userEvent.setup()
    let release!: () => void
    function Harness() {
      const [requests, setRequests] = useState<PermissionRequest[]>([])
      const reply = vi.fn(async () => {
        await new Promise<void>((resolve) => { release = resolve })
        setRequests([])
        return true
      })
      return (
        <I18nProvider initialLocale="en">
          <button type="button" data-testid="trigger" onClick={() => setRequests([REQUEST])}>
            Ask
          </button>
          <PermissionCard value={cardValue(requests, { reply })} />
        </I18nProvider>
      )
    }
    render(<Harness />)
    const trigger = screen.getByTestId("trigger")
    await user.click(trigger)
    await waitFor(() => expect(screen.getByTestId("permission-card")).toHaveFocus())
    expect(copyIslands()).toHaveLength(1)

    await user.click(screen.getByTestId("permission-deny"))
    await act(async () => release())
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(screen.queryByTestId("permission-card")).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
  })
})
