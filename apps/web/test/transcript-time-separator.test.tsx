import type { Message, MessageStatus, Role } from "@openchat/contracts"
import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { Transcript } from "../src/chat/Transcript"
import {
  TIME_SEPARATOR_THRESHOLD_MS,
  formatTimeSeparator,
  timeSeparatorIndexes,
} from "../src/chat/TimeSeparator"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: stand in for the island host and record what it is given,
// so a missing separator or a locale regression is caught here. The Rune side
// reads these props in `apps/web-rune/src/time_separator.rs`.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

/** The separator seats only: every message also mounts its action row. */
function separators() {
  return seen.filter((entry) => entry.island === "openchat-time-separator")
}

const BASE = Date.UTC(2026, 11, 22, 9, 0, 0)

function message(
  id: string,
  created: number,
  role: Role = "user",
  status: MessageStatus = "complete",
): Message {
  return {
    id,
    sessionID: "ses_1",
    role,
    parts: [{ type: "text", id: `part_${id}`, text: `message ${id}` }],
    created,
    status,
  }
}

function renderTranscript(messages: Message[], locale: "en" | "de" = "en") {
  seen.length = 0
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        <Transcript
          messages={messages}
          loading={false}
          failed={false}
          onRetry={() => undefined}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("time separator grouping (pure)", () => {
  it("marks a new group after more than the threshold", () => {
    const messages = [
      message("m1", BASE),
      message("m2", BASE + 1_000, "assistant"),
      message("m3", BASE + TIME_SEPARATOR_THRESHOLD_MS + 2_000),
    ]
    expect(timeSeparatorIndexes(messages)).toEqual([2])
  })

  it("keeps groups closer than the threshold together", () => {
    const messages = [
      message("m1", BASE),
      message("m2", BASE + TIME_SEPARATOR_THRESHOLD_MS),
    ]
    expect(timeSeparatorIndexes(messages)).toEqual([])
  })

  it("never splits one run, however long its answer streams", () => {
    const messages = [
      message("m1", BASE),
      message("m2", BASE + 20 * 60_000, "assistant", "streaming"),
      message("m3", BASE + 40 * 60_000, "assistant"),
    ]
    expect(timeSeparatorIndexes(messages)).toEqual([])
  })

  it("skips a pair adjacent to a streaming message", () => {
    const messages = [
      message("m1", BASE, "assistant", "streaming"),
      message("m2", BASE + 20 * 60_000),
    ]
    expect(timeSeparatorIndexes(messages)).toEqual([])
  })

  it("does not treat a long tool run as idle time", () => {
    const run = message("m2", BASE, "assistant")
    run.parts.push({
      type: "tool",
      id: "part_tool",
      callID: "call_1",
      name: "shell",
      status: "success",
      startedAt: BASE,
      endedAt: BASE + 20 * 60_000,
    })
    const messages = [message("m1", BASE), run, message("m3", BASE + 21 * 60_000)]
    expect(timeSeparatorIndexes(messages)).toEqual([])
  })

  it("treats an unknown timestamp as no gap", () => {
    const messages = [message("m1", 0), message("m2", BASE + 20 * 60_000)]
    expect(timeSeparatorIndexes(messages)).toEqual([])
  })

  it("formats through Intl with the active locale", () => {
    const now = BASE + 60_000
    expect(formatTimeSeparator(BASE, "en", now)).toBe(
      new Intl.DateTimeFormat("en", { timeStyle: "short" }).format(BASE),
    )
    expect(formatTimeSeparator(BASE, "de", now)).toBe(
      new Intl.DateTimeFormat("de", { timeStyle: "short" }).format(BASE),
    )
    // Another day adds the date, still through the same Intl formatter.
    const later = BASE + 3 * 24 * 60 * 60_000
    expect(formatTimeSeparator(later, "de", now)).toBe(
      new Intl.DateTimeFormat("de", { dateStyle: "medium", timeStyle: "short" }).format(later),
    )
  })
})

describe("transcript time separators", () => {
  it("renders one separator across a long gap and none inside a run", () => {
    renderTranscript([
      message("m1", BASE),
      message("m2", BASE + 1_000, "assistant"),
      message("m3", BASE + 12 * 60_000),
      message("m4", BASE + 12 * 60_000 + 1_000, "assistant"),
    ])

    // The separator is a Rune island (#165): jsdom has no wasm, so assert the
    // island seat. Its named group and the formatted time are covered by the
    // Rust tests; the grouping above by `timeSeparatorIndexes`.
    expect(separators()).toHaveLength(1)
    // The component formats with Date.now() as "now"; the pure formatter is
    // asserted separately above, so compare against it rather than Intl again.
    expect(separators()[0]?.props.when).toBe(formatTimeSeparator(BASE + 12 * 60_000, "en"))
  })

  it("renders no separator for a short exchange or a streaming answer", () => {
    const { rerender } = renderTranscript([
      message("m1", BASE),
      message("m2", BASE + 2 * 60_000, "assistant"),
    ])
    expect(separators()).toHaveLength(0)
    expect(document.querySelector('[data-rune-island="openchat-time-separator"]')).toBeNull()

    rerender(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <Transcript
            messages={[
              message("m1", BASE),
              message("m2", BASE + 20 * 60_000, "assistant", "streaming"),
            ]}
            loading={false}
            failed={false}
            onRetry={() => undefined}
          />
        </I18nProvider>
      </ThemeProvider>,
    )
    expect(separators()).toHaveLength(0)
  })

  it("formats the separator through the German locale", () => {
    renderTranscript(
      [message("m1", BASE), message("m2", BASE + 12 * 60_000)],
      "de",
    )
    // The host formats through the active locale before handing the string to
    // the island; the German catalogue name is covered by the Rune i18n tests.
    const at = BASE + 12 * 60_000
    expect(separators()).toHaveLength(1)
    expect(separators()[0]?.props.when).toBe(formatTimeSeparator(at, "de"))
  })
})
