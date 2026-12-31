import { EVENT } from "@openchat/contracts"
import { useCallback, useEffect, useState } from "react"
import { useEventStreamOrNull } from "../api/events"
import { ApiError } from "../api/transport"
import { useT } from "../i18n/provider"
import { useSessions } from "./sessions"

/**
 * Pause/resume wiring of the chat page (#73), extracted so `ChatPage` stays
 * inside the file budget. Pause goes through the sessions provider like the
 * pin/archive flags; a runtime `501` (`unsupported`) withdraws the menu
 * item for the rest of this page mount, exactly like the pin precedent, and
 * a `429` surfaces its `Retry-After` seconds to the menu.
 */
export function useChatPause(sessionID: string) {
  const { setPaused, applyPaused: applyPushedPaused, refresh } = useSessions()
  const [pauseWithdrawn, setPauseWithdrawn] = useState(false)
  const [pauseRetryAfter, setPauseRetryAfter] = useState<number | undefined>(undefined)
  const stream = useEventStreamOrNull()

  const applyPaused = useCallback(
    async (paused: boolean) => {
      setPauseRetryAfter(undefined)
      try {
        await setPaused(sessionID, paused)
        return true
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.status === 501 || error.code === "unsupported")
        ) {
          setPauseWithdrawn(true)
        } else if (error instanceof ApiError && error.status === 429) {
          setPauseRetryAfter(error.retryAfter ?? 60)
        }
        return false
      }
    },
    [setPaused, sessionID],
  )

  // Freshness (#73 fix round): the sessions provider sits outside the event
  // stream, but this page is inside it. A `session.updated` for the open
  // chat whose fields include `paused` (another tab/device paused or
  // resumed it) applies the pushed value directly (#64 follow-up: Hans sends
  // it since hans#73); a host without values falls back to a list re-read.
  // Same-tab pause/resume already lands in the provider row returned by the
  // write itself.
  const subscribe = stream?.subscribe
  useEffect(() => {
    if (!subscribe) return
    return subscribe((event) => {
      if (event.type !== EVENT.sessionUpdated) return
      if (event.data.sessionID !== sessionID) return
      const fields = event.data.fields
      if (!Array.isArray(fields) || !fields.includes("paused")) return
      const paused = event.data.paused
      if (typeof paused === "boolean") applyPushedPaused(sessionID, paused)
      else void refresh()
    })
  }, [subscribe, sessionID, refresh, applyPushedPaused])

  return { applyPaused, pauseWithdrawn, pauseRetryAfter }
}

/** The `Paused` badge next to the chat title while the chat is paused. */
export function PausedBadge() {
  const t = useT()
  return (
    <span
      data-testid="chat-paused-badge"
      className="badge badge-sm ms-2 shrink-0 align-middle border border-subtle text-xs text-muted"
    >
      {t("chat.pausedBadge")}
    </span>
  )
}

/** Composer-area hint while the chat is paused: sends are refused (409). */
export function PausedComposerHint() {
  const t = useT()
  return (
    <p role="status" data-testid="chat-paused-hint" className="mb-2 px-1 text-xs text-muted">
      {t("chat.pauseComposerHint")}
    </p>
  )
}
