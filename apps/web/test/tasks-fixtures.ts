import type { AutomationRun, BackgroundJob, Schedule, SessionInfo } from "@openchat/contracts"

/** Shared deterministic rows for the /tasks page tests. */

export const session: SessionInfo = {
  id: "ses_1",
  title: "Notes",
  directory: "/workspace",
  created: 1_000,
  updated: 1_000,
  pinned: false,
  archived: false,
  paused: false,
}

export const schedule: Schedule = {
  id: "sch_1",
  sessionID: session.id,
  title: "Weekly summary",
  prompt: "Summarise the notes",
  status: "active",
  nextRunAt: Date.parse("2026-11-20T09:30:00Z"),
  endsAt: Date.parse("2026-11-20T09:30:00Z"),
  runCount: 1, created: 1_000, updated: 1_000,
}

export const jobs: BackgroundJob[] = [
  {
    id: "job_done",
    sessionID: session.id,
    kind: "shell",
    status: "completed",
    started: 2_000, finished: 3_000,
  },
  {
    id: "job_run",
    sessionID: session.id,
    childSessionID: session.id,
    kind: "subagent",
    status: "running",
    started: 1_000,
    title: "Review the diff",
  },
]

let sessions: SessionInfo[]
let schedules: Schedule[]
let jobRows: BackgroundJob[]
let failLoad: boolean
let failAction: boolean
let runRows: AutomationRun[]
let runsHttpStatus: number
let runsFailuresLeft: number

export const seededRuns: AutomationRun[] = [
  {
    id: "sch_1_run_3",
    automationId: "sch_1",
    run: 3,
    trigger: "at",
    action: "prompt",
    startedAt: Date.parse("2026-11-18T09:30:00Z"),
    finishedAt: Date.parse("2026-11-18T09:30:00Z") + 4_200,
    durationMs: 4_200,
    outcome: "ok",
    output: "Summary ready.\nThree notes were reviewed.", error: null,
    messageID: "msg_sch_1_run_3",
  },
  {
    id: "sch_1_run_2",
    automationId: "sch_1",
    run: 2,
    trigger: "at",
    action: "prompt",
    startedAt: Date.parse("2026-11-17T09:30:00Z"),
    finishedAt: Date.parse("2026-11-17T09:30:00Z") + 1_800,
    durationMs: 1_800,
    outcome: "error",
    output: null, error: "The host did not answer in time.",
    messageID: null,
  },
  {
    id: "sch_1_run_1",
    automationId: "sch_1",
    run: 1,
    trigger: "manual",
    action: "prompt",
    startedAt: Date.parse("2026-11-16T09:30:00Z"),
    finishedAt: Date.parse("2026-11-16T09:30:00Z") + 95_000,
    durationMs: 95_000, outcome: "mystery",
    output: "First run completed.",
    error: null,
    messageID: "msg_sch_1_run_1",
  },
]
