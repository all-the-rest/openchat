import type { Message, MessageStatus, Role } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { Transcript } from "../src/chat/Transcript"
import {
  TIME_SEPARATOR_THRESHOLD_MS,
  formatTimeSeparator,
  timeSeparatorIndexes,
} from "../src/chat/TimeSeparator"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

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

    const separators = screen.getAllByTestId("transcript-time-separator")
    expect(separators).toHaveLength(1)
    expect(separators[0]).toHaveAttribute("role", "separator")
    expect(separators[0]).toHaveAccessibleName("Messages after a time gap")
    expect(separators[0]?.querySelector("time")).toHaveAttribute(
      "dateTime",
      new Date(BASE + 12 * 60_000).toISOString(),
    )
  })

  it("renders no separator for a short exchange or a streaming answer", () => {
    const { rerender } = renderTranscript([
      message("m1", BASE),
      message("m2", BASE + 2 * 60_000, "assistant"),
    ])
    expect(screen.queryByTestId("transcript-time-separator")).toBeNull()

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
    expect(screen.queryByTestId("transcript-time-separator")).toBeNull()
  })

  it("uses the German catalogue for the separator's accessible name", () => {
    renderTranscript(
      [message("m1", BASE), message("m2", BASE + 12 * 60_000)],
      "de",
    )
    expect(screen.getByTestId("transcript-time-separator")).toHaveAccessibleName(
      "Nachrichten nach einer zeitlichen Pause",
    )
  })
})
