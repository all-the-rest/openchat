import type { Message } from "@openchat/contracts"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import { fireEvent, render, renderHook, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { Transcript } from "../src/chat/Transcript"
import { useTranscriptWindow } from "../src/chat/useTranscriptWindow"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

function longMessages(count: number): Message[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `msg_${index}`,
    sessionID: "ses_long",
    role: index % 2 === 0 ? "user" : "assistant",
    parts: [{ type: "text", id: `part_${index}`, text: `message ${index}` }],
    created: index,
    status: "complete",
  }))
}

function renderTranscript(messages: Message[], highlightMessageID?: string) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <Transcript
          messages={messages}
          loading={false}
          failed={false}
          onRetry={() => undefined}
          highlightMessageID={highlightMessageID}
        />
      </I18nProvider>
    </ThemeProvider>,
  )
}

function stubScroll(element: HTMLElement, scrollHeight: number, clientHeight: number) {
  let top = 0
  Object.defineProperty(element, "scrollHeight", { configurable: true, get: () => scrollHeight })
  Object.defineProperty(element, "clientHeight", { configurable: true, get: () => clientHeight })
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = value
    },
  })
  return {
    get top() {
      return top
    },
    set top(value: number) {
      top = value
    },
  }
}

propTest(
  "prepending history keeps the same rows even on the first render",
  property(gen.int({ min: 1, max: 40 }), (count) => {
    const all = longMessages(80 + count)
    const slices: string[][] = []
    const hook = renderHook((messages: Message[]) => {
      const { start, end } = useTranscriptWindow(messages, { current: null }, true)
      slices.push(messages.slice(start, end).map(message => message.id))
    }, { initialProps: all.slice(count) })
    hook.rerender(all)
    hook.unmount()
    expect(slices[0]?.length).toBeGreaterThan(0)
    for (const slice of slices.slice(1)) expect(slice).toEqual(slices[0])
  }),
)

describe("transcript windowing (#92)", () => {
  it("mounts only a bounded tail slice and moves the window while scrolling", () => {
    renderTranscript(longMessages(300))
    const transcript = screen.getByTestId("transcript")
    const mounted = () =>
      transcript.querySelectorAll("[data-transcript-row]").length

    expect(mounted()).toBeLessThan(80)
    expect(screen.getByText("message 299")).toBeInTheDocument()
    expect(screen.queryByText("message 0")).not.toBeInTheDocument()
    expect(
      screen.getByTestId("transcript-messages").querySelector("[data-transcript-spacer=top]"),
    ).not.toBeNull()
    const lastArticle = screen.getByText("message 299").closest("article")
    expect(lastArticle).toHaveAttribute("aria-posinset", "300")
    expect(lastArticle).toHaveAttribute("aria-setsize", "300")

    const scroll = stubScroll(transcript, 90_000, 800)
    scroll.top = 0
    fireEvent.scroll(transcript)

    expect(screen.getByText("message 0")).toBeInTheDocument()
    expect(screen.queryByText("message 299")).not.toBeInTheDocument()
    expect(mounted()).toBeLessThan(80)

    fireEvent.click(screen.getByTestId("jump-latest"))
    expect(screen.getByText("message 299")).toBeInTheDocument()
    expect(screen.queryByTestId("jump-latest")).not.toBeInTheDocument()
  })

  it("reveals a deep-linked message outside the tail", () => {
    const scrollIntoView = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      const messages = longMessages(300)
      const { rerender } = renderTranscript([], "msg_0")
      rerender(
        <ThemeProvider initialTheme="dark">
          <I18nProvider initialLocale="en">
            <Transcript
              messages={messages}
              loading={false}
              failed={false}
              onRetry={() => undefined}
              highlightMessageID="msg_0"
            />
          </I18nProvider>
        </ThemeProvider>,
      )
      const target = document.getElementById("message-msg_0")
      expect(target).not.toBeNull()
      expect(screen.getByText("message 0")).toBeInTheDocument()
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(target)
      expect(document.querySelectorAll("[data-transcript-row]").length).toBeLessThan(80)
      expect(screen.queryByText("message 299")).not.toBeInTheDocument()
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })
})
