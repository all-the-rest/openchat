import type { ScheduleEnds } from "@openchat/contracts"

/**
 * One schedule creation (#72 timings): exactly one of `ends` (one-shot),
 * `every`, `cron` or `event`; `timezone`/`endDate` refine recurring forms.
 * Lives outside `index.ts` so the port facade stays within the file budget.
 */
export interface CreateScheduleInput {
  sessionID: string
  /** 1–4000 characters, validated by the route. */
  prompt: string
  /** One-shot timing: fire after a duration or at an instant. */
  ends?: ScheduleEnds
  /** Recurring timing: fire every duration (same text shape as `ends.after`). */
  every?: string
  /** Recurring timing: five-field cron expression. */
  cron?: string
  /** Event timing: run when one named push event arrives on one MCP server. */
  event?: { server: string; event: string }
  /** `UTC`, a fixed `±HH:MM` offset or an IANA name (e.g. `Europe/Vienna`); adapters that cannot honor it reject. */
  timezone?: string
  /** Stop instant for `every`/`cron` schedules (Hans `expires`, live `ends.at`). */
  endDate?: string
}
