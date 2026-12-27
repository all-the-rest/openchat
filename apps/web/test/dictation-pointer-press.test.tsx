import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HOLD_THRESHOLD_MS } from "../src/dictation/useDictation"
import {
  FakeMediaRecorder,
  fetchMock,
  getUserMedia,
  installMedia,
  renderComposer,
  transcription,
  uninstallMedia,
} from "./dictation-harness"

beforeEach(() => {
  fetchMock.mockReset()
  installMedia()
})

afterEach(() => {
  vi.useRealTimers()
  uninstallMedia()
})

describe("dictation pointer press", () => {
  it("stops the capture when a held microphone is released", async () => {
    fetchMock.mockResolvedValue(transcription("held transcript"))
    const { textarea } = renderComposer()
    const mic = screen.getByTestId("dictation")

    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 })
    await screen.findByTestId("dictation-pill")
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1))

    // Cross the hold threshold deterministically instead of sleeping real time.
    // The clock starts at the real "now" recorded by the press, so advancing
    // past HOLD_THRESHOLD_MS makes the release count as a long press.
    vi.useFakeTimers()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOLD_THRESHOLD_MS + 1)
    })
    fireEvent.pointerUp(mic, { pointerId: 1 })
    // A real long press also emits a click on release. It belongs to the
    // starting press and must not start a second capture.
    fireEvent.click(mic, { detail: 1 })
    expect(FakeMediaRecorder.instances).toHaveLength(1)
    // Restore real timers before waiting on the async transcription result.
    vi.useRealTimers()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textarea.value).toBe("held transcript"))
    expect(screen.queryByTestId("dictation-pill")).toBeNull()
  })

  it("keeps recording after a short press and stops on the next click", async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(transcription("hands free"))
    const { textarea } = renderComposer()
    const mic = screen.getByTestId("dictation")

    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 })
    await screen.findByTestId("dictation-pill")
    fireEvent.pointerUp(mic, { pointerId: 1 })
    // The click that belongs to the starting press must not stop it.
    fireEvent.click(mic, { detail: 1 })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByTestId("dictation-pill")).toBeInTheDocument()

    await user.click(mic)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textarea.value).toBe("hands free"))
  })

  it("ignores the starting pointer click even when it is delayed past the hold threshold", async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(transcription("hands free"))
    const { textarea } = renderComposer()
    const mic = screen.getByTestId("dictation")

    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 })
    await screen.findByTestId("dictation-pill")
    fireEvent.pointerUp(mic, { pointerId: 1 })

    vi.useFakeTimers()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HOLD_THRESHOLD_MS + 1)
    })
    fireEvent.click(mic, { detail: 1 })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByTestId("dictation-pill")).toBeInTheDocument()
    vi.useRealTimers()

    await user.click(mic)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(textarea.value).toBe("hands free"))
  })

  it("preserves the starting pointer click suppression through keyboard stop", async () => {
    fetchMock.mockResolvedValue(transcription("stopped by keyboard"))
    const { textarea } = renderComposer()
    const mic = screen.getByTestId("dictation")

    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 })
    await screen.findByTestId("dictation-pill")
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1))
    fireEvent.pointerUp(mic, { pointerId: 1 })

    mic.focus()
    fireEvent.keyDown(mic, { key: "Enter" })
    fireEvent.click(mic, { detail: 0 })
    await waitFor(() => expect(textarea.value).toBe("stopped by keyboard"))
    expect(fetchMock).toHaveBeenCalledOnce()

    fireEvent.click(mic, { detail: 1 })

    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(FakeMediaRecorder.instances).toHaveLength(1)
  })

  it("resets starting-click suppression on a fresh pointer-down", async () => {
    fetchMock.mockResolvedValue(transcription("stopped by fresh click"))
    const { textarea } = renderComposer()
    const mic = screen.getByTestId("dictation")

    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 })
    await screen.findByTestId("dictation-pill")
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1))
    fireEvent.pointerUp(mic, { pointerId: 1 })

    // The new down/up does not change the active recording; its click is a
    // normal click and stops the original capture.
    fireEvent.pointerDown(mic, { button: 0, pointerId: 2 })
    fireEvent.pointerUp(mic, { pointerId: 2 })
    fireEvent.click(mic, { detail: 1 })

    await waitFor(() => expect(textarea.value).toBe("stopped by fresh click"))
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(FakeMediaRecorder.instances).toHaveLength(1)
  })

  it("clears starting-click suppression and cancels safely on pointer-cancel", async () => {
    const { textarea } = renderComposer()
    const mic = screen.getByTestId("dictation")

    fireEvent.pointerDown(mic, { button: 0, pointerId: 1 })
    await screen.findByTestId("dictation-pill")
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1))
    fireEvent.pointerUp(mic, { pointerId: 1 })

    fireEvent.pointerCancel(mic, { pointerId: 1 })
    expect(screen.queryByTestId("dictation-pill")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    // The click after cancellation is no longer swallowed by the old press.
    fireEvent.click(mic, { detail: 1 })
    await screen.findByTestId("dictation-pill")
    await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(2))
    expect(getUserMedia).toHaveBeenCalledTimes(2)

    fireEvent.pointerCancel(mic, { pointerId: 2 })
    expect(screen.queryByTestId("dictation-pill")).toBeNull()
    expect(textarea.value).toBe("")
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
