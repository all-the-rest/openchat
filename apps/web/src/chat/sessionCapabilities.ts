import { capabilityIDSchema, capabilityRevisionSchema, capabilityExposureSchema, EVENT } from "@openchat/contracts"
import type { PatchCapabilities, SessionCapabilityView } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { request, ApiError } from "../api/transport"
import { useEventStreamOrNull } from "../api/events"

/** The BFF owns this session-scoped catalogue and selection. Never substitute
 * the owner-wide registry for the actual session's offer. */
export function readCapabilityView(raw: SessionCapabilityView): SessionCapabilityView {
  if (!raw || raw.version !== 1 || raw.activationIsIntent !== true || typeof raw.supported !== "boolean" ||
    (raw.mode === "native" ? !capabilityRevisionSchema.safeParse(raw.revision).success : raw.mode !== "legacy" || raw.revision !== null) ||
    !Array.isArray(raw.catalog) || raw.catalog.length > 1024) throw new Error("Invalid capability view")
  const ids = new Set<string>()
  for (const row of raw.catalog) {
    const meta = row?.metadata
    if (!meta || !capabilityIDSchema.safeParse(meta.id).success || ids.has(meta.id) ||
      typeof meta.name !== "string" || meta.name.length > 128 || typeof meta.description !== "string" || meta.description.length > 1024 ||
      !capabilityExposureSchema.safeParse(meta.exposure).success || !capabilityRevisionSchema.safeParse(meta.revision).success ||
      typeof row.active !== "boolean" || typeof row.advertised !== "boolean" ||
      !["inherit", "activate", "suppress"].includes(row.override) ||
      (raw.mode === "legacy" && (row.active || row.advertised || row.override !== "inherit"))) throw new Error("Invalid capability view")
    ids.add(meta.id)
  }
  return raw
}

export type CapabilityFailure = "unavailable" | "conflict" | "failed"
type Snapshot = { view: SessionCapabilityView | null; pending: boolean; failure: CapabilityFailure | null }
const empty: Snapshot = { view: null, pending: true, failure: null }
const endpoint = (id: string) => `/api/sessions/${encodeURIComponent(id)}/capabilities`

/** Mounted only in an explicitly opened existing-session picker. Reconciliation
 * is authoritative, never optimistic; a conflict reloads but never replays. */
export function useSessionCapabilities(sessionID: string) {
  const events = useEventStreamOrNull()
  const [snapshot, setSnapshot] = useState<Snapshot>(empty)
  const alive = useRef(false)
  const epoch = useRef(0)
  const available = useRef<SessionCapabilityView | null>(null)
  const busy = useRef(false)
  const refresh = useCallback(async (failure: CapabilityFailure | null = null) => {
    if (!alive.current || busy.current) return
    const ticket = ++epoch.current
    available.current = null
    setSnapshot(previous => ({ ...previous, pending: true, failure }))
    try {
      const view = readCapabilityView(await request<SessionCapabilityView>(endpoint(sessionID)))
      if (!alive.current || epoch.current !== ticket) return
      available.current = view
      setSnapshot({ view, pending: false, failure })
    } catch (error) {
      if (!alive.current || epoch.current !== ticket) return
      setSnapshot({ view: null, pending: false, failure: error instanceof ApiError && [401, 403, 404, 501].includes(error.status) ? "unavailable" : "failed" })
    }
  }, [sessionID])

  useEffect(() => {
    alive.current = true
    void refresh()
    return () => { alive.current = false; available.current = null; epoch.current++ }
  }, [refresh])
  const subscribe = events?.subscribe
  useEffect(() => subscribe?.(event => {
    if (event.type === EVENT.capabilityRegistryChanged ||
      (event.type === EVENT.sessionUpdated && event.data.sessionID === sessionID &&
        ("capabilityRevision" in event.data || (Array.isArray(event.data.fields) && event.data.fields.includes("capabilities"))))) void refresh()
  }), [refresh, sessionID, subscribe])
  const reconnect = events?.reconnect
  const seenReconnect = useRef(reconnect)
  useEffect(() => {
    if (seenReconnect.current !== reconnect) { seenReconnect.current = reconnect; void refresh() }
  }, [reconnect, refresh])

  const select = async (id: string, active: boolean) => {
    const view = available.current
    if (!alive.current || busy.current || !view?.supported || !view.catalog.some(row => row.metadata.id === id)) return
    busy.current = true
    available.current = null
    ++epoch.current
    setSnapshot(previous => ({ ...previous, pending: true, failure: null }))
    const body: PatchCapabilities = { version: 1, expectedRevision: view.revision, activate: active ? [id] : [], suppress: active ? [] : [id] }
    let failure: CapabilityFailure | null = null
    try { await request(endpoint(sessionID), { method: "PATCH", body: JSON.stringify(body) }) }
    catch (error) { failure = error instanceof ApiError && error.status === 409 ? "conflict" : "failed" }
    finally { busy.current = false; if (alive.current) await refresh(failure) }
  }
  return { ...snapshot, select, refresh: () => void refresh() }
}
