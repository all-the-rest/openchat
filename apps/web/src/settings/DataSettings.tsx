import type { SessionInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { saveBlob } from "../artifacts/files"
import { api } from "../api/client"
import { buildChatMarkdown, chatFilename } from "../chat/export"
import { useChatExportLabels } from "../chat/useMenuActions"
import { useT } from "../i18n/provider"
import { DataDeletionSection } from "./DataDeletionSection"
import { useHeadingFocus, useSettleFocus } from "./useSettleFocus"

type LoadStatus = "loading" | "ready" | "error"

/**
 * Data sub-view (#78): Markdown export over the surfaces that already exist.
 * Per-session export fetches the transcript through `GET
 * /api/sessions/:id/messages` and renders the exact document builder the
 * chat menu downloads (`chat/export.ts`, same slug filename); export-all
 * aggregates those builders over every chat the server lists into one
 * download and fails honestly (no partial download) when any chat cannot
 * be read. The destructive delete-all section (#109) is a separate component
 * below; there is still no storage-location signal in the API.
 * Focus lifecycle (a11y fix round): an export parks focus on the
 * always-mounted status region while busy (button labels stay unchanged,
 * `aria-busy` carries the state) and settles displaced-only back to the
 * re-enabled invoker; Retry follows the same park/settle pattern.
 */
export function DataSettings() {
  const t = useT()
  const { labels, toolStatus } = useChatExportLabels()
  const headingRef = useHeadingFocus()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [busyID, setBusyID] = useState<string | null>(null)
  const [exportAllBusy, setExportAllBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [done, setDone] = useState(false)
  const busy = busyID !== null || exportAllBusy
  const busyMirror = useRef(busy)
  busyMirror.current = busy
  const statusMirror = useRef(status)
  statusMirror.current = status
  const { statusProps, park, settle } = useSettleFocus([status, busy, failed, done])

  const load = useCallback(() => {
    setStatus("loading")
    return api.listSessions().then(
      (value) => {
        setSessions(value)
        setStatus("ready")
      },
      () => setStatus("error"),
    )
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const titleOf = (session: SessionInfo) => session.title || labels.untitled

  const settleToExportButton = (testid: string, sessionID?: string) => {
    settle(
      () => {
        const buttons = document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)
        if (sessionID === undefined) return buttons[0] ?? null
        for (const button of buttons) {
          if (button.dataset.sessionId === sessionID) return button
        }
        return null
      },
      () => !busyMirror.current,
    )
  }

  const exportSession = async (session: SessionInfo) => {
    if (busy) return
    park()
    setBusyID(session.id)
    setFailed(false)
    setDone(false)
    try {
      const messages = await api.listMessages(session.id)
      const markdown = buildChatMarkdown({
        title: titleOf(session),
        created: session.created,
        messages,
        labels,
        toolStatus,
      })
      saveBlob(
        new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
        chatFilename(titleOf(session)),
      )
      setDone(true)
    } catch {
      setFailed(true)
    } finally {
      setBusyID(null)
      settleToExportButton("data-export-session", session.id)
    }
  }

  const exportAll = async () => {
    if (busy || sessions.length === 0) return
    park()
    setExportAllBusy(true)
    setFailed(false)
    setDone(false)
    try {
      const documents: string[] = []
      for (const session of sessions) {
        const messages = await api.listMessages(session.id)
        documents.push(
          buildChatMarkdown({
            title: titleOf(session),
            created: session.created,
            messages,
            labels,
            toolStatus,
          }),
        )
      }
      saveBlob(
        new Blob([documents.join("\n---\n\n")], { type: "text/markdown;charset=utf-8" }),
        "openchat-export-all.md",
      )
      setDone(true)
    } catch {
      setFailed(true)
    } finally {
      setExportAllBusy(false)
      settleToExportButton("data-export-all")
    }
  }

  const retry = () => {
    park()
    settle(
      () => document.querySelector<HTMLElement>('[data-testid="data-retry"]') ?? headingRef.current,
      () => statusMirror.current !== "loading",
    )
    void load()
  }

  // While a (possibly long) export-all is in flight the parked status
  // region announces that preparation started instead of sitting silent;
  // completion/failure copy replaces it when the flight settles.
  const announcement = failed
    ? t("settings.dataExportFailed")
    : done
      ? t("settings.dataExportDone")
      : busy
        ? t("settings.dataExportPreparing")
        : ""

  return (
    <div className="flex flex-col gap-6" data-testid="settings-data">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("settings.navData")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.dataDescription")}</p>
      </div>

      <p
        {...statusProps}
        role={failed ? "alert" : "status"}
        aria-live={failed ? undefined : "polite"}
        data-testid="data-status"
        className={`min-h-5 text-sm outline-none ${failed ? "text-error" : done ? "text-success" : "text-muted"}`}
      >
        {announcement}
      </p>

      {status === "loading" ? (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("settings.loading")}
        </p>
      ) : status === "error" ? (
        <div>
          <p role="alert" className="text-sm text-error">
            {t("settings.dataLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="data-retry"
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : sessions.length === 0 ? (
        <p className="text-sm text-muted">{t("settings.dataEmpty")}</p>
      ) : (
        <>
          <div>
            <button
              type="button"
              data-testid="data-export-all"
              disabled={busy}
              aria-busy={exportAllBusy}
              onClick={() => void exportAll()}
              className="btn btn-primary btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("settings.dataExportAll")}
            </button>
          </div>

          <ul className="flex flex-col gap-2">
            {sessions.map((session) => (
              <li
                key={session.id}
                data-testid="data-session-row"
                data-session-id={session.id}
                className="flex items-center justify-between gap-3 rounded-card border border-subtle bg-surface px-3 py-2"
              >
                <span className="min-w-0 truncate text-sm">{titleOf(session)}</span>
                <button
                  type="button"
                  data-testid="data-export-session"
                  data-session-id={session.id}
                  aria-label={`${t("chat.download")}: ${titleOf(session)}`}
                  disabled={busy}
                  aria-busy={busyID === session.id}
                  onClick={() => void exportSession(session)}
                  className="btn btn-ghost btn-sm min-h-11 shrink-0 lg:min-h-0 lg:pointer-coarse:min-h-11"
                >
                  {t("chat.download")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="text-xs text-muted">{t("settings.dataNote")}</p>
      <DataDeletionSection />
    </div>
  )
}
