import type { MemorySettings as MemorySettingsValue } from "@openchat/contracts"
import { useEffect, useId, useState } from "react"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { ApiError } from "../api/transport"
import { useT } from "../i18n/provider"

type LoadStatus = "loading" | "ready" | "unsupported" | "error"

function isUnsupported(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
}

/**
 * Shared-memory master switch (#74) in Personalization. It is a real BFF
 * setting stored beside the fact store: off hides shared facts from agents
 * (the injected index and the agent's find/get reads), while the agent's own
 * notes stay available and the owner archive keeps showing every row. The
 * copy states the honesty rule: toggling never rewrites facts already saved,
 * and own notes are removed by deleting the agent or all data, not by this
 * switch.
 */
export function MemorySettings() {
  const t = useT()
  const fieldID = useId()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [value, setValue] = useState<MemorySettingsValue>({ sharedMemory: true })
  const [busy, setBusy] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [announcement, setAnnouncement] = useState("")
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let active = true
    setStatus("loading")
    setSaveFailed(false)
    void api.memorySettings().then(
      (settings) => {
        if (!active) return
        setValue(settings)
        setStatus("ready")
      },
      (error: unknown) => {
        if (!active) return
        setStatus(isUnsupported(error) ? "unsupported" : "error")
      },
    )
    return () => {
      active = false
    }
  }, [reloadTick])

  const toggleShared = async (next: boolean) => {
    if (busy || status !== "ready") return
    setBusy(true)
    setSaveFailed(false)
    setAnnouncement("")
    try {
      // The server answers with the stored value; a rejected save leaves the
      // switch at its previous position instead of pretending it moved.
      setValue(await api.setMemorySettings({ sharedMemory: next }))
      setAnnouncement(t("settings.memorySaved"))
    } catch {
      setSaveFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="memory-settings" className="mt-6">
      <h4 className="text-sm font-medium">{t("settings.memoryHeading")}</h4>
      <p className="mt-1 text-xs text-muted">{t("settings.memoryDescription")}</p>
      <p
        role="status"
        aria-live="polite"
        data-testid="memory-settings-status"
        className="min-h-5 text-sm outline-none"
      >
        {announcement}
      </p>

      {status === "loading" ? (
        <p className="text-sm text-muted">{t("settings.loading")}</p>
      ) : status === "unsupported" ? (
        <p data-testid="memory-settings-unsupported" className="text-sm text-muted">
          {t("settings.memoryUnsupported")}
        </p>
      ) : status === "error" ? (
        <div>
          <p role="alert" className="text-sm text-error">
            {t("settings.memoryLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="memory-settings-retry"
            onClick={() => setReloadTick((tick) => tick + 1)}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="mt-2 flex items-center gap-3">
            <input
              id={`${fieldID}-shared`}
              data-testid="memory-settings-shared"
              type="checkbox"
              className="toggle"
              checked={value.sharedMemory}
              disabled={busy}
              onChange={(event) => void toggleShared(event.target.checked)}
            />
            <label htmlFor={`${fieldID}-shared`} className="text-sm">
              {t("settings.memorySharedLabel")}
            </label>
          </div>
          {saveFailed ? (
            <p role="alert" className="mt-1 text-xs text-error">
              {t("settings.memorySaveFailed")}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted">{t("settings.memorySharedHint")}</p>
        </>
      )}

      <p className="mt-2 text-sm">
        <Link to="/memory" data-testid="memory-settings-archive" className="underline">
          {t("settings.memoryArchiveLink")}
        </Link>
      </p>
    </div>
  )
}
