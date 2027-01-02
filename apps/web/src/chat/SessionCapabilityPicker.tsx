import { useEffect, useId, useRef, useState } from "react"
import { useT } from "../i18n/provider"
import { useSessionCapabilities } from "./sessionCapabilities"
import { ProjectCapabilityPreset } from "./ProjectCapabilityPreset"
import type { SessionCapabilityView } from "@openchat/contracts"

export function SessionCapabilityPicker({ sessionID, disabled }: { sessionID: string; disabled: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const panelID = useId()
  return <section className="min-w-0 border-t border-subtle pt-1">
    <button type="button" className="btn btn-ghost btn-xs w-full justify-start pointer-coarse:min-h-11"
      aria-expanded={open} aria-controls={open ? panelID : undefined} data-testid="session-capabilities-trigger"
      onClick={() => setOpen(value => !value)}>{t("capabilities.title")}</button>
    {open ? <CapabilityPanel key={sessionID} sessionID={sessionID} disabled={disabled} panelID={panelID} /> : null}
  </section>
}

function CapabilityPanel({ sessionID, disabled, panelID }: { sessionID: string; disabled: boolean; panelID: string }) {
  const t = useT()
  const { view, pending, failure, refresh, select } = useSessionCapabilities(sessionID)
  const [filter, setFilter] = useState("")
  const [kind, setKind] = useState("all")
  const query = filter.trim().toLocaleLowerCase()
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { search.current?.focus() }, [])
  const rows = view?.catalog.filter(row => {
    const meta = row.metadata
    return (kind === "all" || (kind === "skill" ? meta.id.startsWith("skill:") : meta.id.startsWith("mcp:"))) &&
      (!query || `${meta.name} ${meta.id} ${meta.description}`.toLocaleLowerCase().includes(query))
  }) ?? []
  const unavailable = view?.supported === false || failure === "unavailable"
  const canEdit = Boolean(view?.supported) && !disabled && !pending
  // Keep the search and refresh controls mounted across reloads. Before a row
  // action starts, move focus to search rather than disabling the focused row.
  const change = (id: string, active: boolean) => {
    if (!canEdit) return
    search.current?.focus()
    void select(id, active)
  }
  return <div id={panelID} role="group" aria-label={t("capabilities.title")} data-testid="session-capabilities-panel" className="flex min-w-0 flex-col gap-2 p-1">
    <p className="text-xs text-muted">{t("capabilities.intent")}</p>
    <ProjectCapabilityPreset view={pending ? null : view} disabled={disabled || pending} />
    <label className="text-xs text-muted">{t("capabilities.search")}
      <input ref={search} type="search" value={filter} maxLength={128} onChange={event => setFilter(event.target.value)} className="w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm pointer-coarse:min-h-11" />
    </label>
    <label className="text-xs text-muted">{t("capabilities.kind")}
      <select value={kind} onChange={event => setKind(event.target.value)} className="w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm pointer-coarse:min-h-11">
        <option value="all">{t("capabilities.all")}</option>
        <option value="skill">{t("apps.skills")}</option>
        <option value="mcp">{t("capabilities.mcp")}</option>
      </select>
    </label>
    <button type="button" aria-disabled={pending} onClick={() => { if (!pending) refresh() }} className="btn btn-ghost btn-xs self-start pointer-coarse:min-h-11">{t("capabilities.refresh")}</button>
    {pending ? <p role="status" className="text-xs text-muted">{t("app.loading")}</p> : null}
    {unavailable ? <p role="status" className="text-xs text-muted">{t("capabilities.unavailable")}</p> : null}
    {failure && failure !== "unavailable" ? <p role="alert" className="text-xs text-error">{t(failure === "conflict" ? "capabilities.conflict" : "capabilities.failed")}</p> : null}
    {view?.supported && view.mode === "legacy" ? <p className="text-xs text-muted">{t("capabilities.legacy")}</p> : null}
    {view?.supported && !pending && !rows.length ? <p className="text-xs text-muted">{t("capabilities.empty")}</p> : null}
    <ul className="flex min-w-0 flex-col gap-2">
      {rows.map(row => <CapabilityRow key={row.metadata.id} row={row} canEdit={canEdit} change={change} />)}
    </ul>
  </div>
}

function CapabilityRow({ row, canEdit, change }: {
  row: SessionCapabilityView["catalog"][number]; canEdit: boolean; change: (id: string, active: boolean) => void
}) {
  const t = useT()
  const name = row.metadata.name.trim() || row.metadata.id
  return <li className="flex min-w-0 flex-col gap-1 border-b border-subtle pb-2">
    <span className="break-words text-sm font-medium">{name}</span>
    <span className="break-all text-xs text-muted">{row.metadata.id}</span>
    {row.metadata.description ? <span className="break-words text-xs text-muted">{row.metadata.description}</span> : null}
    <span className="text-xs">{t(row.override === "suppress" ? "capabilities.suppressed" : row.active ? "capabilities.active" : row.advertised ? "capabilities.advertised" : "capabilities.discoverable")}</span>
    <div className="flex flex-wrap gap-1">
      <button type="button" aria-disabled={!canEdit || row.override === "activate"} aria-label={t("capabilities.activateNamed", { name })}
        onClick={() => { if (canEdit && row.override !== "activate") change(row.metadata.id, true) }} className="btn btn-ghost btn-xs aria-disabled:opacity-50 pointer-coarse:min-h-11">{t("capabilities.activate")}</button>
      <button type="button" aria-disabled={!canEdit || row.override === "suppress"} aria-label={t("capabilities.suppressNamed", { name })}
        onClick={() => { if (canEdit && row.override !== "suppress") change(row.metadata.id, false) }} className="btn btn-ghost btn-xs aria-disabled:opacity-50 pointer-coarse:min-h-11">{t("capabilities.suppress")}</button>
    </div>
  </li>
}
