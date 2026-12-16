import type {
  AutomationRun,
  BackgroundJob,
  Schedule,
  ScheduleEnds,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

const sessionPath = (sessionID: string) => `/api/sessions/${encodeURIComponent(sessionID)}`
const schedulePath = (id: string) => `/api/schedules/${encodeURIComponent(id)}`

/**
 * Schedule and background-job endpoints (#72 timings included): the host
 * API requires a session id for schedule lists/creates; run history answers
 * 501 on hosts that keep none.
 */
export function taskEndpoints(request: Request) {
  return {
    /** Schedules of one session; the host API requires the session id. */
    async listSchedules(sessionID: string): Promise<Schedule[]> {
      const body = await request<unknown>(`${sessionPath(sessionID)}/schedules`)
      return unwrapList<Schedule>(body, "schedules")
    },

    createSchedule(
      sessionID: string,
      input: {
        prompt: string
        ends?: ScheduleEnds
        every?: string
        cron?: string
        event?: { server: string; event: string }
        timezone?: string
        endDate?: string
      },
    ): Promise<Schedule> {
      return request<Schedule>(`${sessionPath(sessionID)}/schedules`, {
        method: "POST",
        body: JSON.stringify(input),
      })
    },

    pauseSchedule(id: string): Promise<Schedule> {
      return request<Schedule>(`${schedulePath(id)}/pause`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    resumeSchedule(id: string): Promise<Schedule> {
      return request<Schedule>(`${schedulePath(id)}/resume`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Run history of one schedule, newest first; hosts without history answer 501. */
    async listScheduleRuns(id: string, limit?: number): Promise<AutomationRun[]> {
      const query = limit === undefined ? "" : `?limit=${limit}`
      const body = await request<unknown>(`${schedulePath(id)}/runs${query}`)
      return unwrapList<AutomationRun>(body, "runs")
    },

    deleteSchedule(id: string): Promise<void> {
      return request<void>(schedulePath(id), {
        method: "DELETE",
        // The BFF requires a JSON content type on state-changing requests.
        body: JSON.stringify({}),
      })
    },

    /** Running and finished jobs, flat; the UI orders running ones first. */
    async jobs(): Promise<BackgroundJob[]> {
      const body = await request<unknown>("/api/jobs")
      return unwrapList<BackgroundJob>(body, "jobs")
    },
  }
}

/** The BFF returns bare arrays for list endpoints (see `client.ts`). */
function unwrapList<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value !== null && typeof value === "object") {
    const candidate = (value as Record<string, unknown>)[key]
    if (Array.isArray(candidate)) return candidate as T[]
  }
  return []
}
