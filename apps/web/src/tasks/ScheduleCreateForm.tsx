import { useEffect, useRef, useState } from "react"
import type { McpServerEvent, Schedule, SessionInfo } from "@openchat/contracts"
import { api, ApiError } from "../api/client"
import type { Locale, MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { formatWhen } from "./format"
import { ScheduleTimingFields } from "./ScheduleTimingFields"
import {
  SCHEDULE_FIELD_ORDER,
  validateScheduleForm,
  type ScheduleFieldKey,
} from "./schedule-validation"
import {
  ScheduleEventFields,
  eventIsSelectable,
  type EventsStatus,
  type ServersStatus,
} from "./ScheduleEventFields"

type TimingMode = "after" | "at" | "every" | "cron" | "event"
type FieldKey = ScheduleFieldKey

interface ScheduleCreateFormProps {
  sessions: readonly SessionInfo[]
  /** Re-read schedules after a successful create. */
  onChanged: () => Promise<void>
  /** Show a notice (the saved summary) in the parent feedback region. */
  onNotice: (text: string) => void
  /** Show (or clear, with null) the parent error banner. */
  onBanner: (text: string | null) => void
}

/**
 * The schedule create form (#72 timings): once/every/cron fire on the server
 * with an optional UTC/fixed-offset/IANA timezone and end date; event schedules pick
 * a watched MCP push event from discovery before they can be created —
 * listing events never starts monitoring.
 */
export function ScheduleCreateForm({ sessions, onChanged, onNotice, onBanner }: ScheduleCreateFormProps) {
  const t = useT()
  const { locale } = useI18n()
  const [sessionID, setSessionID] = useState(() => sessions[0]?.id ?? "")
  const [prompt, setPrompt] = useState("")
  const [mode, setMode] = useState<TimingMode>("after")
  const [duration, setDuration] = useState("30 minutes")
  const [at, setAt] = useState("")
  const [every, setEvery] = useState("1 hour")
  const [cron, setCron] = useState("0 9 * * 1")
  const [timezone, setTimezone] = useState("")
  const [endDate, setEndDate] = useState("")
  const [eventServer, setEventServer] = useState("")
  const [serverNames, setServerNames] = useState<string[]>([])
  const [events, setEvents] = useState<McpServerEvent[]>([])
  const [eventsStatus, setEventsStatus] = useState<EventsStatus>("idle")
  const [selectedEvent, setSelectedEvent] = useState("")
  const [creating, setCreating] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, MessageKey>>>({})
  const [serversStatus, setServersStatus] = useState<ServersStatus>("idle")
  const [serversAttempt, setServersAttempt] = useState(0)
  const promptRef = useRef<HTMLTextAreaElement | null>(null)
  const durationRef = useRef<HTMLInputElement | null>(null)
  const atRef = useRef<HTMLInputElement | null>(null)
  const everyRef = useRef<HTMLInputElement | null>(null)
  const cronRef = useRef<HTMLInputElement | null>(null)
  const timezoneRef = useRef<HTMLInputElement | null>(null)
  const endDateRef = useRef<HTMLInputElement | null>(null)
  const eventListTokenRef = useRef(0)

  // A session removed between loads must not stay selected.
  const selected = sessions.some((session) => session.id === sessionID)
    ? sessionID
    : (sessions[0]?.id ?? "")

  // Event mode needs the server catalogue first; listing events is a read
  // that starts no monitoring — only Create starts an event schedule. A
  // failed catalogue read is surfaced with Retry, never a silent empty select.
  useEffect(() => {
    if (mode !== "event" || serversStatus === "ready") return
    let alive = true
    setServersStatus("loading")
    void api
      .apps()
      .then((snapshot) => {
        if (!alive) return
        const names = snapshot.servers.map((server) => server.name)
        setServerNames(names)
        setEventServer((current) => (current && names.includes(current) ? current : names[0] || ""))
        setServersStatus("ready")
      })
      .catch(() => {
        if (!alive) return
        setServerNames([])
        setServersStatus("error")
      })
    return () => {
      alive = false
    }
    // serversAttempt is the Retry trigger; serversStatus is read as a guard.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, serversAttempt])

  const changeEventServer = (name: string) => {
    eventListTokenRef.current += 1
    setEventServer(name)
    setEvents([])
    setSelectedEvent("")
    setEventsStatus("idle")
  }

  const listEvents = async () => {
    if (eventServer.length === 0 || eventsStatus === "loading") return
    const token = ++eventListTokenRef.current
    const server = eventServer
    setEventsStatus("loading")
    try {
      const discovery = await api.listServerEvents(server)
      if (eventListTokenRef.current !== token) return
      setEvents(discovery.events)
      setSelectedEvent("")
      setEventsStatus(discovery.eventsCapable ? "ready" : "unsupported")
    } catch (error) {
      if (eventListTokenRef.current !== token) return
      const unsupported =
        error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
      setEventsStatus(unsupported ? "unsupported" : "error")
    }
  }

  const clearFieldError = (field: FieldKey) =>
    setFieldErrors((current) => (current[field] ? { ...current, [field]: undefined } : current))

  const focusField = (field: FieldKey) => {
    const refs: Record<FieldKey, { current: HTMLElement | null }> = {
      prompt: promptRef,
      duration: durationRef,
      at: atRef,
      every: everyRef,
      cron: cronRef,
      timezone: timezoneRef,
      endDate: endDateRef,
    }
    refs[field].current?.focus()
  }

  const savedSummary = (schedule: Schedule): string => {
    const parts: string[] = []
    if (schedule.triggerKind === "every" && schedule.triggerDetail) {
      parts.push(t("tasks.create.savedEvery", { text: schedule.triggerDetail }))
    } else if (schedule.triggerKind === "cron" && schedule.triggerDetail) {
      parts.push(t("tasks.create.savedCron", { text: schedule.triggerDetail }))
    } else if (schedule.triggerKind === "event" && schedule.triggerDetail) {
      parts.push(t("tasks.create.savedEvent", { text: schedule.triggerDetail }))
    }
    if (schedule.timezone) {
      parts.push(t("tasks.create.savedTimezone", { text: schedule.timezone }))
    }
    const endsAt = formatWhen(schedule.endsAt, locale)
    if (schedule.triggerKind !== "once" && endsAt) {
      parts.push(t("tasks.schedules.endsAt", { when: endsAt }))
    }
    const nextRun = formatWhen(schedule.nextRunAt, locale)
    if (schedule.triggerKind !== "once" && nextRun) {
      parts.push(t("tasks.schedules.nextRun", { when: nextRun }))
    }
    return parts.length > 0 ? ` ${parts.join(" · ")}` : ""
  }

  const submit = async () => {
    if (creating || selected.length === 0) return
    const errors = validateScheduleForm({ prompt, mode, duration, at, every, cron, timezone, endDate })
    setFieldErrors(errors)
    const firstInvalid = SCHEDULE_FIELD_ORDER.find((field) => errors[field] !== undefined)
    if (firstInvalid) {
      focusField(firstInvalid)
      return
    }
    const timing =
      mode === "after"
        ? { ends: { after: duration.trim() } }
        : mode === "at"
          ? { ends: { at: new Date(at).toISOString() } }
          : mode === "every"
            ? { every: every.trim() }
            : mode === "cron"
              ? { cron: cron.trim() }
              : { event: { server: eventServer, event: selectedEvent } }
    if (mode === "event" && (eventServer.length === 0 || selectedEvent.length === 0)) return
    setCreating(true)
    onBanner(null)
    try {
      const created = await api.createSchedule(selected, {
        prompt: prompt.trim(),
        ...timing,
        ...((mode === "every" || mode === "cron") && timezone.trim().length > 0
          ? { timezone: timezone.trim() }
          : {}),
        ...((mode === "every" || mode === "cron") && endDate.length > 0
          ? { endDate: new Date(endDate).toISOString() }
          : {}),
      })
      setPrompt("")
      onNotice(`${t("tasks.create.created")}${savedSummary(created)}`)
      await onChanged()
    } catch {
      onBanner(t("tasks.create.failed"))
    } finally {
      setCreating(false)
    }
  }

  const selectedEventRow = events.find((event) => event.name === selectedEvent)
  const submitDisabled =
    creating ||
    selected.length === 0 ||
    (mode === "event" && (selectedEvent.length === 0 || !selectedEventRow || !eventIsSelectable(selectedEventRow)))
  const submitHint =
    mode === "event" && selected.length > 0 && submitDisabled && !creating
      ? t("tasks.create.pickEventHint")
      : ""

  return (
        <form
          data-testid="tasks-create-form"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="mt-4 flex flex-col gap-2 rounded-card border border-subtle bg-surface p-3"
        >
          <h3 className="text-sm font-semibold">{t("tasks.create.title")}</h3>
          {sessions.length === 0 ? (
            <p className="text-sm text-muted">{t("tasks.create.noSessions")}</p>
          ) : null}
          <label className="flex flex-col gap-1 text-sm">
            {t("tasks.create.destination")}
            <select
              data-testid="tasks-create-session"
              value={selected}
              onChange={(event) => setSessionID(event.target.value)}
              className="select select-sm"
            >
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title || session.id}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted">{t("tasks.create.sessionHint")}</span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>
              {t("tasks.create.prompt")} <span className="text-muted">{t("apps.add.required")}</span>
            </span>
            <textarea
              ref={promptRef}
              data-testid="tasks-create-prompt"
              value={prompt}
              aria-required="true"
              aria-invalid={fieldErrors.prompt ? true : undefined}
              aria-describedby={
                fieldErrors.prompt ? "tasks-create-prompt-hint tasks-create-prompt-error" : "tasks-create-prompt-hint"
              }
              onChange={(event) => {
                setPrompt(event.target.value)
                clearFieldError("prompt")
              }}
              rows={3}
              maxLength={4000}
              className="textarea textarea-sm"
            />
            <span id="tasks-create-prompt-hint" className="text-xs text-muted">{t("tasks.create.promptHint")}</span>
            {fieldErrors.prompt ? (
              <span id="tasks-create-prompt-error" className="text-xs text-error">{t(fieldErrors.prompt)}</span>
            ) : null}
          </label>
          <ScheduleTimingFields
            mode={mode}
            onModeChange={setMode}
            duration={duration}
            onDurationChange={(value) => {
              setDuration(value)
              clearFieldError("duration")
            }}
            at={at}
            onAtChange={(value) => {
              setAt(value)
              clearFieldError("at")
            }}
            every={every}
            onEveryChange={(value) => {
              setEvery(value)
              clearFieldError("every")
            }}
            cron={cron}
            onCronChange={(value) => {
              setCron(value)
              clearFieldError("cron")
            }}
            fieldErrors={fieldErrors}
            refs={{ duration: durationRef, at: atRef, every: everyRef, cron: cronRef }}
            serverNames={serverNames}
            serversStatus={serversStatus}
            onRetryServers={() => setServersAttempt((attempt) => attempt + 1)}
            eventServer={eventServer}
            onServerChange={changeEventServer}
            eventsStatus={eventsStatus}
            events={events}
            selectedEvent={selectedEvent}
            onSelectEvent={setSelectedEvent}
            onListEvents={() => void listEvents()}
          />
          {mode === "every" || mode === "cron" ? (
            <>
              <label className="flex flex-col gap-1 text-sm">
                {t("tasks.create.timezone")}
                <input
                  ref={timezoneRef}
                  data-testid="tasks-create-timezone"
                  value={timezone}
                  aria-invalid={fieldErrors.timezone ? true : undefined}
                  aria-describedby={
                    fieldErrors.timezone
                      ? "tasks-create-timezone-hint tasks-create-timezone-error"
                      : "tasks-create-timezone-hint"
                  }
                  onChange={(event) => {
                    setTimezone(event.target.value)
                    clearFieldError("timezone")
                  }}
                  maxLength={16}
                  className="input input-sm"
                />
                <span id="tasks-create-timezone-hint" className="text-xs text-muted">{t("tasks.create.timezoneHint")}</span>
                {fieldErrors.timezone ? (
                  <span id="tasks-create-timezone-error" className="text-xs text-error">{t(fieldErrors.timezone)}</span>
                ) : null}
              </label>
              <label className="flex flex-col gap-1 text-sm">
                {t("tasks.create.endDate")}
                <input
                  ref={endDateRef}
                  type="datetime-local"
                  data-testid="tasks-create-enddate"
                  value={endDate}
                  aria-invalid={fieldErrors.endDate ? true : undefined}
                  aria-describedby={
                    fieldErrors.endDate
                      ? "tasks-create-enddate-hint tasks-create-enddate-error"
                      : "tasks-create-enddate-hint"
                  }
                  onChange={(event) => {
                    setEndDate(event.target.value)
                    clearFieldError("endDate")
                  }}
                  className="input input-sm"
                />
                <span id="tasks-create-enddate-hint" className="text-xs text-muted">{t("tasks.create.endDateHint")}</span>
                {fieldErrors.endDate ? (
                  <span id="tasks-create-enddate-error" className="text-xs text-error">{t(fieldErrors.endDate)}</span>
                ) : null}
              </label>
            </>
          ) : null}
          <p className="text-xs text-muted">{t("tasks.create.notificationNote")}</p>
          <p id="tasks-create-submit-hint" className="text-xs text-muted">{submitHint}</p>
          <button
            type="submit"
            data-testid="tasks-create-submit"
            disabled={submitDisabled}
            aria-describedby="tasks-create-submit-hint"
            className="btn btn-primary btn-sm self-start pointer-coarse:min-h-11"
          >
            {t("tasks.create.submit")}
          </button>
        </form>
  )
}
