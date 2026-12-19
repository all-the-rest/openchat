import type { PermissionDecision, PermissionRequest } from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { useEventStreamOrNull } from "../api/events"

/**
 * Whether a `permission.replied` event represents a real user denial. Hans
 * emits `expired`/`cancelled` outcomes without `decision`, and even a host that
 * includes `decision: "deny"` alongside `outcome: "expired"|"cancelled"` clears
 * the card without rendering a user-denial notice.
 */
export function isPermissionDenial(data: Record<string, unknown>): boolean {
  if (data.decision !== "deny") return false
  return data.outcome !== "expired" && data.outcome !== "cancelled"
}

export interface PermissionValue {
  requests: PermissionRequest[]
  pending: boolean
  busy: boolean
  failure: boolean
  reply: (requestID: string, decision: PermissionDecision) => Promise<boolean>
}

/**
 * Outstanding approvals of one session. The initial list survives a reload;
 * the event stream adds asks and removes them on a reply. A failed reply keeps
 * the card so the user can try a different decision.
 */
export function usePermissions(sessionID: string): PermissionValue {
  const [requests, setRequests] = useState<PermissionRequest[]>([])
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(false)
  const stream = useEventStreamOrNull()
  // Requests answered while the initial list is in flight: the list snapshot
  // may still contain them, so the merge below must not resurrect them.
  const repliedDuringLoad = useRef(new Set<string>())

  useEffect(() => {
    let active = true
    repliedDuringLoad.current = new Set()
    setRequests([])
    setFailure(false)
    void api.listPermissions(sessionID)
      .then((list) => {
        if (!active) return
        // The snapshot predates any ask that arrived meanwhile: merge it with
        // the event-added requests instead of replacing them, or a permission
        // raised during the load would silently vanish.
        const replied = repliedDuringLoad.current
        setRequests((current) => {
          const merged = list.filter((entry) => !replied.has(entry.id))
          for (const entry of current) {
            if (replied.has(entry.id)) continue
            if (!merged.some((candidate) => candidate.id === entry.id)) merged.push(entry)
          }
          return merged
        })
      })
      .catch(() => {
        if (active) setRequests([])
      })
    return () => {
      active = false
    }
  }, [sessionID])

  useEffect(() => {
    if (!stream) return
    return stream.subscribe((event) => {
      const data = event.data
      if (typeof data.sessionID === "string" && data.sessionID !== sessionID) return
      if (event.type === EVENT.permissionAsked) {
        const id = typeof data.id === "string" ? data.id : ""
        const tool = typeof data.tool === "string" ? data.tool : ""
        const action = typeof data.action === "string" ? data.action : ""
        if (!id || !tool || !action) return
        const resources = Array.isArray(data.resources)
          ? data.resources.filter((item): item is string => typeof item === "string")
          : []
        setRequests((current) =>
          current.some((request) => request.id === id)
            ? current
            : [...current, { id, sessionID, tool, action, resources }],
        )
      }
      if (event.type === EVENT.permissionReplied) {
        const requestID = typeof data.requestID === "string" ? data.requestID : ""
        if (requestID) {
          repliedDuringLoad.current.add(requestID)
          setRequests((current) => current.filter((entry) => entry.id !== requestID))
        }
      }
    })
  }, [stream, sessionID])

  const reply = useCallback(
    async (requestID: string, decision: PermissionDecision) => {
      setBusy(true)
      setFailure(false)
      try {
        await api.replyPermission(sessionID, requestID, decision)
        // The `permission.replied` event confirms it; removing here too keeps
        // the card from lingering when the stream is momentarily down.
        setRequests((current) => current.filter((entry) => entry.id !== requestID))
        return true
      } catch {
        setFailure(true)
        return false
      } finally {
        setBusy(false)
      }
    },
    [sessionID],
  )

  return { requests, pending: requests.length > 0, busy, failure, reply }
}
