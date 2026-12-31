/**
 * The chat-files read/delete state for the session side panel (MV-09):
 * one fetch owner, so the toggle's count and the panel's list can never
 * disagree. Split from `ChatFiles.tsx` so `ChatPage` can import the hook
 * statically (for the panel toggle) without pulling the list markup into
 * its chunk. Switching sessions clears any pending-confirmation state,
 * so a dialog opened in one chat can never resurrect — or confirm a
 * delete — in the next.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import type { ChatFileInfo, ChatFilesResponse } from "@openchat/contracts"
import { api } from "../api/client"

type LoadStatus = "loading" | "ready" | "error"

export interface ChatFilesState {
  status: LoadStatus
  data: ChatFilesResponse | null
  loadedSession: string
  pendingDelete: ChatFileInfo | null
  deleting: boolean
  deleteFailed: boolean
  setPendingDelete: (file: ChatFileInfo | null) => void
  setDeleteFailed: (failed: boolean) => void
  reload: () => void
  retryLoad: () => void
  /** Resolves true when the pending file was deleted and a reload was issued. */
  confirmDelete: () => Promise<boolean>
}

export function useChatFiles(sessionID: string, version = 0): ChatFilesState {
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [data, setData] = useState<ChatFilesResponse | null>(null)
  const [loadedSession, setLoadedSession] = useState(sessionID)
  const [reloadToken, setReloadToken] = useState(0)
  const [pendingDelete, setPendingDelete] = useState<ChatFileInfo | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const alive = useRef(true)
  // Bumped when a session switch invalidates an in-flight delete (and at
  // each confirm), so a stale flight settling late cannot clear the new
  // chat's pending delete, report its failure, or clobber its `deleting`.
  const deleteFlight = useRef(0)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // A session switch discards the previous chat's confirmation state whole:
  // the dialog (if up) unmounts with this commit and Confirm can no longer
  // fire for a file of the old chat.
  const previousSession = useRef(sessionID)
  useEffect(() => {
    if (previousSession.current === sessionID) return
    previousSession.current = sessionID
    deleteFlight.current += 1
    setPendingDelete(null)
    setDeleting(false)
    setDeleteFailed(false)
  }, [sessionID])

  useEffect(() => {
    let cancelled = false
    void api
      .chatFiles(sessionID)
      .then((response) => {
        if (cancelled) return
        setData(response)
        setLoadedSession(sessionID)
        setStatus("ready")
      })
      .catch(() => {
        if (!cancelled) setStatus("error")
      })
    return () => {
      cancelled = true
    }
  }, [sessionID, reloadToken, version])

  const reload = useCallback(() => setReloadToken((value) => value + 1), [])

  const retryLoad = useCallback(() => {
    setStatus("loading")
    reload()
  }, [reload])

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return false
    const flight = (deleteFlight.current += 1)
    const target = pendingDelete
    setDeleting(true)
    setDeleteFailed(false)
    try {
      await api.deleteChatFile(sessionID, target.name)
      if (!alive.current || flight !== deleteFlight.current) return false
      setPendingDelete(null)
      reload()
      return true
    } catch {
      if (alive.current && flight === deleteFlight.current) setDeleteFailed(true)
      return false
    } finally {
      if (alive.current && flight === deleteFlight.current) setDeleting(false)
    }
  }

  return {
    status,
    data,
    loadedSession,
    pendingDelete,
    deleting,
    deleteFailed,
    setPendingDelete,
    setDeleteFailed,
    reload,
    retryLoad,
    confirmDelete,
  }
}
