import { useEffect, useRef } from "react"
import type { McpServerEvent } from "@openchat/contracts"
import { useT } from "../i18n/provider"

export type EventsStatus = "idle" | "loading" | "ready" | "error" | "unsupported"
export type ServersStatus = "idle" | "loading" | "ready" | "error"

/** An event can start a schedule only when it pushes and needs no args. */
export function eventIsSelectable(event: McpServerEvent): boolean {
  return event.delivery.includes("push") && event.requiresArgs !== true
}

interface ScheduleEventFieldsProps {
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
 * Event-trigger fields of the schedule form (#72): pick a server, list its
 * watched events, then pick one — listing starts no monitoring. Only push
 * events without required args are selectable; the rest render disabled
 * with the reason (Hans would reject them at creation).
 */
export function ScheduleEventFields({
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
}: ScheduleEventFieldsProps) {
  const t = useT()
  const radioRefs = useRef(new Map<string, HTMLInputElement | null>())
  const loadingRef = useRef<HTMLParagraphElement | null>(null)
  const serverSelectRef = useRef<HTMLSelectElement | null>(null)
  const selectable = events.filter(eventIsSelectable)
  const readySignature = events.map((event) => event.name).join("\n")
  const focusedReadyRef = useRef<string | null>(null)

  // Busy: park focus on the loading status instead of the disabled button.
  useEffect(() => {
    if (eventsStatus === "loading") {
      focusedReadyRef.current = null
      loadingRef.current?.focus()
    }
  }, [eventsStatus])

  // Ready: move focus into the picker (first selectable option, else the
  // server select) — the ready count is announced in the status region.
  // Guarded by the event-list signature so later form keystrokes never
  // steal focus back into the picker.
  useEffect(() => {
    if (eventsStatus !== "ready" || focusedReadyRef.current === readySignature) return
    focusedReadyRef.current = readySignature
    const first = selectable[0]
    if (first) radioRefs.current.get(first.name)?.focus()
    else serverSelectRef.current?.focus()
  }, [eventsStatus, readySignature, selectable])

  return (
    <div className="flex flex-col gap-2" data-testid="tasks-create-event-fields">
      {serversStatus === "error" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" data-testid="tasks-create-event-servers-error" className="text-sm text-error">
            {t("tasks.create.serversFailed")}
          </p>
          <button
            type="button"
            data-testid="tasks-create-event-servers-retry"
            onClick={onRetryServers}
            className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
          >
            {t("tasks.retry")}
          </button>
        </div>
      ) : null}
      <label className="flex flex-col gap-1 text-sm">
        {t("tasks.create.eventServer")}
        <select
          ref={serverSelectRef}
          data-testid="tasks-create-event-server"
          value={eventServer}
          disabled={eventsStatus === "loading" || serversStatus === "loading"}
          onChange={(event) => onServerChange(event.target.value)}
          className="select select-sm"
        >
          {serverNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        data-testid="tasks-create-events-list"
        disabled={eventServer.length === 0 || eventsStatus === "loading" || serversStatus === "error"}
        onClick={onListEvents}
        className="btn btn-ghost btn-sm self-start pointer-coarse:min-h-11"
      >
        {t("tasks.create.listEvents")}
      </button>
      <p className="text-xs text-muted">{t("tasks.create.eventHint")}</p>
      {eventsStatus === "loading" ? (
        <p
          ref={loadingRef}
          tabIndex={-1}
          role="status"
          data-testid="tasks-create-events-loading"
          className="text-sm text-muted"
        >
          {t("tasks.create.eventsLoading")}
        </p>
      ) : eventsStatus === "unsupported" ? (
        <p role="status" data-testid="tasks-create-events-unsupported" className="text-sm text-muted">
          {t("tasks.create.eventsUnsupported")}
        </p>
      ) : eventsStatus === "error" ? (
        <p role="alert" data-testid="tasks-create-events-error" className="text-sm text-error">
          {t("tasks.create.eventsFailed")}
        </p>
      ) : eventsStatus === "ready" && events.length === 0 ? (
        <p role="status" data-testid="tasks-create-events-empty" className="text-sm text-muted">
          {t("tasks.create.eventsEmpty")}
        </p>
      ) : eventsStatus === "ready" ? (
        <>
          <p role="status" data-testid="tasks-create-events-ready" className="text-sm text-muted">
            {t("tasks.create.eventsReady", { count: selectable.length })}
          </p>
          <fieldset className="flex flex-col gap-1">
            <legend>{t("tasks.create.eventsWatched")}</legend>
            {events.map((event) => {
              const canPick = eventIsSelectable(event)
              const reason = !event.delivery.includes("push")
                ? t("tasks.create.eventNotPush")
                : event.requiresArgs === true
                  ? t("tasks.create.eventNeedsArgs")
                  : null
              return (
                <label key={event.name} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="tasks-event"
                    data-testid="tasks-create-event-option"
                    ref={(node) => { radioRefs.current.set(event.name, node) }}
                    value={event.name}
                    disabled={!canPick}
                    checked={selectedEvent === event.name}
                    onChange={() => onSelectEvent(event.name)}
                  />
                  <span className="min-w-0 break-words">
                    {event.name}
                    {event.description ? (
                      <span className="block text-xs text-muted">{event.description}</span>
                    ) : null}
                    {event.delivery.length > 0 ? (
                      <span className="block text-xs text-muted">
                        {t("tasks.create.eventDelivery", { text: event.delivery.join(", ") })}
                      </span>
                    ) : null}
                    {reason ? <span className="block text-xs text-muted">{reason}</span> : null}
                  </span>
                </label>
              )
            })}
          </fieldset>
        </>
      ) : null}
    </div>
  )
}
