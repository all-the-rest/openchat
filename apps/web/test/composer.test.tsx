import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { I18nProvider } from "../src/i18n/provider"

/** Props passed to Rune islands (glyph geometry and ink are Rust-tested). */
const rune = vi.hoisted(() => ({ seen: [] as Array<Record<string, unknown>> }))
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    rune.seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))
beforeEach(() => { rune.seen.length = 0 })

function renderComposer(
  onSend = vi.fn(async (_text: string): Promise<void> => undefined),
  onStop = vi.fn(),
) {
  render(
    <I18nProvider initialLocale="en">
      <Composer onSend={onSend} onStop={onStop} running={false} />
    </I18nProvider>,
  )
  return { onSend, onStop }
}

describe("Composer", () => {
  it("disables sending while empty", () => {
    renderComposer()

    expect(screen.getByTestId("send")).toBeDisabled()
    expect(screen.queryByTestId("stop")).not.toBeInTheDocument()
  })

  it("sends on Enter and clears the field", async () => {
    const user = userEvent.setup()
    const { onSend } = renderComposer()
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "Hello there")
    expect(screen.getByTestId("send")).toBeEnabled()

    await user.type(textarea, "{Enter}")

    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Hello there"))
    expect((textarea as HTMLTextAreaElement).value).toBe("")
  })

  it("refuses /goal with a hint instead of setting an invisible backend goal", async () => {
    const user = userEvent.setup()
    const { onSend } = renderComposer()
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "/goal ship it{Enter}")

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByTestId("composer-command-hint")).toHaveTextContent(
      "/goal is not available in OpenChat yet",
    )
    expect((textarea as HTMLTextAreaElement).value).toBe("/goal ship it")
  })

  it("inserts a newline on Shift+Enter and does not send", async () => {
    const user = userEvent.setup()
    const { onSend } = renderComposer()
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "line one")
    await user.type(textarea, "{Shift>}{Enter}{/Shift}")
    await user.type(textarea, "line two")

    expect(onSend).not.toHaveBeenCalled()
    expect((textarea as HTMLTextAreaElement).value).toBe("line one\nline two")
  })

  it("disables send while a send is in flight", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "first{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("first"))
    // Enabled-looking was the bug: the in-flight guard swallowed clicks.
    expect(screen.getByTestId("send")).toBeDisabled()

    await act(async () => {
      release()
    })
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe(""))
  })

  it("keeps text typed during an in-flight send and sends it afterwards", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "first{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("first"))
    fireEvent.change(textarea, { target: { value: "second draft" } })

    await act(async () => {
      release()
    })

    // The first send must not wipe the newer draft when it settles.
    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect((textarea as HTMLTextAreaElement).value).toBe("second draft")

    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("second draft"))
    expect(onSend).toHaveBeenCalledTimes(2)
  })

  it("C1: submits a draft entered with Enter during the POST window on settle", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "first{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("first"))
    fireEvent.change(textarea, { target: { value: "second draft" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await act(async () => {
      release()
    })

    // The queued intent fires the second send without another keypress.
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("second draft"))
    expect(onSend).toHaveBeenCalledTimes(2)
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe(""))
  })

  it("C1: Enter during the flight with an unchanged draft does not resend it", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "first{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("first"))
    // No new text: the draft still is the text being sent.
    fireEvent.keyDown(textarea, { key: "Enter" })

    await act(async () => {
      release()
    })

    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe(""))
    expect(onSend).toHaveBeenCalledTimes(1)
  })

  it("C1: drops the queued Enter when the draft changes after pressing it", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "first{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("first"))
    fireEvent.change(textarea, { target: { value: "second draft" } })
    fireEvent.keyDown(textarea, { key: "Enter" })
    fireEvent.change(textarea, { target: { value: "second draft edited" } })

    await act(async () => {
      release()
    })

    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect(onSend).toHaveBeenCalledTimes(1)
    expect((textarea as HTMLTextAreaElement).value).toBe("second draft edited")
  })

  it("C1: never auto-retries after a failed send, even with a queued Enter", async () => {
    let reject!: (error: Error) => void
    const gate = new Promise<void>((_resolve, rejectPromise) => {
      reject = rejectPromise
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "first{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("first"))
    fireEvent.change(textarea, { target: { value: "second draft" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await act(async () => {
      reject(new Error("network down"))
    })

    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect(onSend).toHaveBeenCalledTimes(1)
    expect((textarea as HTMLTextAreaElement).value).toBe("second draft")
  })

  it("C3: returns focus to the send button after a button-triggered failure", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn(async () => {
      throw new Error("network down")
    })
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "keep me")
    await user.click(screen.getByTestId("send"))

    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect(document.activeElement).toBe(screen.getByTestId("send"))
    expect((textarea as HTMLTextAreaElement).value).toBe("keep me")
  })

  it("C3: does not steal focus the owner moved while the send was in flight", async () => {
    let reject!: (error: Error) => void
    const gate = new Promise<void>((_resolve, rejectPromise) => {
      reject = rejectPromise
    })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "keep me")
    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("keep me"))
    // The owner deliberately moved focus back to the field during the flight.
    textarea.focus()

    await act(async () => {
      reject(new Error("network down"))
    })

    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect(document.activeElement).toBe(textarea)
  })

  it("C3: returns focus to the textarea after a button-triggered success", async () => {
    const user = userEvent.setup()
    renderComposer()
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "sent via button")
    await user.click(screen.getByTestId("send"))

    // The cleared draft disables the send button, so the field — the Enter
    // path's end state — takes the displaced focus.
    await waitFor(() => expect(document.activeElement).toBe(textarea))
    expect((textarea as HTMLTextAreaElement).value).toBe("")
    expect(screen.getByTestId("send")).toBeDisabled()
  })

  it("keeps the draft when sending fails", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn(async () => {
      throw new Error("network down")
    })
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")

    await user.type(textarea, "keep me{Enter}")

    await waitFor(() => expect(onSend).toHaveBeenCalled())
    expect((textarea as HTMLTextAreaElement).value).toBe("keep me")
  })

  it("shows the keyboard hint with a fine pointer", () => {
    renderComposer()

    expect(screen.getByText("Enter sends, Shift+Enter adds a line")).toBeInTheDocument()
  })

  it("hides the keyboard hint when the pointer is coarse", () => {
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation(
      (query: string) =>
        ({
          matches: query === "(pointer: coarse)",
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    )

    try {
      renderComposer()

      expect(screen.queryByText("Enter sends, Shift+Enter adds a line")).not.toBeInTheDocument()
    } finally {
      matchMedia.mockRestore()
    }
  })

  it("makes stop the only primary trailing action during a run", () => {
    const onStop = vi.fn()
    render(
      <I18nProvider initialLocale="en">
        <Composer onSend={vi.fn()} onStop={onStop} running />
      </I18nProvider>,
    )

    const stop = screen.getByTestId("stop")
    expect(stop).toBeEnabled()
    expect(stop).toHaveClass("btn-primary")
    expect(stop).toHaveAccessibleName("Stop response")
    // An empty draft has nothing to queue, so no second (disabled) action sits
    // beside the primary Stop.
    expect(screen.queryByTestId("send")).not.toBeInTheDocument()
  })

  it("keeps queueing a turn as a secondary action during a run", async () => {
    const user = userEvent.setup()
    const onSend = vi.fn(async (_text: string): Promise<void> => undefined)
    render(
      <I18nProvider initialLocale="en">
        <Composer onSend={onSend} onStop={vi.fn()} running />
      </I18nProvider>,
    )

    const textarea = screen.getByTestId("composer")
    await user.type(textarea, "Next question")

    const send = screen.getByTestId("send")
    expect(send).toHaveClass("btn-ghost")
    expect(send).not.toHaveClass("btn-primary")
    expect(screen.getByTestId("stop")).toHaveClass("btn-primary")

    await user.click(send)
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Next question"))
    expect((textarea as HTMLTextAreaElement).value).toBe("")
    expect(screen.queryByTestId("send")).not.toBeInTheDocument()
  })

  it("hands the primary send glyph to the chrome-icon island and keeps the spinner", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const onSend = vi.fn((_text: string) => gate)
    const user = userEvent.setup()
    renderComposer(onSend)
    const textarea = screen.getByTestId("composer")
    const send = screen.getByTestId("send")
    expect(send).toHaveAttribute("aria-label", "Send")
    expect(send.querySelector('[data-rune-island="openchat-chrome-icon"]')).not.toBeNull()
    expect(rune.seen).toContainEqual({ island: "openchat-chrome-icon", props: { icon: "send", seat: 32 } })
    await user.type(textarea, "hello{Enter}")
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("hello"))
    expect(send).toBeDisabled()
    expect(send.querySelector(".loading-spinner")).not.toBeNull()
    expect(send.querySelector('[data-rune-island="openchat-chrome-icon"]')).toBeNull()
    await act(async () => { release() })
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe(""))
  })

  it("hands stop to the chrome-icon island while keeping the ghost send SVG during a run", async () => {
    const user = userEvent.setup()
    render(<I18nProvider initialLocale="en"><Composer onSend={vi.fn(async () => undefined)} onStop={vi.fn()} running /></I18nProvider>)
    const stop = screen.getByTestId("stop")
    expect(stop).toHaveAttribute("aria-label", "Stop response")
    expect(stop.querySelector('[data-rune-island="openchat-chrome-icon"]')).not.toBeNull()
    expect(rune.seen).toContainEqual({ island: "openchat-chrome-icon", props: { icon: "stop", seat: 32 } })
    await user.type(screen.getByTestId("composer"), "queued")
    const send = screen.getByTestId("send")
    expect(send).toHaveClass("btn-ghost")
    expect(send.querySelector("svg")).not.toBeNull()
    expect(send.querySelector('[data-rune-island="openchat-chrome-icon"]')).toBeNull()
  })
})
