import { useEffect, useRef, useState } from "react"
import { namedPresetListSchema, namedPresetNameSchema, type NamedPresetList, type SessionCapabilityView, type CreateCapabilities } from "@openchat/contracts"
import { request, ApiError } from "../api/transport"
import { useT } from "../i18n/provider"
import { scopedKey } from "../storage/scope"
import { snapshotProjectPreset } from "./projectPresetSnapshot"

const endpoint = "/api/project-capability-preset/named"
const scopeKey = "openchat.project-capability-preset.v1"

export function NamedCapabilityPresets({ account, view, disabled, onRecall }: {
  account: string; view: SessionCapabilityView | null; disabled: boolean
  onRecall?: (next: CreateCapabilities) => boolean
}) {
  const t = useT()
  const [state, setState] = useState<NamedPresetList | null>(null)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<"conflict" | "failed" | null>(null)
  const [recalled, setRecalled] = useState<{ name: string; ok: boolean } | null>(null)
  const controller = useRef<AbortController | null>(null)
  const heading = useRef<HTMLParagraphElement>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const scopeMatches = () => scopedKey(scopeKey) === `openchat.user:${account}:${scopeKey}`
  const current = view && snapshotProjectPreset(view)
  const validName = namedPresetNameSchema.safeParse(name).success
  const allowed = new Set(view?.supported ? view.catalog.map(row => row.metadata.id) : [])

  const update = async (choice?: { name: string; preset: CreateCapabilities | null }) => {
    if (busy || controller.current || !scopeMatches() || (choice && !state)) return
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setFailed(null)
    setRecalled(null)
    try {
      if (choice) {
        await request<unknown>(endpoint, { method: "PUT", signal: abort.signal,
          body: JSON.stringify({ expectedRevision: state?.revision, ...choice }) })
      }
      if (abort.signal.aborted || !scopeMatches()) return
      const result = namedPresetListSchema.parse(await request<unknown>(endpoint, { signal: abort.signal }))
      if (!abort.signal.aborted && scopeMatches()) {
        setState(result)
        if (choice) heading.current?.focus()
      }
    } catch (error) {
      if (!abort.signal.aborted && scopeMatches()) {
        setState(null)
        setFailed(error instanceof ApiError && error.status === 409 ? "conflict" : "failed")
      }
    } finally { if (controller.current === abort) { controller.current = null; if (!abort.signal.aborted && scopeMatches()) setBusy(false) } }
  }

  return <section aria-label={t("capabilities.namedPresetTitle")} className="flex flex-col gap-1 border-b border-subtle pb-2">
    <p ref={heading} tabIndex={-1} className="text-sm font-medium">{t("capabilities.namedPresetTitle")}</p>
    <p className="text-xs text-muted">{t("capabilities.namedPresetHint")}</p>
    <button className="btn btn-ghost btn-xs self-start" type="button" disabled={busy || disabled} onClick={() => void update()}>{t("capabilities.namedPresetLoad")}</button>
    {busy ? <p role="status" className="text-xs">{t("app.loading")}</p> : null}
    {failed ? <p role="alert" className="text-xs text-error">{t(failed === "conflict" ? "capabilities.serverPresetConflict" : "capabilities.serverPresetFailed")}</p> : null}
    {state && !busy ? <>
      <label className="text-xs">{t("capabilities.namedPresetName")}
        <input className="w-full rounded-row border border-subtle bg-surface px-2 py-1" value={name} maxLength={64} onChange={event => setName(event.target.value)} />
      </label>
      <button className="btn btn-ghost btn-xs self-start" type="button"
        disabled={disabled || !validName || !current || (state.presets.length >= 8 && !state.presets.some(entry => entry.name === name))}
        onClick={() => current && void update({ name, preset: current })}>{t("capabilities.namedPresetSave")}</button>
      {state.presets.map(entry => {
        const preview = { version: 1 as const, activate: entry.preset.activate.filter(id => allowed.has(id)), suppress: entry.preset.suppress.filter(id => allowed.has(id)) }
        const unavailable = entry.unavailable + entry.preset.activate.length + entry.preset.suppress.length - preview.activate.length - preview.suppress.length
        return <div key={entry.name} role="group" aria-label={entry.name} className="border-t border-subtle py-1">
          <p className="text-xs font-medium">{entry.name}</p>
          {view?.supported ? <label className="text-xs">{t("capabilities.presetPreview")}
            <textarea readOnly value={JSON.stringify(preview, null, 2)} className="w-full rounded-row border border-subtle bg-surface px-2 py-1 font-mono text-xs" rows={3} />
          </label> : null}
          {unavailable && view?.supported ? <p className="text-xs">{t("capabilities.serverPresetUnavailable", { count: unavailable })}</p> : null}
          {onRecall && current ? <button type="button" className="btn btn-ghost btn-xs"
            disabled={disabled || !scopeMatches()} onClick={() => {
              if (!scopeMatches()) return
              setRecalled({ name: entry.name, ok: onRecall(preview) })
            }}>{t("capabilities.namedPresetRecall")}</button> : null}
          {recalled?.name === entry.name ? <p role={recalled.ok ? "status" : "alert"} className="text-xs">
            {t(recalled.ok ? "capabilities.namedPresetRecalled" : "capabilities.presetFailed")}
          </p> : null}
          <button type="button" className="btn btn-ghost btn-xs" disabled={disabled} onClick={() => void update({ name: entry.name, preset: null })}>{t("capabilities.namedPresetRemove")}</button>
        </div>
      })}
    </> : null}
  </section>
}
