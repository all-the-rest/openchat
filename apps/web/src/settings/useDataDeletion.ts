import { DELETE_ALL_DATA_CONFIRM, type DeleteAllDataArea } from "@openchat/contracts"
import { useState } from "react"
import { api } from "../api/client"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"

export type DeletePhase = "idle" | "pending" | "success" | "partial" | "error"

/**
 * Stable area codes from the response, rendered through i18n only. Slice A of
 * #89 adds the BFF `pets` area; its localized label lands with the pets UI in
 * slice B, so an unlabelled area uses the existing fallback message.
 */
const AREA_LABELS: Partial<Record<DeleteAllDataArea, MessageKey>> = {
  sessions: "settings.dataDeleteArea.sessions",
  schedules: "settings.dataDeleteArea.schedules",
  companions: "settings.dataDeleteArea.companions",
  chatFiles: "settings.dataDeleteArea.chatFiles",
  artifacts: "settings.dataDeleteArea.artifacts",
  memory: "settings.dataDeleteArea.memory",
  push: "settings.dataDeleteArea.push",
}

export interface DataDeletionState {
  /** The contract token the user has to type, never a literal UI string. */
  token: string
  value: string
  setValue: (value: string) => void
  phase: DeletePhase
  pending: boolean
  /** The status message, already translated; empty while idle. */
  message: string
  /** Validates against the typed token, or the React-controlled one. */
  run: (token?: string) => Promise<void>
}

/**
 * Destructive delete-all state (#109), shared by the React view and the Rune
 * parity island. A refused, failed or partial deletion never claims success:
 * the status message reports it and the instance stays usable for a retry.
 * The BFF call stays here.
 */
export function useDataDeletion(): DataDeletionState {
  const t = useT()
  const [value, setValue] = useState("")
  const [phase, setPhase] = useState<DeletePhase>("idle")
  const [failed, setFailed] = useState<DeleteAllDataArea[]>([])
  const [skipped, setSkipped] = useState<DeleteAllDataArea[]>([])
  const pending = phase === "pending"

  const run = async (typed?: string) => {
    if (pending || (typed ?? value) !== DELETE_ALL_DATA_CONFIRM) return
    setPhase("pending")
    setFailed([])
    setSkipped([])
    try {
      const response = await api.deleteAllData()
      setSkipped(response.skipped ?? [])
      if (response.ok && !response.partial) {
        setPhase("success")
      } else {
        setFailed(response.failed)
        setPhase("partial")
      }
    } catch {
      setPhase("error")
    }
  }

  const areaNames = failed
    .map((area) => t(AREA_LABELS[area] ?? "settings.dataDeleteUnknownArea"))
    .join(", ")
  const skippedNames = skipped
    .map((area) => t(AREA_LABELS[area] ?? "settings.dataDeleteUnknownArea"))
    .join(", ")

  const message =
    phase === "pending"
      ? t("settings.dataDeletePending")
      : phase === "success"
        ? t("settings.dataDeleteSuccess")
        : phase === "partial"
          ? failed.length > 0
            ? t("settings.dataDeletePartial", { areas: areaNames })
            : t("settings.dataDeleteSkipped", { areas: skippedNames })
          : phase === "error"
            ? t("settings.dataDeleteFailed")
            : ""

  return {
    token: DELETE_ALL_DATA_CONFIRM,
    value,
    setValue,
    phase,
    pending,
    message,
    run,
  }
}
