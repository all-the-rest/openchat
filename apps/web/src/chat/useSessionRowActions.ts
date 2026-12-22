import { useNavigate } from "react-router-dom"

/** The slice of the sessions store the sidebar row menu mutates. */
export interface SessionRowMutations {
  rename?: (sessionID: string, title: string) => Promise<unknown>
  remove?: (sessionID: string) => Promise<unknown>
  setFlags?: (sessionID: string, flags: { pinned?: boolean; archived?: boolean }) => Promise<unknown>
}

/**
 * Row-menu mutations shared by the sidebar rows (#208): the same sessions
 * store as the header menu, so every surface updates in place. The boolean
 * result matches `ChatMenu` - false keeps the panel open with a reason.
 * Deleting the open chat also leaves its route instead of pointing at a
 * session that no longer exists.
 */
export function useSessionRowActions({
  rename,
  remove,
  setFlags,
  activeSessionID,
}: SessionRowMutations & { activeSessionID?: string }) {
  const navigate = useNavigate()

  const renameRow = async (sessionID: string, title: string) => {
    if (!rename) return false
    try {
      await rename(sessionID, title)
      return true
    } catch {
      return false
    }
  }

  const setPinnedRow = async (sessionID: string, pinned: boolean) => {
    if (!setFlags) return false
    try {
      await setFlags(sessionID, { pinned })
      return true
    } catch {
      return false
    }
  }

  // Archiving never navigates from the sidebar: the row leaves the list and
  // stays reachable through search, like the header menu's archived state.
  const archiveRow = async (sessionID: string) => {
    if (!setFlags) return false
    try {
      await setFlags(sessionID, { archived: true })
      return true
    } catch {
      return false
    }
  }

  const deleteRow = async (sessionID: string) => {
    if (!remove) return false
    const wasActive = sessionID === activeSessionID
    try {
      await remove(sessionID)
      if (wasActive) navigate("/")
      return true
    } catch {
      return false
    }
  }

  return { renameRow, setPinnedRow, archiveRow, deleteRow }
}
