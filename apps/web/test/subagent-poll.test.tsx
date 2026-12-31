import type { BackgroundJob, Message } from "@openchat/contracts"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Transcript } from "../src/chat/Transcript"
import { SUBAGENT_POLL_INTERVAL_MS } from "../src/chat/subagent-runs"
import { useSubagentRuns } from "../src/chat/useSubagentRuns"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  jobs: vi.fn(async (): Promise<BackgroundJob[]> => []),
  interrupt: vi.fn(async (): Promise<void> => undefined),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

function job(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id: "job_check",
    sessionID: "ses_parent",
    childSessionID: "ses_child",
    kind: "subagent",
    status: "running",
    started: 1_000,
    title: "Check the figures",
    ...overrides,
  }
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function message(id: string): Message {
  return {
    id,
    sessionID: "ses_parent",
    role: "assistant",
    parts: [{ type: "text", id: `part_${id}`, text: id }],
    created: 1,
    status: "complete",
  }
}

beforeEach(() => {
  mocks.jobs.mockReset()
  mocks.interrupt.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("useSubagentRuns polling", () => {
  it("loads, polls every 5 s, keeps rows stale on silent failure and stops on unmount", async () => {
    vi.useFakeTimers()
    mocks.jobs
      .mockResolvedValueOnce([job()])
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([job({ status: "completed", finished: 2_000 })])
    const { result, unmount } = renderHook(() => useSubagentRuns("ses_parent"))
    expect(result.current.status).toBe("loading")
    await flush()
    expect(result.current.status).toBe("ready")
    expect(result.current.jobs.map((entry) => entry.id)).toEqual(["job_check"])

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_INTERVAL_MS)
    })
    expect(result.current.stale).toBe(true)
    expect(result.current.status).toBe("ready")
    expect(result.current.jobs).toHaveLength(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_INTERVAL_MS)
    })
    expect(result.current.stale).toBe(false)
    expect(result.current.jobs[0]?.status).toBe("completed")
    expect(mocks.jobs).toHaveBeenCalledTimes(3)

    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUBAGENT_POLL_INTERVAL_MS * 3)
    })
    expect(mocks.jobs).toHaveBeenCalledTimes(3)
  })

  it("shows an initial failure as unavailable, recovers on retry and marks failed refresh stale", async () => {
    mocks.jobs
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValueOnce([job()])
      .mockRejectedValueOnce(new Error("offline"))
    const { result, unmount } = renderHook(() => useSubagentRuns("ses_parent"))
    await flush()
    expect(result.current.status).toBe("error")
    expect(result.current.jobs).toEqual([])

    let recovered = false
    await act(async () => {
      recovered = await result.current.retry()
    })
    expect(recovered).toBe(true)
    expect(result.current.status).toBe("ready")
    expect(result.current.jobs).toHaveLength(1)

    let refreshed: BackgroundJob[] | null = []
    await act(async () => {
      refreshed = await result.current.refresh()
    })
    expect(refreshed).toBeNull()
    expect(result.current.stale).toBe(true)
    expect(result.current.jobs).toHaveLength(1)
    unmount()
  })

  it("resets on a session switch and ignores the old session's late response", async () => {
    vi.useFakeTimers()
    let resolveOld!: (rows: BackgroundJob[]) => void
    const oldRows = new Promise<BackgroundJob[]>((resolve) => {
      resolveOld = resolve
    })
    mocks.jobs.mockReturnValueOnce(oldRows)
    const { result, rerender } = renderHook(
      ({ sessionID }: { sessionID: string }) => useSubagentRuns(sessionID),
      { initialProps: { sessionID: "ses_old" } },
    )
    mocks.jobs.mockResolvedValueOnce([job({ id: "job_new", childSessionID: "ses_new_child" })])
    rerender({ sessionID: "ses_new" })
    expect(result.current.status).toBe("loading")
    expect(result.current.jobs).toEqual([])
    await flush()
    expect(result.current.jobs.map((entry) => entry.id)).toEqual(["job_new"])

    await act(async () => {
      resolveOld([job({ id: "job_old" })])
      await Promise.resolve()
    })
    expect(result.current.jobs.map((entry) => entry.id)).toEqual(["job_new"])
    expect(result.current.status).toBe("ready")
  })

  it("ignores an out-of-order response from an older request", async () => {
    let resolveFirst!: (rows: BackgroundJob[]) => void
    let resolveSecond!: (rows: BackgroundJob[]) => void
    const first = new Promise<BackgroundJob[]>((resolve) => {
      resolveFirst = resolve
    })
    const second = new Promise<BackgroundJob[]>((resolve) => {
      resolveSecond = resolve
    })
    mocks.jobs.mockReturnValueOnce(first).mockReturnValueOnce(second)
    const { result, unmount } = renderHook(() => useSubagentRuns("ses_parent"))
    let refresh!: Promise<BackgroundJob[] | null>
    act(() => {
      refresh = result.current.refresh()
    })

    await act(async () => {
      resolveSecond([job({ id: "job_second" })])
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.jobs.map((entry) => entry.id)).toEqual(["job_second"])
    await expect(refresh).resolves.toEqual([job({ id: "job_second" })])

    await act(async () => {
      resolveFirst([job({ id: "job_first" })])
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.jobs.map((entry) => entry.id)).toEqual(["job_second"])
    unmount()
  })
})

describe("transcript subagent rows and scroll", () => {
  it("does not steal scroll or jump to latest when a subagent row changes", () => {
    const messages = [message("msg_1"), message("msg_2")]
    const view = (runs: string) => (
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <Transcript
            messages={messages}
            loading={false}
            failed={false}
            onRetry={() => undefined}
            subagentRuns={<div data-testid="subagent-probe">{runs}</div>}
          />
        </I18nProvider>
      </ThemeProvider>
    )
    const { rerender } = render(view("running"))
    expect(screen.getByTestId("subagent-probe")).toHaveTextContent("running")
    const container = screen.getByTestId("transcript")
    let top = 0
    Object.defineProperty(container, "scrollHeight", {
      configurable: true,
      get: () => 1_000,
    })
    Object.defineProperty(container, "clientHeight", {
      configurable: true,
      get: () => 400,
    })
    Object.defineProperty(container, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value
      },
    })
    top = 100
    fireEvent.scroll(container)
    expect(screen.getByTestId("jump-latest")).toBeInTheDocument()

    rerender(view("finished"))
    expect(screen.getByTestId("subagent-probe")).toHaveTextContent("finished")
    expect(top).toBe(100)
    expect(screen.getByTestId("jump-latest")).toBeInTheDocument()
  })
})
