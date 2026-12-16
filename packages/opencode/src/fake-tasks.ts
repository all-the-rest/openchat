import type {
  AutomationRun,
  BackgroundJob,
  Schedule,
  ScheduleEnds,
} from "@openchat/contracts"
import {
  createScheduleRequestSchema,
  scheduleDurationMillis,
  scheduleEndsMillis,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import type { CreateScheduleInput } from "./index"

/**
 * Synthetic run history for the fake backend (#77): the fake schedules never
 * really fire, so three deterministic runs are derived purely from the stored
 * schedule row (its creation instant anchors every timestamp, so a freshly
 * created schedule shows runs at/after creation — fixture data, not a
 * timeline claim). Run 2 failed with an error preview, run 3 succeeded with
 * an output preview and a message link into the schedule's session. Newest
 * first, matching the GET runs contract.
 */
export function seededFakeRuns(schedule: Schedule): AutomationRun[] {
  const anchor = schedule.created
  const hour = 3_600_000
  return [
    {
      id: `${schedule.id}_run_3`,
      automationId: schedule.id,
      run: 3,
      trigger: "at",
      action: "prompt",
      startedAt: anchor + 2 * hour,
      finishedAt: anchor + 2 * hour + 4_200,
      durationMs: 4_200,
      outcome: "ok",
      output: "Summary ready.\nThree notes were reviewed and condensed.",
      error: null,
      messageID: `msg_${schedule.id}_run_3`,
    },
    {
      id: `${schedule.id}_run_2`,
      automationId: schedule.id,
      run: 2,
      trigger: "at",
      action: "prompt",
      startedAt: anchor + hour,
      finishedAt: anchor + hour + 1_800,
      durationMs: 1_800,
      outcome: "error",
      output: null,
      error: "The host did not answer in time.",
      messageID: null,
    },
    {
      id: `${schedule.id}_run_1`,
      automationId: schedule.id,
      run: 1,
      trigger: "at",
      action: "prompt",
      startedAt: anchor,
      finishedAt: anchor + 95_000,
      durationMs: 95_000,
      outcome: "ok",
      output: "First run completed.",
      error: null,
      messageID: null,
    },
  ]
}

/** A schedule plus the timing the fake was created with. */
interface StoredSchedule extends Schedule {
  ends?: ScheduleEnds
}

export interface FakeTaskStoreOptions {
  /** Injected clock, shared with the rest of the fake backend. */
  now?: () => number
  /** Deterministic job rows for offline pages and tests. */
  jobs?: readonly BackgroundJob[]
}

/**
 * In-memory task store for the fake backend. Nothing here reaches the host: a
 * created schedule is a one-shot row whose fire time comes from its end
 * condition, and pause/resume/delete mutate that row in place. Run history is
 * synthetic seeded data (`seededFakeRuns`), never recorded execution.
 */
export class FakeTaskStore {
  private readonly schedules = new Map<string, StoredSchedule>()
  private readonly jobs: BackgroundJob[]
  private readonly taskClock: () => number
  private sequence = 0

  constructor(options: FakeTaskStoreOptions = {}) {
    this.taskClock = options.now ?? (() => Date.now())
    this.jobs = (options.jobs ?? []).map((job) => ({ ...job }))
  }

  /** The fake backend overrides this with its session list. */
  protected requireSession(_sessionID: string): void {}

  async listSchedules(sessionID: string): Promise<Schedule[]> {
    this.requireSession(sessionID)
    return [...this.schedules.values()]
      .filter((schedule) => schedule.sessionID === sessionID)
      .sort((left, right) => left.created - right.created)
      .map((schedule) => this.public(schedule))
  }

  async createSchedule(input: CreateScheduleInput): Promise<Schedule> {
    this.requireSession(input.sessionID)
    // Parity with the BFF route: the fake rejects the same bodies the
    // contract schema rejects (timing bounds, cron bounds, future instants).
    const parsed = createScheduleRequestSchema.safeParse({
      prompt: input.prompt,
      ...(input.ends === undefined ? {} : { ends: input.ends }),
      ...(input.every === undefined ? {} : { every: input.every }),
      ...(input.cron === undefined ? {} : { cron: input.cron }),
      ...(input.event === undefined ? {} : { event: input.event }),
      ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
      ...(input.endDate === undefined ? {} : { endDate: input.endDate }),
    })
    if (!parsed.success) {
      throw new BackendError("invalid", "A schedule needs valid timing fields")
    }
    const now = this.taskClock()
    const prompt = input.prompt.trim()
    const id = `sch_${(this.sequence += 1)}`
    const stored: StoredSchedule = {
      id,
      sessionID: input.sessionID,
      title: prompt.length > 80 ? `${prompt.slice(0, 80)}…` : prompt,
      prompt,
      status: "active",
      runCount: 0,
      created: now,
      updated: now,
      ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
    }
    // The fake is a state store, not a scheduler: recurring rows show their
    // first derived fire time only, cron/event rows show none (honest: the
    // fake never fires anything on a timer).
    if (input.ends !== undefined) {
      const fireAt = scheduleEndsMillis(input.ends, now)
      stored.ends = input.ends
      stored.triggerKind = "once"
      if (fireAt !== undefined) {
        stored.nextRunAt = fireAt
        stored.endsAt = fireAt
      }
    } else if (input.every !== undefined) {
      const millis = scheduleDurationMillis(input.every)
      stored.triggerKind = "every"
      stored.triggerDetail = input.every
      if (millis !== undefined) stored.nextRunAt = now + millis
      if (input.endDate !== undefined) stored.endsAt = Date.parse(input.endDate)
    } else if (input.cron !== undefined) {
      stored.triggerKind = "cron"
      stored.triggerDetail = input.cron
      if (input.endDate !== undefined) stored.endsAt = Date.parse(input.endDate)
    } else if (input.event !== undefined) {
      stored.triggerKind = "event"
      stored.triggerDetail = `${input.event.server}:${input.event.event}`
    } else {
      throw new BackendError("invalid", "A schedule needs exactly one timing")
    }
    this.schedules.set(id, stored)
    return this.public(stored)
  }

  async listAutomationRuns(
    scheduleID: string,
    limit?: number,
  ): Promise<AutomationRun[]> {
    const stored = this.require(scheduleID)
    const runs = seededFakeRuns(stored)
    if (limit === undefined || !Number.isInteger(limit) || limit < 1) return runs
    return runs.slice(0, limit)
  }

  async pauseSchedule(id: string): Promise<Schedule> {
    const stored = this.require(id)
    if (stored.status === "done") {
      throw new BackendError("conflict", `Schedule ${id} has already finished`)
    }
    stored.status = "paused"
    stored.updated = this.taskClock()
    return this.public(stored)
  }

  async resumeSchedule(id: string): Promise<Schedule> {
    const stored = this.require(id)
    if (stored.status !== "paused") {
      throw new BackendError("conflict", `Schedule ${id} is not paused`)
    }
    stored.status = "active"
    stored.updated = this.taskClock()
    return this.public(stored)
  }

  async deleteSchedule(id: string): Promise<void> {
    this.require(id)
    this.schedules.delete(id)
  }

  /**
   * Test hook (`/api/__fake/job`): appends one deterministic job row.
   * Duplicate ids are rejected and the store caps at 200 rows (mirroring
   * Hans' per-user job cap), both as `invalid` — fake-mode seeder only.
   */
  addJob(job: BackgroundJob): BackgroundJob {
    if (this.jobs.some((row) => row.id === job.id)) {
      throw new BackendError("invalid", `Duplicate job id: ${job.id}`)
    }
    if (this.jobs.length >= 200) {
      throw new BackendError("invalid", "Fake job store cap reached (200)")
    }
    const stored = { ...job }
    this.jobs.push(stored)
    return { ...stored }
  }

  async listJobs(): Promise<BackgroundJob[]> {
    // Running jobs first, then newest first; ties keep insertion order.
    return [...this.jobs]
      .sort((left, right) => {
        const leftRunning = left.status === "running" ? 1 : 0
        const rightRunning = right.status === "running" ? 1 : 0
        return rightRunning - leftRunning || right.started - left.started
      })
      .map((job) => ({ ...job }))
  }

  /**
   * Interrupting a session settles its running subagent jobs to cancelled
   * (the fake has no host job lifecycle events). A job belongs to the child
   * session it names as `childSessionID`, or to `sessionID` on the Hans shape
   * where no child id is reported. Shell/image and terminal rows stay intact.
   */
  settleInterruptedSubagentJobs(sessionID: string): void {
    const now = this.taskClock()
    for (const job of this.jobs) {
      if (job.kind !== "subagent" || job.status !== "running") continue
      const target =
        job.childSessionID && job.childSessionID.length > 0
          ? job.childSessionID
          : job.sessionID
      if (target !== sessionID) continue
      job.status = "cancelled"
      job.finished = Math.max(now, job.started)
    }
  }

  private require(id: string): StoredSchedule {
    const stored = this.schedules.get(id)
    if (!stored) throw new BackendError("not_found", `Unknown schedule: ${id}`)
    return stored
  }

  /** The host's end condition is an implementation detail of the fake. */
  private public(stored: StoredSchedule): Schedule {
    const { ends: _ends, ...visible } = stored
    return { ...visible }
  }
}
