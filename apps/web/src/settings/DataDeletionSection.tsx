import { DELETE_ALL_DATA_CONFIRM, type DeleteAllDataArea } from "@openchat/contracts"
import { useState } from "react"
import { api } from "../api/client"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"

type Phase = "idle" | "pending" | "success" | "partial" | "error"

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

/**
 * Destructive section of `/settings/data` (#109). The exact confirmation token
 * is a contract constant rendered through a message variable, never a literal
 * UI string. A refused, failed or partial deletion never claims success: the
 * status region reports it and the instance stays usable for a retry.
 */
export function DataDeletionSection() {
  const t = useT()
  const [value, setValue] = useState("")
  const [phase, setPhase] = useState<Phase>("idle")
  const [failed, setFailed] = useState<DeleteAllDataArea[]>([])
  const [skipped, setSkipped] = useState<DeleteAllDataArea[]>([])
  const pending = phase === "pending"

  const run = async () => {
    if (pending || value !== DELETE_ALL_DATA_CONFIRM) return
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

  return (
    <section
      data-testid="data-delete-section"
      className="rounded-card border border-error/40 bg-surface p-4"
    >
      <h3 className="text-lg font-semibold outline-none">{t("settings.dataDeleteTitle")}</h3>
      <p className="mt-1 text-sm text-error">{t("settings.dataDeleteWarning")}</p>
      <p className="mt-2 text-sm text-muted">{t("settings.dataDeleteReminder")}</p>
      <div className="mt-2 flex flex-wrap gap-3">
        <a
          href="/api/memory/export"
          download
          data-testid="data-delete-memory-link"
          className="link min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteMemoryLink")}
        </a>
        <a
          href="/library"
          data-testid="data-delete-artifacts-link"
          className="link min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteArtifactsLink")}
        </a>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <label htmlFor="data-delete-confirm" className="text-sm">
          {t("settings.dataDeleteLabel", { token: DELETE_ALL_DATA_CONFIRM })}
        </label>
        <input
          id="data-delete-confirm"
          data-testid="data-delete-confirm"
          type="text"
          value={value}
          disabled={pending}
          placeholder={t("settings.dataDeletePlaceholder")}
          onChange={(event) => setValue(event.target.value)}
          className="input input-bordered min-h-11 w-full max-w-xs"
        />
        <button
          type="button"
          data-testid="data-delete-button"
          disabled={value !== DELETE_ALL_DATA_CONFIRM || pending}
          aria-busy={pending}
          onClick={() => void run()}
          className="btn btn-error btn-sm w-fit min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteButton")}
        </button>
      </div>

      <p
        data-testid="data-delete-status"
        role={phase === "error" || phase === "partial" ? "alert" : "status"}
        aria-live={phase === "error" || phase === "partial" ? undefined : "polite"}
        className={`min-h-5 mt-2 text-sm outline-none ${phase === "error" || phase === "partial" ? "text-error" : phase === "success" ? "text-success" : "text-muted"}`}
      >
        {message}
      </p>
      {phase === "success" && (
        <button
          type="button"
          data-testid="data-delete-reload"
          onClick={() => window.location.reload()}
          className="btn btn-outline btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteReload")}
        </button>
      )}
    </section>
  )
}
