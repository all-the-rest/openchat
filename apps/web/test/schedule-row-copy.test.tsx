import type { Schedule } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import {
  SCHEDULE_ROW_COPY_MAX_SEAT,
  SCHEDULE_ROW_COPY_MIN_SEAT,
  ScheduleList,
  scheduleRowCopySeat,
} from "../src/tasks/ScheduleList"
import { formatWhen } from "../src/tasks/format"
import { schedule, session } from "./tasks-fixtures"

// jsdom has no wasm: capture the strict island contract while the host's
// fallback spans, testids, aria and interactive controls stay in the DOM.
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

const mocks = vi.hoisted(() => ({
  pauseSchedule: vi.fn(async (_id: string) => {}),
  resumeSchedule: vi.fn(async (_id: string) => {}),
  deleteSchedule: vi.fn(async (_id: string) => {}),
}))
vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {},
}))

const EN_COPY = {
  titleText: "Weekly summary",
  promptText: "Prompt: Summarise the notes",
  metaLines: ["Next run: 20 Nov 2026, 09:30", "Ends: 20 Nov 2026, 09:30", "1 run"],
  errorText: null,
  errorKeptText: null,
  noSessionText: null,
}

const DE_COPY = {
  titleText: "Wöchentliche Zusammenfassung",
  promptText: "Prompt: Notizen zusammenfassen",
  metaLines: [
    "Nächster Lauf: 20. Nov. 2026, 09:30",
    "Endet: 20. Nov. 2026, 09:30",
    "1 Lauf",
  ],
  errorText: "Letzter Lauf fehlgeschlagen: Der Host hat nicht geantwortet.",
  errorKeptText: "Der fehlgeschlagene Lauf behält seinen Fehler oben.",
  noSessionText: "Kein Chat verknüpft",
}

/** Controlled host harness: API mutations update the server snapshot that
 * `onChanged` reloads, so the focus settle can be exercised end-to-end. */
let liveRows: Schedule[] = []
function Harness({ initial, locale }: { initial: readonly Schedule[]; locale: "en" | "de" }) {
  const [rows, setRows] = useState<Schedule[]>(() => [...initial])
  return (
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={["/tasks"]}>
        <ScheduleList
          sessions={[session]}
          schedules={rows}
          stale={false}
          onChanged={async () => setRows([...liveRows])}
        />
      </MemoryRouter>
    </I18nProvider>
  )
}

function renderList(rows: readonly Schedule[], locale: "en" | "de" = "en") {
  liveRows = [...rows]
  return render(<Harness initial={rows} locale={locale} />)
}

