import type { RefObject } from "react"
import type { McpServerEvent } from "@openchat/contracts"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import {
  ScheduleEventFields,
  type EventsStatus,
  type ServersStatus,
} from "./ScheduleEventFields"
import type { ScheduleFieldKey, ScheduleTimingMode } from "./schedule-validation"

interface ScheduleTimingFieldsProps {
  mode: ScheduleTimingMode
  onModeChange: (mode: ScheduleTimingMode) => void
  duration: string
  onDurationChange: (value: string) => void
  at: string
  onAtChange: (value: string) => void
  every: string
  onEveryChange: (value: string) => void
  cron: string
  onCronChange: (value: string) => void
  fieldErrors: Partial<Record<ScheduleFieldKey, MessageKey>>
  refs: {
    duration: RefObject<HTMLInputElement | null>
    at: RefObject<HTMLInputElement | null>
    every: RefObject<HTMLInputElement | null>
    cron: RefObject<HTMLInputElement | null>
  }
  serverNames: readonly string[]
  serversStatus: ServersStatus
  onRetryServers: () => void
  eventServer: string
  onServerChange: (name: string) => void
  eventsStatus: EventsStatus
  events: readonly McpServerEvent[]
  selectedEvent: string
  onSelectEvent: (name: string) => void
  onListEvents: () => void
}

/**
 * Timing radios and their value inputs (#72): the radio's accessible name
 * is the timing kind; each value input carries its own explicit label,
 * required mark and field-tied error wiring from the parent form.
 */
export function ScheduleTimingFields({
  mode,
  onModeChange,
  duration,
  onDurationChange,
  at,
  onAtChange,
  every,
  onEveryChange,
  cron,
  onCronChange,
  fieldErrors,
  refs,
  serverNames,
  serversStatus,
  onRetryServers,
  eventServer,
  onServerChange,
  eventsStatus,
  events,
  selectedEvent,
  onSelectEvent,
  onListEvents,
}: ScheduleTimingFieldsProps) {
  const t = useT()
  return (
        <fieldset className="flex flex-col gap-1 text-sm">
      <legend>{t("tasks.create.timing")}</legend>
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name="tasks-timing"
          data-testid="tasks-create-mode-after"
          checked={mode === "after"}
          onChange={() => onModeChange("after")}
        />
        {t("tasks.create.after")}
      </label>
      {mode === "after" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span>
            {t("tasks.create.duration")} <span className="text-muted">{t("apps.add.required")}</span>
          </span>
          <input
            ref={refs.duration}
            data-testid="tasks-create-duration"
            value={duration}
            aria-required="true"
            aria-invalid={fieldErrors.duration ? true : undefined}
            aria-describedby={fieldErrors.duration ? "tasks-create-duration-error" : undefined}
            onChange={(event) => {
              onDurationChange(event.target.value)
            }}
            maxLength={32}
            className="input input-sm"
          />
          {fieldErrors.duration ? (
            <span id="tasks-create-duration-error" className="text-xs text-error">{t(fieldErrors.duration)}</span>
          ) : null}
        </label>
      ) : null}
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name="tasks-timing"
          data-testid="tasks-create-mode-at"
          checked={mode === "at"}
          onChange={() => onModeChange("at")}
        />
        {t("tasks.create.at")}
      </label>
      {mode === "at" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span>
            {t("tasks.create.datetime")} <span className="text-muted">{t("apps.add.required")}</span>
          </span>
          <input
            ref={refs.at}
            type="datetime-local"
            data-testid="tasks-create-datetime"
            value={at}
            aria-required="true"
            aria-invalid={fieldErrors.at ? true : undefined}
            aria-describedby={fieldErrors.at ? "tasks-create-datetime-error" : undefined}
            onChange={(event) => {
              onAtChange(event.target.value)
            }}
            className="input input-sm"
          />
          {fieldErrors.at ? (
            <span id="tasks-create-datetime-error" className="text-xs text-error">{t(fieldErrors.at)}</span>
          ) : null}
        </label>
      ) : null}
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name="tasks-timing"
          data-testid="tasks-create-mode-every"
          checked={mode === "every"}
          onChange={() => onModeChange("every")}
        />
        {t("tasks.create.every")}
      </label>
      {mode === "every" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span>
            {t("tasks.create.duration")} <span className="text-muted">{t("apps.add.required")}</span>
          </span>
          <input
            ref={refs.every}
            data-testid="tasks-create-every"
            value={every}
            aria-required="true"
            aria-invalid={fieldErrors.every ? true : undefined}
            aria-describedby={fieldErrors.every ? "tasks-create-every-error" : undefined}
            onChange={(event) => {
              onEveryChange(event.target.value)
            }}
            maxLength={32}
            className="input input-sm"
          />
          {fieldErrors.every ? (
            <span id="tasks-create-every-error" className="text-xs text-error">{t(fieldErrors.every)}</span>
          ) : null}
        </label>
      ) : null}
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name="tasks-timing"
          data-testid="tasks-create-mode-cron"
          checked={mode === "cron"}
          onChange={() => onModeChange("cron")}
        />
        {t("tasks.create.cron")}
      </label>
      {mode === "cron" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span>
            {t("tasks.create.cronField")} <span className="text-muted">{t("apps.add.required")}</span>
          </span>
          <input
            ref={refs.cron}
            data-testid="tasks-create-cron"
            value={cron}
            aria-required="true"
            aria-invalid={fieldErrors.cron ? true : undefined}
            aria-describedby={
              fieldErrors.cron ? "tasks-create-cron-hint tasks-create-cron-error" : "tasks-create-cron-hint"
            }
            onChange={(event) => {
              onCronChange(event.target.value)
            }}
            maxLength={64}
            placeholder={t("tasks.create.cronPlaceholder")}
            className="input input-sm"
          />
          <span id="tasks-create-cron-hint" className="text-xs text-muted">{t("tasks.create.cronHint")}</span>
          {fieldErrors.cron ? (
            <span id="tasks-create-cron-error" className="text-xs text-error">{t(fieldErrors.cron)}</span>
          ) : null}
        </label>
      ) : null}
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name="tasks-timing"
          data-testid="tasks-create-mode-event"
          checked={mode === "event"}
          onChange={() => onModeChange("event")}
        />
        {t("tasks.create.event")}
      </label>
      {mode === "event" ? (
        <ScheduleEventFields
          serverNames={serverNames}
          serversStatus={serversStatus}
          onRetryServers={onRetryServers}
          eventServer={eventServer}
          onServerChange={onServerChange}
          eventsStatus={eventsStatus}
          events={events}
          selectedEvent={selectedEvent}
          onSelectEvent={onSelectEvent}
          onListEvents={onListEvents}
        />
      ) : null}
    </fieldset>
  )
}
