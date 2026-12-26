import type { Message } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { Transcript } from "../src/chat/Transcript"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

/** What each Rune island seat was last given, and its change handler. */
const rune = vi.hoisted(() => ({
  seen: [] as Array<{
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
    className?: string
  }>,
}))

const clipboard = vi.hoisted(() => ({ copyText: vi.fn() }))

// jsdom has no wasm: stand in for the island host and record what it is given.
// The Rune side reads these props in `apps/web-rune/src/message_actions.rs`;
// its rendering is covered by the Rust tests, the browser mirror by the e2e specs.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    onChange,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
    className?: string
  }) => {
    rune.seen.push({ island, props, onChange, className })
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

vi.mock("../src/lib/clipboard", () => ({ copyText: clipboard.copyText }))

function message(id: string, status: Message["status"] = "complete", text = `message ${id}`): Message {
  return {
    id,
    sessionID: "ses_1",
    role: "assistant",
    parts: [{ type: "text", id: `part_${id}`, text }],
    created: 1,
    status,
  }
}

interface ActionsProps {
  align: string
  actions: Array<{ id: string; label: string }>
  branchCountText: string | null
  copiedText: string
}

function actionRows() {
  return rune.seen
    .filter((entry) => entry.island === "openchat-message-actions")
    .map((entry) => ({
      props: entry.props as unknown as ActionsProps,
      onChange: entry.onChange,
      className: entry.className,
    }))
}

function lastActionRow() {
  const row = actionRows().at(-1)
  expect(row).toBeDefined()
  return row!
}

function renderTranscript(
  messages: Message[],
  actions: { onContinue?: () => void; onRetryLast?: () => void } = {},
) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <Transcript
          messages={messages}
          loading={false}
          failed={false}
          onRetry={() => undefined}
          onContinue={actions.onContinue}
          onRetryLast={actions.onRetryLast}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  rune.seen.length = 0
  clipboard.copyText.mockReset()
})

describe("message action row", () => {
  it("copies the message text through the island intent", async () => {
    clipboard.copyText.mockResolvedValue(true)
    renderTranscript([message("m1", "complete", "copy me")])

    const row = lastActionRow()
    expect(row.props.actions).toEqual([{ id: "copy", label: "Copy message" }])
    expect(row.props.align).toBe("start")
    expect(row.props.copiedText).toBe("")
    expect(row.className).toBe("h-6 w-full")

    await act(async () => row.onChange?.({ action: "copy", payload: {} }))

    expect(clipboard.copyText).toHaveBeenCalledWith("copy me")
    await waitFor(() =>
      expect(lastActionRow().props.copiedText).toBe("Copied to clipboard"),
    )
  })

  it("keeps the copied announcement silent when the clipboard rejects", async () => {
    clipboard.copyText.mockResolvedValue(false)
    renderTranscript([message("m1", "complete", "copy me")])

    await act(async () => lastActionRow().onChange?.({ action: "copy", payload: {} }))

    expect(clipboard.copyText).toHaveBeenCalledWith("copy me")
    expect(lastActionRow().props.copiedText).toBe("")
  })

  it("clears the copied announcement after two seconds", async () => {
    vi.useFakeTimers()
    try {
      clipboard.copyText.mockResolvedValue(true)
      renderTranscript([message("m1", "complete", "copy me")])

      await act(async () => lastActionRow().onChange?.({ action: "copy", payload: {} }))
      expect(lastActionRow().props.copiedText).toBe("Copied to clipboard")

      act(() => vi.advanceTimersByTime(2000))
      expect(lastActionRow().props.copiedText).toBe("")
    } finally {
      vi.useRealTimers()
    }
  })

  it("offers Continue and Retry under a stopped assistant message", () => {
    const onContinue = vi.fn()
    const onRetryLast = vi.fn()
    renderTranscript([message("m1", "stopped", "half an answer")], { onContinue, onRetryLast })

    const row = lastActionRow()
    expect(row.props.actions).toEqual([
      { id: "copy", label: "Copy message" },
      { id: "continue", label: "Continue" },
      { id: "retry", label: "Retry" },
    ])

    act(() => row.onChange?.({ action: "continue", payload: {} }))
    act(() => row.onChange?.({ action: "retry", payload: {} }))

    expect(onContinue).toHaveBeenCalledTimes(1)
    expect(onRetryLast).toHaveBeenCalledTimes(1)
  })

  it("hides Continue and Retry while the last assistant message streams", () => {
    renderTranscript([message("m1", "streaming", "still going")], {
      onContinue: vi.fn(),
      onRetryLast: vi.fn(),
    })

    expect(lastActionRow().props.actions).toEqual([{ id: "copy", label: "Copy message" }])
  })

  it("trails the actions of a user message", () => {
    const prompt: Message = {
      id: "msg_u",
      sessionID: "ses_1",
      role: "user",
      parts: [{ type: "text", id: "part_u", text: "hello" }],
      created: 1,
      status: "complete",
    }
    renderTranscript([prompt])

    expect(lastActionRow().props.align).toBe("end")
  })

  it("ignores a change detail that is not an action intent", () => {
    const onContinue = vi.fn()
    renderTranscript([message("m1", "stopped")], { onContinue })

    const row = lastActionRow()
    act(() => row.onChange?.({ action: "delete", payload: {} }))
    act(() => row.onChange?.({ action: "copy", payload: { unexpected: true } }))

    expect(onContinue).not.toHaveBeenCalled()
  })
})
