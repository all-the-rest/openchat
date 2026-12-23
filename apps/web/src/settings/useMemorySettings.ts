import type { MemorySettings as MemorySettingsValue } from "@openchat/contracts"
import { useEffect, useState } from "react"
import { api } from "../api/client"
import { ApiError } from "../api/transport"
import { useT } from "../i18n/provider"

export type MemoryLoadStatus = "loading" | "ready" | "unsupported" | "error"

function isUnsupported(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
}

export interface MemorySettingsState {
  status: MemoryLoadStatus
  value: MemorySettingsValue
  busy: boolean
  saveFailed: boolean
  /** The saved note, already translated; empty while none. */
  announcement: string
  retry: () => void
  toggleShared: (next: boolean) => Promise<void>
}

/**
 * Shared-memory master switch state (#74), shared by the React view and the
 * Rune parity island. The BFF round-trip and the translated announcement stay
 * here; the views render the state and report the toggle intent.
 */
export function useMemorySettings(): MemorySettingsState {
  const t = useT()
  const [status, setStatus] = useState<MemoryLoadStatus>("loading")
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

  return {
    status,
    value,
    busy,
    saveFailed,
    announcement,
    retry: () => setReloadTick((tick) => tick + 1),
    toggleShared,
  }
}
