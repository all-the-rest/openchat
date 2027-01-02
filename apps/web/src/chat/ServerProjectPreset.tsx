import { useEffect, useRef, useState } from "react"
import { projectPresetResponseSchema, type ProjectPresetResponse, type SessionCapabilityView, type CreateCapabilities } from "@openchat/contracts"
import { request, ApiError } from "../api/transport"
import { useT } from "../i18n/provider"
import { scopedKey } from "../storage/scope"
import { snapshotProjectPreset } from "./projectPresetSnapshot"

const endpoint = "/api/project-capability-preset"

export function ServerProjectPreset({ account, view, disabled }: { account: string; view: SessionCapabilityView | null; disabled: boolean }) {
  const t = useT()
  const [state, setState] = useState<ProjectPresetResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<"conflict" | "failed" | null>(null)
  const controller = useRef<AbortController | null>(null)
  const heading = useRef<HTMLParagraphElement>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const current = view && snapshotProjectPreset(view)
  const scopeMatches = () => scopedKey("openchat.project-capability-preset.v1") === `openchat.user:${account}:openchat.project-capability-preset.v1`
  const update = async (choice?: CreateCapabilities | null) => {
    if (busy || controller.current || !scopeMatches()) return
    if (choice !== undefined && !state) return
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setFailed(null)
    try {
      const raw = await request<unknown>(endpoint, choice === undefined ? { signal: abort.signal } :
        { method: "PUT", signal: abort.signal, body: JSON.stringify({ expectedRevision: state?.revision, preset: choice }) })
      const parsed = projectPresetResponseSchema.parse(raw)
      if (!abort.signal.aborted && scopeMatches()) {
        setState(parsed)
        if (choice !== undefined) heading.current?.focus()
      }
    } catch (error) {
      if (!abort.signal.aborted && scopeMatches()) {
        setState(null)
        setFailed(error instanceof ApiError && error.status === 409 ? "conflict" : "failed")
      }
    } finally { if (controller.current === abort) { controller.current = null; if (!abort.signal.aborted && scopeMatches()) setBusy(false) } }
  }

  // The host owner registry is a union across roles. Show only the current
  // selected chat's catalogue intersection.
  const allowed = new Set(view?.supported ? view.catalog.map(row => row.metadata.id) : [])
  const preview = state?.preset && { version: 1, activate: state.preset.activate.filter(id => allowed.has(id)), suppress: state.preset.suppress.filter(id => allowed.has(id)) }
  const availableCount = preview ? preview.activate.length + preview.suppress.length : 0
  const unavailable = state?.preset ? state.unavailable + state.preset.activate.length + state.preset.suppress.length - availableCount : 0

  return <section aria-label={t("capabilities.serverPresetTitle")} className="flex flex-col gap-1 border-b border-subtle pb-2">
    <p ref={heading} tabIndex={-1} className="text-sm font-medium">{t("capabilities.serverPresetTitle")}</p>
    <p className="text-xs text-muted">{t("capabilities.serverPresetHint")}</p>
    <button className="btn btn-ghost btn-xs self-start pointer-coarse:min-h-11" type="button" disabled={busy || disabled}
      onClick={() => void update()}>{t("capabilities.serverPresetLoad")}</button>
    {busy ? <p role="status" className="text-xs text-muted">{t("app.loading")}</p> : null}
    {failed ? <p role="alert" className="text-xs text-error">{t(failed === "conflict" ? "capabilities.serverPresetConflict" : "capabilities.serverPresetFailed")}</p> : null}
    {state && !busy ? <>
      {state.preset && view?.supported ? <>
        <label className="text-xs">{t("capabilities.presetPreview")}
          <textarea readOnly value={JSON.stringify(preview, null, 2)} className="w-full rounded-row border border-subtle bg-surface px-2 py-1 font-mono text-xs" rows={3} />
        </label>
        {unavailable ? <p className="text-xs">{t("capabilities.serverPresetUnavailable", { count: unavailable })}</p> : null}
      </> : null}
      <button className="btn btn-ghost btn-xs self-start pointer-coarse:min-h-11" type="button" disabled={disabled || !current}
        onClick={() => current && void update(current)}>{t("capabilities.serverPresetSave")}</button>
      {state.preset ? <button className="btn btn-ghost btn-xs self-start pointer-coarse:min-h-11" type="button" disabled={disabled}
        onClick={() => void update(null)}>{t("capabilities.serverPresetClear")}</button> : null}
    </> : null}
  </section>
}
