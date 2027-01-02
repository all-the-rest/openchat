/**
 * Composer attachment state. A file is uploaded as soon as it is selected, so
 * a type/size/quota rejection happens before the prompt is sent. The chip keeps
 * the server's stored name because that is what the reference block must use.
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import type { ChatFileInfo } from "@openchat/contracts"
import { api, ApiError } from "../api/client"

export interface Attachment {
  id: number
  name: string
  size: number
  status: "uploading" | "ready" | "error"
  /** Name returned by the server after normalisation and collision suffixes. */
  storedName?: string
  /** Stable BFF error code, mapped to i18n in the chip renderer. */
  errorCode?: string
}

function codeOf(error: unknown): string | undefined {
  return error instanceof ApiError ? error.code : undefined
}

export function useAttachments(sessionID: string | undefined, onUploaded: () => void) {
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const nextID = useRef(1)
  const scope = useRef(0)

  // A route change reuses the composer. Retire the previous flight before
  // paint, even if the user later returns to that same session.
  useLayoutEffect(() => {
    scope.current += 1
    setAttachments([])
    return () => { scope.current += 1 }
  }, [sessionID])

  const addFiles = useCallback(
    (files: readonly File[]) => {
      if (!sessionID || files.length === 0) return
      const flightScope = scope.current
      for (const file of files) {
        const id = nextID.current
        nextID.current += 1
        setAttachments((current) => [
          ...current,
          { id, name: file.name, size: file.size, status: "uploading" },
        ])
        void api
          .uploadChatFile(sessionID, file.name, file)
          .then((stored: ChatFileInfo) => {
            if (scope.current !== flightScope) return
            setAttachments((current) =>
              current.map((item) =>
                item.id === id
                  ? { ...item, status: "ready", storedName: stored.name }
                  : item,
              ),
            )
            onUploaded()
          })
          .catch((error: unknown) => {
            if (scope.current !== flightScope) return
            setAttachments((current) =>
              current.map((item) =>
                item.id === id
                  ? { ...item, status: "error", errorCode: codeOf(error) }
                  : item,
              ),
            )
          })
      }
    },
    [sessionID, onUploaded],
  )

  const addStoredFile = useCallback((file: ChatFileInfo) => {
    if (!sessionID) return
    const id = nextID.current
    nextID.current += 1
    setAttachments((current) => current.some((item) => item.storedName === file.name)
      ? current
      : [...current, { id, name: file.displayName, size: file.size, status: "ready", storedName: file.name }])
  }, [sessionID])

  const remove = useCallback((id: number) => {
    setAttachments((current) => current.filter((item) => item.id !== id))
  }, [])

  /**
   * Called after a successful send: the ready chips the send actually carried
   * are consumed, failed ones stay. `sentIDs` snapshots those chips at submit
   * time, so a chip added (and ready) during the POST flight survives the
   * settle with the preserved newer draft instead of being swept away (C2).
   * Without IDs the legacy sweep of every ready chip applies.
   */
  const clearSent = useCallback((sentIDs?: ReadonlySet<number>) => {
    setAttachments((current) =>
      current.filter((item) =>
        sentIDs === undefined
          ? item.status !== "ready"
          : !(item.status === "ready" && sentIDs.has(item.id)),
      ),
    )
  }, [])

  const uploading = attachments.some((item) => item.status === "uploading")
  const storedNames = attachments.flatMap((item) =>
    item.status === "ready" && item.storedName ? [item.storedName] : [],
  )

  return { attachments, uploading, storedNames, addFiles, addStoredFile, remove, clearSent }
}
