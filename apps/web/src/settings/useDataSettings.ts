import type { SessionInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { saveBlob } from "../artifacts/files"
import { api } from "../api/client"
import { buildChatMarkdown, chatFilename } from "../chat/export"
import { useChatExportLabels } from "../chat/useMenuActions"
import { useT } from "../i18n/provider"
import { useSettleFocus } from "./useSettleFocus"

export type DataLoadStatus = "loading" | "ready" | "error"

export interface DataSettingsState {
  status: DataLoadStatus
  sessions: SessionInfo[]
  busyID: string | null
  exportAllBusy: boolean
  failed: boolean
  done: boolean
  /** Announcement for the status region, already translated. */
  announcement: string
  statusProps: ReturnType<typeof useSettleFocus>["statusProps"]
  titleOf: (session: SessionInfo) => string
  retry: (fallback?: () => HTMLElement | null) => void
  exportSession: (session: SessionInfo) => Promise<void>
  exportAll: () => Promise<void>
}

/**
 * Data sub-view state (#78), shared by the React view and the Rune parity
 * island: Markdown export over the surfaces that already exist. Per-session
 * export fetches the transcript through `GET /api/sessions/:id/messages` and
 * renders the exact document builder the chat menu downloads
 * (`chat/export.ts`, same slug filename); export-all aggregates those builders
 * over every chat the server lists into one download and fails honestly (no
 * partial download) when any chat cannot be read. `saveBlob` and the DOM focus
 * lifecycle stay here; a Rune island only renders the returned state and asks
 * for these actions.
 */
export function useDataSettings(): DataSettingsState {
  const t = useT()
  const { labels, toolStatus } = useChatExportLabels()
  const [status, setStatus] = useState<DataLoadStatus>("loading")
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

  const retry = (fallback?: () => HTMLElement | null) => {
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="data-retry"]') ?? fallback?.() ?? null,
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

  return {
    status,
    sessions,
    busyID,
    exportAllBusy,
    failed,
    done,
    announcement,
    statusProps,
    titleOf,
    retry,
    exportSession,
    exportAll,
  }
}
