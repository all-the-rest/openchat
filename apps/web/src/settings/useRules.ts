import type { CustomRule } from "@openchat/contracts"
import { useEffect, useState } from "react"
import { api } from "../api/client"
import { ApiError } from "../api/transport"
import {
  EMPTY_DRAFT,
  draftActionPattern,
  retryAfterSeconds,
  validateDraft,
  type Draft,
  type DraftFieldError,
} from "./ruleDraft"

function isUnsupported(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
}

/** `invalid` carries the field the view must focus; `saved` the row to return to. */
export type SaveOutcome =
  | { kind: "invalid"; field: DraftFieldError["field"] }
  | { kind: "saved"; wasEditingID: string | null }

/** The settle targets after a delete; `undefined` means nothing to settle. */
export interface RemoveOutcome {
  fallbackIndex?: number
  deleteFailed: boolean
}

export interface RulesState {
  rules: CustomRule[] | null
  unsupported: boolean
  loadFailed: boolean
  draft: Draft
  editingID: string | null
  confirmDeleteID: string | null
  fieldError: DraftFieldError | null
  saveFailed: boolean
  deleteFailed: boolean
  savedStale: boolean
  retryAfter: number | undefined
  busy: boolean
  /** Bumped whenever the draft is reset or re-seeded from a rule. */
  draftRevision: number
  /** Bumped after every settled delete, for the view's focus settle. */
  deleteTick: number
  reload: () => Promise<boolean>
  startEdit: (rule: CustomRule) => void
  cancelEdit: () => void
  changeDraft: (next: Draft) => void
  /** Saves the given draft (an island reports the whole draft) or the hook's. */
  save: (next?: Draft) => Promise<SaveOutcome | null>
  requestDelete: (id: string) => void
  cancelDelete: () => void
  remove: (id: string) => Promise<RemoveOutcome | null>
}

/**
 * Custom-rules state (#73), shared by the React editor and the Rune parity
 * island: the list, the draft, the CRUD round-trips with a re-read after
 * every write (a re-read failure is saved-but-stale) and the inline delete
 * confirmation. The focus lifecycle stays in the views.
 */
export function useRules(): RulesState {
  const [rules, setRules] = useState<CustomRule[] | null>(null)
  const [unsupported, setUnsupported] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [editingID, setEditingID] = useState<string | null>(null)
  const [confirmDeleteID, setConfirmDeleteID] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<DraftFieldError | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const [savedStale, setSavedStale] = useState(false)
  const [retryAfter, setRetryAfter] = useState<number | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [deleteTick, setDeleteTick] = useState(0)
  const [draftRevision, setDraftRevision] = useState(0)

  const reload = async (): Promise<boolean> => {
    try {
      const list = await api.listRules()
      setRules(list)
      setLoadFailed(false)
      return true
    } catch (error) {
      if (isUnsupported(error)) setUnsupported(true)
      else setLoadFailed(true)
      return false
    }
  }

  useEffect(() => {
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const clearDraft = () => {
    setDraftRevision((revision) => revision + 1)
    setEditingID(null)
    setDraft(EMPTY_DRAFT)
    setFieldError(null)
    setSaveFailed(false)
    setRetryAfter(undefined)
  }

  const startEdit = (rule: CustomRule) => {
    setDraftRevision((revision) => revision + 1)
    setEditingID(rule.id)
    setConfirmDeleteID(null)
    setFieldError(null)
    setSaveFailed(false)
    setRetryAfter(undefined)
    setDraft({
      tool: rule.actionPattern.tool ?? "",
      server: rule.actionPattern.server ?? "",
      resource: rule.actionPattern.resource ?? "",
      mode: rule.mode,
      note: rule.note ?? "",
    })
  }

  const cancelEdit = () => {
    clearDraft()
  }

  const changeDraft = (next: Draft) => {
    setDraft(next)
    setFieldError(null)
  }

  const save = async (next?: Draft): Promise<SaveOutcome | null> => {
    if (busy) return null
    const current = next ?? draft
    const invalid = validateDraft(current)
    if (invalid !== null) {
      setFieldError(invalid)
      return { kind: "invalid", field: invalid.field }
    }
    setFieldError(null)
    setBusy(true)
    setSaveFailed(false)
    setSavedStale(false)
    setRetryAfter(undefined)
    const wasEditingID = editingID
    const actionPattern = draftActionPattern(current)
    const note = current.note.trim()
    try {
      if (wasEditingID === null) {
        await api.createRule({
          actionPattern,
          mode: current.mode,
          ...(note.length > 0 ? { note } : {}),
        })
      } else {
        await api.updateRule(wasEditingID, {
          actionPattern,
          mode: current.mode,
          note: note.length > 0 ? note : null,
        })
      }
      // The write landed; clear the draft even if the re-read below fails.
      clearDraft()
      const refreshed = await reload()
      setSavedStale(!refreshed)
      return { kind: "saved", wasEditingID }
    } catch (error) {
      setRetryAfter(retryAfterSeconds(error))
      setSaveFailed(true)
      return null
    } finally {
      setBusy(false)
    }
  }

  const requestDelete = (id: string) => {
    setConfirmDeleteID(id)
    setDeleteFailed(false)
    setRetryAfter(undefined)
  }

  const cancelDelete = () => {
    setConfirmDeleteID(null)
  }

  const remove = async (id: string): Promise<RemoveOutcome | null> => {
    if (busy) return null
    const index = rules?.findIndex((rule) => rule.id === id) ?? 0
    setBusy(true)
    setDeleteFailed(false)
    setSavedStale(false)
    setRetryAfter(undefined)
    let outcome: RemoveOutcome
    try {
      await api.deleteRule(id)
      setConfirmDeleteID(null)
      if (editingID === id) clearDraft()
      const refreshed = await reload()
      setSavedStale(!refreshed)
      outcome = { fallbackIndex: index, deleteFailed: false }
    } catch (error) {
      setRetryAfter(retryAfterSeconds(error))
      setDeleteFailed(true)
      outcome = { deleteFailed: true }
    } finally {
      setBusy(false)
      setDeleteTick((tick) => tick + 1)
    }
    return outcome
  }

  return {
    rules,
    unsupported,
    loadFailed,
    draft,
    editingID,
    confirmDeleteID,
    fieldError,
    saveFailed,
    deleteFailed,
    savedStale,
    retryAfter,
    busy,
    draftRevision,
    deleteTick,
    reload,
    startEdit,
    cancelEdit,
    changeDraft,
    save,
    requestDelete,
    cancelDelete,
    remove,
  }
}
