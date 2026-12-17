import type { ScheduleTriggerKind } from "@openchat/contracts"
import { scheduleDurationMillis, scheduleEndsMillis } from "@openchat/contracts"
import { BackendError } from "./errors"
import type { CreateScheduleInput } from "./index"
import { asRecord, finiteNumber, stringValue, type UnknownRecord } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"

/**
 * Trigger translation for Hans automations (#72): the contract timings map
 * onto Hans' `{at|every|cron|event}` trigger objects, and a stored trigger
 * maps back onto the bounded display fields the contract carries.
 */
export function buildHansTrigger(
  input: CreateScheduleInput,
  now: () => number,
): Record<string, unknown> {
  if (input.ends !== undefined) {
    const endsMs = scheduleEndsMillis(input.ends, now())
    if (endsMs === undefined) {
      throw new BackendError("invalid", "A schedule needs a resolvable end condition")
    }
    return { type: "at", at: new Date(endsMs).toISOString() }
  }
  if (input.every !== undefined) {
    const millis = scheduleDurationMillis(input.every)
    if (millis === undefined) {
      throw new BackendError("invalid", "A schedule needs a resolvable interval")
    }
    return { type: "every", seconds: Math.round(millis / 1000) }
  }
  if (input.cron !== undefined) return { type: "cron", expr: input.cron }
  if (input.event !== undefined) {
    return { type: "event", server: input.event.server, event: input.event.event }
  }
  throw new BackendError("invalid", "A schedule needs exactly one timing")
}

export interface ScheduleTriggerFields {
  timezone?: string
  triggerKind?: ScheduleTriggerKind
  triggerDetail?: string
}

function cleanBounded(
  value: unknown,
  max: number,
  sanitize: Sanitize,
): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value).replace(/\s+/g, " ").trim()
  if (clean.length === 0) return undefined
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

/** Timezone + trigger display fields of one Hans automation row. */
export function scheduleTriggerFields(
  record: UnknownRecord,
  sanitize: Sanitize,
): ScheduleTriggerFields {
  const fields: ScheduleTriggerFields = {}
  const timezone = cleanBounded(record.tz, 64, sanitize)
  if (timezone !== undefined) fields.timezone = timezone
  const trigger = asRecord(record.trigger)
  const triggerType = trigger ? stringValue(trigger.type) : undefined
  const triggerKind: ScheduleTriggerKind | undefined =
    triggerType === "every"
      ? "every"
      : triggerType === "cron"
        ? "cron"
        : triggerType === "event"
          ? "event"
          : triggerType === "at"
            ? "once"
            : undefined
  if (triggerKind !== undefined) fields.triggerKind = triggerKind
  if (trigger) {
    let detail: string | undefined
    if (triggerType === "every") {
      const seconds = finiteNumber(trigger.seconds)
      if (seconds !== undefined) detail = `${Math.trunc(seconds)}s`
    } else if (triggerType === "cron") {
      detail = cleanBounded(trigger.expr, 64, sanitize)
    } else if (triggerType === "event") {
      const server = cleanBounded(trigger.server, 60, sanitize)
      const event = cleanBounded(trigger.event, 60, sanitize)
      if (server !== undefined && event !== undefined) detail = `${server}:${event}`
    }
    if (detail !== undefined) fields.triggerDetail = detail
  }
  return fields
}