beforeEach(() => {
  seen.length = 0
  for (const fn of Object.values(mocks)) fn.mockReset()
  mocks.pauseSchedule.mockImplementation(async (id: string) => {
    liveRows = liveRows.map((row) => row.id === id ? { ...row, status: "paused" } : row)
  })
  mocks.resumeSchedule.mockImplementation(async (id: string) => {
    liveRows = liveRows.map((row) => row.id === id ? { ...row, status: "active" } : row)
  })
  mocks.deleteSchedule.mockImplementation(async (id: string) => {
    liveRows = liveRows.filter((row) => row.id !== id)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("openchat-schedule-row-copy host contract (#165, #261)", () => {
  it("mirrors the Rust seat formula, including empty and long user schedule names", () => {
    expect(scheduleRowCopySeat(EN_COPY)).toBe(153)
    expect(scheduleRowCopySeat(DE_COPY)).toBe(354)
    expect(scheduleRowCopySeat({
      ...EN_COPY,
      titleText: "",
      promptText: "Prompt: x",
      metaLines: [],
    })).toBe(SCHEDULE_ROW_COPY_MIN_SEAT)
    const long = scheduleRowCopySeat({ ...EN_COPY, titleText: "S".repeat(400) })
    expect(long).toBeGreaterThan(200)
    expect(long).toBeLessThanOrEqual(SCHEDULE_ROW_COPY_MAX_SEAT)
    expect(scheduleRowCopySeat({ ...EN_COPY, titleText: "S".repeat(20_000) }))
      .toBe(SCHEDULE_ROW_COPY_MAX_SEAT)
  })

  it("passes strict per-row props and keeps fallback text, testids, link and buttons host-side", () => {
    const when = formatWhen(schedule.nextRunAt, "en")
    renderList([schedule])

    const row = screen.getByTestId("tasks-schedule")
    const status = within(row).getByTestId("tasks-schedule-status")
    const prompt = within(row).getByTestId("tasks-schedule-prompt")
    const link = within(row).getByTestId("tasks-schedule-session")
    const copyBox = status.parentElement!.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--schedule-row-copy-seat)]")
    expect(copyBox.getAttribute("style")).toContain("--schedule-row-copy-seat: 153px")

    // Host fallback text survives under the opaque canvas for AT and tests.
    expect(within(copyBox).getByText("Weekly summary")).toBeVisible()
    expect(status).toHaveTextContent("Active")
    expect(prompt).toHaveTextContent("Prompt: Summarise the notes")
    expect(within(row).getByText(`Next run: ${when}`)).toBeVisible()
    expect(within(row).getByText(`Ends: ${when}`)).toBeVisible()
    expect(within(row).getByText("1 run")).toBeVisible()
    expect(link).toHaveAttribute("href", "/c/ses_1")
    expect(within(row).getByText("Session: Notes")).toBe(link)

    // Overlay covers only the text block; the link, run toggle and buttons are
    // siblings outside its geometry.
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--schedule-row-copy-seat)]")
    expect(overlay!.contains(link)).toBe(false)
    expect(overlay!.contains(within(row).getByTestId("tasks-runs-toggle"))).toBe(false)
    expect(overlay!.contains(within(row).getByTestId("tasks-pause"))).toBe(false)
    expect(overlay!.contains(within(row).getByTestId("tasks-delete"))).toBe(false)
    expect(overlay?.querySelector('[data-rune-island="openchat-schedule-row-copy"]'))
      .toHaveClass("h-[var(--schedule-row-copy-seat)]", "w-full")

    expect(seen).toEqual([{
      island: "openchat-schedule-row-copy",
      className: "h-[var(--schedule-row-copy-seat)] w-full",
      props: {
        ...EN_COPY,
        metaLines: [`Next run: ${when}`, `Ends: ${when}`, "1 run"],
        statusText: "Active",
        seat: 153,
      },
    }])
  })

  it("passes one island per row with localized German trigger, timezone, error and no-session text", () => {
    const fullRow: Schedule = {
      ...schedule,
      id: "sch_de",
      title: DE_COPY.titleText,
      prompt: "Notizen zusammenfassen",
      status: "paused",
      triggerKind: "cron",
      triggerDetail: "0 9 * * 1",
      timezone: "Europe/Berlin",
      lastRunAt: Date.parse("2026-11-19T09:30:00Z"),
      runCount: 5,
      lastError: "Der Host hat nicht geantwortet.",
      sessionID: "",
    }
    renderList([{ ...schedule }, fullRow], "de")
    const rows = screen.getAllByTestId("tasks-schedule")
    expect(rows).toHaveLength(2)
    expect(seen).toHaveLength(2)
    expect(seen[0]?.island).toBe("openchat-schedule-row-copy")
    expect(seen[1]?.island).toBe("openchat-schedule-row-copy")

    const second = rows[1] as HTMLElement
    expect(within(second).getByTestId("tasks-schedule-status")).toHaveTextContent("Pausiert")
    expect(within(second).getByTestId("tasks-schedule-trigger")).toHaveTextContent("Cron: 0 9 * * 1")
    expect(within(second).getByTestId("tasks-schedule-timezone")).toHaveTextContent("Zeitzone: Europe/Berlin")
    expect(within(second).queryByTestId("tasks-schedule-session")).toBeNull()
    expect(within(second).getByText("Kein Chat verknüpft")).toBeVisible()
    expect(within(second).getByText(/Letzter Lauf fehlgeschlagen:/)).toBeVisible()
    expect(within(second).getByText("Der fehlgeschlagene Lauf behält seinen Fehler oben.")).toBeVisible()

    const props = seen[1]?.props
    expect(Object.keys(props ?? {}).sort()).toEqual([
      "errorKeptText", "errorText", "metaLines", "noSessionText",
      "promptText", "seat", "statusText", "titleText",
    ])
    expect(props).toMatchObject({
      titleText: DE_COPY.titleText,
      statusText: "Pausiert",
      promptText: "Prompt: Notizen zusammenfassen",
      errorText: DE_COPY.errorText,
      errorKeptText: DE_COPY.errorKeptText,
      noSessionText: DE_COPY.noSessionText,
    })
    expect(props?.metaLines).toEqual([
      "Cron: 0 9 * * 1",
      "Zeitzone: Europe/Berlin",
      `Endet: ${formatWhen(fullRow.endsAt, "de")}`,
      "5 Läufe",
      `Letzter Lauf: ${formatWhen(fullRow.lastRunAt, "de")}`,
    ])
    expect(props?.seat).toBe(scheduleRowCopySeat({
      titleText: DE_COPY.titleText,
      promptText: "Prompt: Notizen zusammenfassen",
      metaLines: props?.metaLines as string[],
      errorText: DE_COPY.errorText,
      errorKeptText: DE_COPY.errorKeptText,
      noSessionText: DE_COPY.noSessionText,
    }))
  })

  it("grows the seat for arbitrary-length user schedule names while keeping host break-words", () => {
    const longTitle = "Quarterly infrastructure and deployment review notes for the whole platform"
    renderList([{ ...schedule, title: longTitle }])
    const title = screen.getByText(longTitle)
    expect(title).toHaveClass("min-w-0", "break-words")
    const props = seen[0]?.props
    expect(props?.titleText).toBe(longTitle)
    expect(props?.seat).toBe(scheduleRowCopySeat({
      titleText: longTitle,
      promptText: String(props?.promptText),
      metaLines: props?.metaLines as string[],
      errorText: null,
      errorKeptText: null,
      noSessionText: null,
    }))
    expect(props?.seat).toBeGreaterThan(85)
    expect(screen.getByTestId("tasks-schedule-status").parentElement!.parentElement!.getAttribute("style"))
      .toContain(`--schedule-row-copy-seat: ${props?.seat}px`)
  })

  it("seats individually wrapping metadata rows and gives host spans matching wrap rules", () => {
    const splitMetaCopy = {
      ...EN_COPY,
      titleText: "Short",
      promptText: "Prompt: x",
      metaLines: ["W".repeat(18), "W".repeat(18)],
    }
    expect(scheduleRowCopySeat(splitMetaCopy)).toBe(82)

    const longUnbroken = "W".repeat(70)
    const row = {
      ...schedule,
      title: "Short",
      prompt: "x",
      triggerKind: "event" as const,
      triggerDetail: longUnbroken,
      timezone: longUnbroken,
      nextRunAt: undefined,
      endsAt: undefined,
      lastError: longUnbroken,
      sessionID: "",
    }
    renderList([row])

    const hostRow = screen.getByTestId("tasks-schedule")
    const copyBox = within(hostRow).getByTestId("tasks-schedule-status").parentElement!.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--schedule-row-copy-seat)]")
    expect(within(hostRow).getByTestId("tasks-schedule-trigger"))
      .toHaveClass("min-w-0", "break-words")
    expect(within(hostRow).getByTestId("tasks-schedule-timezone"))
      .toHaveClass("min-w-0", "break-words")
    expect(within(hostRow).getByTestId("tasks-schedule-prompt"))
      .toHaveClass("min-w-0", "break-words")
    expect(hostRow.querySelector(".text-error"))
      .toHaveClass("min-w-0", "break-words")
    expect(within(hostRow).getByText(/failed run keeps its error/))
      .toHaveClass("min-w-0", "break-words")
    expect(within(hostRow).getByText(/No session link/))
      .toHaveClass("min-w-0", "break-words")

    const props = seen[0]?.props
    expect(props?.seat).toBe(scheduleRowCopySeat({
      titleText: "Short",
      promptText: String(props?.promptText),
      metaLines: props?.metaLines as string[],
      errorText: String(props?.errorText),
      errorKeptText: String(props?.errorKeptText),
      noSessionText: String(props?.noSessionText),
    }))
    expect(Number(props?.seat)).toBeGreaterThan(82)
    expect(copyBox.getAttribute("style")).toContain(`--schedule-row-copy-seat: ${props?.seat}px`)
  })

  it("keeps the delete-confirm flow, focus settle and busy states untouched", async () => {
    const user = userEvent.setup()
    renderList([{ ...schedule }, { ...schedule, id: "sch_2", title: "Second schedule" }])
    const rows = screen.getAllByTestId("tasks-schedule")
    const first = rows[0] as HTMLElement
    const second = rows[1] as HTMLElement

    await user.click(within(first).getByTestId("tasks-pause"))
    await waitFor(() => expect(mocks.pauseSchedule).toHaveBeenCalledWith("sch_1"))
    await waitFor(() => expect(within(first).getByTestId("tasks-resume")).toHaveFocus())

    await user.click(within(first).getByTestId("tasks-delete"))
    const cancel = within(first).getByTestId("tasks-delete-cancel")
    expect(within(first).getByText(/Deleting removes this schedule for good/))
      .toHaveAttribute("data-testid", "tasks-delete-note")
    await waitFor(() => expect(cancel).toHaveFocus())
    await user.click(cancel)
    await waitFor(() => expect(within(first).getByTestId("tasks-delete")).toHaveFocus())

    await user.click(within(first).getByTestId("tasks-delete"))
    await user.click(within(first).getByTestId("tasks-delete-confirm"))
    await waitFor(() => expect(mocks.deleteSchedule).toHaveBeenCalledWith("sch_1"))
    expect(screen.queryAllByTestId("tasks-schedule")).toHaveLength(1)
    await waitFor(() => expect(within(second).getByTestId("tasks-delete")).toHaveFocus())

    // A failed action settles focus back on the action button in its row.
    mocks.pauseSchedule.mockRejectedValueOnce(new Error("boom"))
    await user.click(within(second).getByTestId("tasks-pause"))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The action failed."))
    await waitFor(() => expect(within(second).getByTestId("tasks-pause")).toHaveFocus())
  })

  it("disables host action buttons while busy without adding island tab stops", async () => {
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    mocks.pauseSchedule.mockImplementationOnce(async (id: string) => {
      liveRows = liveRows.map((row) => row.id === id ? { ...row, status: "paused" } : row)
      await hold
    })
    renderList([schedule])
    const row = screen.getByTestId("tasks-schedule")
    fireEvent.click(within(row).getByTestId("tasks-pause"))
    expect(within(row).getByTestId("tasks-pause")).toBeDisabled()
    expect(within(row).getByTestId("tasks-delete")).toBeDisabled()
    expect(screen.getByTestId("tasks-create-notice")).toHaveFocus()
    expect(seen).toHaveLength(1)
    expect(seen[0]?.props.statusText).toBe("Active")
    release()
    await waitFor(() => expect(within(row).getByTestId("tasks-resume")).toHaveFocus())
    expect(seen.at(-1)?.props.statusText).toBe("Paused")
  })
})
