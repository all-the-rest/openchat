import { useRef, useState } from "react"
import { createCapabilitiesSchema, type CreateCapabilities, type SessionCapabilityView } from "@openchat/contracts"
import { useAuthOrNull } from "../auth/provider"
import { useT } from "../i18n/provider"
import { scopedKey, scopedStorage } from "../storage/scope"

const key = "openchat.project-capability-preset.v1"

/** Current single configured workspace, per signed-in account/browser. This
 * is preference metadata only, not a host capability change or grant. */
export function readProjectPreset(raw: string | null): CreateCapabilities | null {
  if (!raw || raw.length > 20000) return null
  try {
    const parsed = createCapabilitiesSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch { return null }
}

export function snapshotProjectPreset(view: SessionCapabilityView): CreateCapabilities | null {
  if (!view.supported || view.mode !== "native") return null
  const parsed = createCapabilitiesSchema.safeParse({
    version: 1,
    activate: view.catalog.filter(row => row.override === "activate").map(row => row.metadata.id),
    suppress: view.catalog.filter(row => row.override === "suppress").map(row => row.metadata.id),
  })
  return parsed.success ? parsed.data : null
}

export function ProjectCapabilityPreset({ view, disabled }: { view: SessionCapabilityView | null; disabled: boolean }) {
  const auth = useAuthOrNull()
  // Never create a legacy/unscoped key which a later account could inherit.
  if (auth?.status !== "authenticated" || !auth.user ||
    scopedKey(key) !== `openchat.user:${auth.user}:${key}`) return null
  return <PresetPanel key={auth.user} account={auth.user} view={view} disabled={disabled} />
}

function PresetPanel({ account, view, disabled }: { account: string; view: SessionCapabilityView | null; disabled: boolean }) {
  const t = useT()
  const [preset, setPreset] = useState<CreateCapabilities | null>(() => {
    try { return readProjectPreset(scopedStorage.getItem(key)) } catch { return null }
  })
  const [failed, setFailed] = useState(false)
  const heading = useRef<HTMLParagraphElement>(null)
  const current = view && snapshotProjectPreset(view)
  const save = (next: CreateCapabilities | null) => {
    try {
      if (scopedKey(key) !== `openchat.user:${account}:${key}`) { setFailed(true); return }
      if (next) scopedStorage.setItem(key, JSON.stringify(next))
      else { scopedStorage.removeItem(key); heading.current?.focus() }
      setPreset(next)
      setFailed(false)
    } catch { setFailed(true) }
  }
  const visible = view?.supported ? view.catalog.filter(row => preset?.activate.includes(row.metadata.id) || preset?.suppress.includes(row.metadata.id)) ?? [] : []
  // Derived metadata only: omit missing IDs rather than copying stale or
  // currently unavailable capabilities. Existing chat override remains unchanged.
  const preview = preset && { version: 1, activate: visible.filter(row => preset.activate.includes(row.metadata.id)).map(row => row.metadata.id),
    suppress: visible.filter(row => preset.suppress.includes(row.metadata.id)).map(row => row.metadata.id) }
  const differences = visible.filter(row => row.override !== (preset?.suppress.includes(row.metadata.id) ? "suppress" : "activate"))
  return <section className="flex flex-col gap-1 border-b border-subtle pb-2" aria-label={t("capabilities.presetTitle")}>
    <p ref={heading} tabIndex={-1} className="text-sm font-medium">{t("capabilities.presetTitle")}</p>
    <p className="text-xs text-muted">{t("capabilities.presetHint")}</p>
    <button className="btn btn-ghost btn-xs self-start pointer-coarse:min-h-11" type="button" disabled={disabled || !current}
      onClick={() => current && save(current)}>{t("capabilities.presetSave")}</button>
    {preset ? <>
      <p className="text-xs" role="status">{t("capabilities.presetCount", { count: preset.activate.length + preset.suppress.length })}</p>
      <ul className="text-xs">
        {visible.map(row => <li key={row.metadata.id}>{row.metadata.name || row.metadata.id}: {t(preset.suppress.includes(row.metadata.id) ? "capabilities.suppress" : "capabilities.activate")}</li>)}
      </ul>
      {view?.supported ? <>
        <p className="text-xs">{t("capabilities.presetDifference", { count: differences.length })}</p>
        <label className="text-xs">{t("capabilities.presetPreview")}
          <textarea readOnly value={JSON.stringify(preview, null, 2)} className="w-full rounded-row border border-subtle bg-surface px-2 py-1 font-mono text-xs" rows={3} />
        </label>
      </> : null}
      <button className="btn btn-ghost btn-xs self-start pointer-coarse:min-h-11" type="button" disabled={disabled} onClick={() => save(null)}>{t("capabilities.presetClear")}</button>
    </> : null}
    {failed ? <p role="alert" className="text-xs text-error">{t("capabilities.presetFailed")}</p> : null}
  </section>
}
