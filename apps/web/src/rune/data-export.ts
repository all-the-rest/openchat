import type { Message, SessionInfo } from "@openchat/contracts"
import { api } from "../api/client"
import { saveBlob } from "../artifacts/files"
import { buildChatMarkdown, chatFilename, type ChatExportInput } from "../chat/export"
import { translate, type Locale, type MessageKey } from "../i18n"

export type DataExportIntent = { scope: "all" } | { scope: "session"; sessionID: string }
export type DataExportResult = "done" | "error"

interface ExportDependencies {
  listSessions(): Promise<Pick<SessionInfo, "id" | "title" | "created">[]>
  listMessages(sessionID: string): Promise<Message[]>
  saveBlob: typeof saveBlob
}

function wording(locale: Locale): Pick<ChatExportInput, "labels" | "toolStatus"> {
  const t = (key: MessageKey) => translate(locale, key)
  return {
    labels: {
      date: t("chat.export.date"),
      user: t("chat.youSaid"),
      assistant: t("chat.assistantSaid"),
      system: t("chat.export.system"),
      tool: t("chat.export.tool"),
      artifact: t("chat.export.artifact"),
      artifactNote: t("chat.export.artifactNote"),
      untitled: t("session.untitled"),
    },
    toolStatus: (status) => t(`tool.status.${status}`),
  }
}

function validID(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id)
}

function parseIntent(value: unknown): DataExportIntent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const keys = Object.keys(value)
  if (!keys.includes("scope") || !("scope" in value)) return null
  if (value.scope === "all" && keys.length === 1) return { scope: "all" }
  if (value.scope !== "session" || keys.length !== 2 || !keys.includes("sessionID")) return null
  const id = "sessionID" in value && value.sessionID
  return validID(id) ? { scope: "session", sessionID: id } : null
}

/** Keep one instance per bridge so session and aggregate downloads share the same lock. */
export function createDataExport(
  deps: ExportDependencies = { listSessions: api.listSessions, listMessages: api.listMessages, saveBlob },
) {
  let busy = false
  return async (value: unknown, locale: Locale): Promise<DataExportResult> => {
    if (busy) return "error"
    busy = true
    try {
      const intent = parseIntent(value)
      if (!intent) return "error"
      const listed = await deps.listSessions()
      if (new Set(listed.map(({ id }) => id)).size !== listed.length) return "error"
      const sessions = intent.scope === "all"
        ? listed
        : listed.filter((session) => session.id === intent.sessionID)
      if (!sessions.length) return "error"

      const { labels, toolStatus } = wording(locale)
      const documents: string[] = []
      let filename = "openchat-export-all.md"
      for (const session of sessions) {
        if (!validID(session.id)) return "error"
        const title = session.title || labels.untitled
        if (intent.scope === "session") filename = chatFilename(title)
        const messages = await deps.listMessages(session.id)
        documents.push(buildChatMarkdown({ title, created: session.created, messages, labels, toolStatus }))
      }
      deps.saveBlob(new Blob([documents.join("\n---\n\n")], { type: "text/markdown;charset=utf-8" }), filename)
      return "done"
    } catch {
      return "error"
    } finally {
      busy = false
    }
  }
}
