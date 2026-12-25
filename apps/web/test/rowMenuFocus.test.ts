import { afterEach, expect, it, vi } from "vitest"
import { restoreRowFocus } from "../src/chat/rowMenuFocus"

function trigger(sessionID: string): HTMLButtonElement {
  const button = document.createElement("button")
  button.dataset.testid = "session-row-menu"
  button.dataset.sessionId = sessionID
  button.textContent = `Chat actions for ${sessionID}`
  document.body.append(button)
  return button
}

afterEach(() => {
  document.body.innerHTML = ""
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it("restores focus after the commit without waiting for a paint frame", () => {
  vi.useFakeTimers()
  const raf = vi.spyOn(window, "requestAnimationFrame")
  const own = trigger("ses_a")
  const neighbour = trigger("ses_b")
  own.remove()

  restoreRowFocus("ses_a", neighbour)
  expect(raf).not.toHaveBeenCalled()
  vi.runAllTimers()
  expect(neighbour).toHaveFocus()
})

it("focuses the live neighbour when a re-render replaced the captured node", () => {
  vi.useFakeTimers()
  const own = trigger("ses_a")
  const stale = trigger("ses_b")
  stale.remove()
  const live = trigger("ses_b")
  own.remove()

  restoreRowFocus("ses_a", stale)
  vi.runAllTimers()
  expect(live).toHaveFocus()
})

it("prefers the own row when it is still visible", () => {
  vi.useFakeTimers()
  const own = trigger("ses_a")
  const neighbour = trigger("ses_b")

  restoreRowFocus("ses_a", neighbour)
  vi.runAllTimers()
  expect(own).toHaveFocus()
})
