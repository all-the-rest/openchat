import {
  isFutureInstant,
  isValidScheduleDuration,
  isValidScheduleTimezone,
  MIN_EVERY_INTERVAL_MS,
  scheduleDurationMillis,
  validateCronExpression,
} from "@openchat/contracts"
import type { MessageKey } from "../i18n"

export type ScheduleTimingMode = "after" | "at" | "every" | "cron" | "event"
export type ScheduleFieldKey =
  | "prompt"
  | "duration"
  | "at"
  | "every"
  | "cron"
  | "timezone"
  | "endDate"

export const SCHEDULE_FIELD_ORDER: readonly ScheduleFieldKey[] = [
  "prompt",
  "duration",
  "at",
  "every",
  "cron",
  "timezone",
  "endDate",
]

export interface ScheduleFormValues {
  prompt: string
  mode: ScheduleTimingMode
  duration: string
  at: string
  every: string
  cron: string
  timezone: string
  endDate: string
}

/**
 * Submit-time client validation, mirroring the contract bounds (#72 fix):
 * cron field bounds via the shared parser, every ≥ Hans' minimum interval,
 * at/endDate in the future. Errors are field-tied message keys; the form
 * focuses the first invalid field.
 */
export function validateScheduleForm(
  values: ScheduleFormValues,
  now: number = Date.now(),
): Partial<Record<ScheduleFieldKey, MessageKey>> {
  const errors: Partial<Record<ScheduleFieldKey, MessageKey>> = {}
  if (values.prompt.trim().length === 0) errors.prompt = "tasks.create.errorPrompt"
  if (values.mode === "after" && !isValidScheduleDuration(values.duration.trim())) {
    errors.duration = "tasks.create.errorDuration"
  } else if (values.mode === "at" && !isFutureInstant(values.at, now)) {
    errors.at = "tasks.create.errorAt"
  } else if (values.mode === "every") {
    const millis = scheduleDurationMillis(values.every.trim())
    if (
      !isValidScheduleDuration(values.every.trim()) ||
      millis === undefined ||
      millis < MIN_EVERY_INTERVAL_MS
    ) {
      errors.every = "tasks.create.errorEvery"
    }
  } else if (values.mode === "cron" && !validateCronExpression(values.cron.trim())) {
    errors.cron = "tasks.create.errorCron"
  }
  if (values.mode === "every" || values.mode === "cron") {
    if (values.timezone.trim().length > 0 && !isValidScheduleTimezone(values.timezone.trim())) {
      errors.timezone = "tasks.create.errorTimezone"
    }
    if (values.endDate.length > 0 && !isFutureInstant(values.endDate, now)) {
      errors.endDate = "tasks.create.errorEndDate"
    }
  }
  return errors
}
