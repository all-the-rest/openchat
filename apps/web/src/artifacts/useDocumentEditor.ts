import type { DocumentConflictResponse, DocumentVersionResponse } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { documents as defaultEndpoints } from "../api/documents"
import type { DocumentEndpoints } from "../api/documents"
import type { DocumentOpenTarget } from "./documentPanel"

/**
 * Editor state for one document lineage, owned above the side panel so a draft
 * survives the panel closing (and the files view taking its place).
 *
 * The head is always `versions[0]` from the BFF lineage read: opening an old
 * part edits the current head, never the clicked version. The clicked version
 * only supplies the fallback source when the lineage read fails. Saves submit
 * the head's kind and title, the head as parent and the session (never a
 * message), so an owner edit can never fabricate an agent receipt.
 */

export type DocumentSaveFailure = "invalid" | "failed"

export interface DocumentEditorOptions {
  sessionID: string
  /** Injected in tests; the app uses the same-origin endpoint singleton. */
  endpoints?: DocumentEndpoints
  /** Reads one stored version's source; injected in tests. */
  readSource?: (contentID: string) => Promise<string | null>
}

export interface DocumentEditor {
  target: DocumentOpenTarget | null
  /** Newest first; `versions[0]` is the head. */
  versions: DocumentVersionResponse[]
  head: DocumentVersionResponse | null
  /** The head's saved source, i.e. what a discard returns to. */
  source: string
  draft: string
  dirty: boolean
  loading: boolean
  /** The head source could not be read: the panel shows a fixed error. */
  sourceError: boolean
  /** The lineage read failed: the clicked source is shown read-only. */
  readOnly: boolean
  readOnlySource: string | null
  conflict: DocumentConflictResponse | null
  /** Current head source, loaded for the conflict comparison. */
  conflictSource: string | null
  /** The conflict's current source could not be read. */
  conflictSourceError: boolean
  saving: boolean
  saveFailure: DocumentSaveFailure | null
  /** Version just written: the polite toolbar status. */
  savedVersion: number | null
  open(target: DocumentOpenTarget): void
  setDraft(text: string): void
  save(): Promise<void>
  saveOnTop(): Promise<void>
  loadCurrent(): Promise<void>
  restore(version: DocumentVersionResponse): Promise<void>
  /** Drops the unsaved text back to the head source (the discard action). */
  discard(): void
  retry(): void
}

async function defaultReadSource(contentID: string): Promise<string | null> {
  try {
    const blob = await api.artifactDownload(contentID)
    return await blob.text()
  } catch {
    return null
  }
}

export function useDocumentEditor(options: DocumentEditorOptions): DocumentEditor {
  const { sessionID } = options
  const endpoints = options.endpoints ?? defaultEndpoints
  const readSource = options.readSource ?? defaultReadSource

  const [target, setTarget] = useState<DocumentOpenTarget | null>(null)
  const [versions, setVersions] = useState<DocumentVersionResponse[]>([])
  const [source, setSource] = useState("")
  const [draft, setDraftState] = useState("")
  const [loading, setLoading] = useState(false)
  const [sourceError, setSourceError] = useState(false)
  const [readOnly, setReadOnly] = useState(false)
  const [readOnlySource, setReadOnlySource] = useState<string | null>(null)
  const [conflict, setConflict] = useState<DocumentConflictResponse | null>(null)
  const [conflictSource, setConflictSource] = useState<string | null>(null)
  const [conflictSourceError, setConflictSourceError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveFailure, setSaveFailure] = useState<DocumentSaveFailure | null>(null)
  const [savedVersion, setSavedVersion] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)

  const alive = useRef(true)
  const targetRef = useRef<DocumentOpenTarget | null>(null)
  const sourceRef = useRef("")
  const draftRef = useRef("")
  const savingRef = useRef(false)
  // Injected once per render, read through refs: an unstable injection (a test
  // fake built inline) must not reload the lineage or replay a save.
  const endpointsRef = useRef(endpoints)
  endpointsRef.current = endpoints
  const readSourceRef = useRef(readSource)
  readSourceRef.current = readSource

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // A session switch starts a new editor: a draft of the previous chat must
  // never be saved into the next chat's document.
  const previousSession = useRef(sessionID)
  useEffect(() => {
    if (previousSession.current === sessionID) return
    previousSession.current = sessionID
    targetRef.current = null
    sourceRef.current = ""
    draftRef.current = ""
    setTarget(null)
    setVersions([])
    setSource("")
    setDraftState("")
    setConflict(null)
    setConflictSource(null)
    setConflictSourceError(false)
    setSaveFailure(null)
    setSavedVersion(null)
    setSourceError(false)
    setReadOnly(false)
    setReadOnlySource(null)
    setLoading(false)
  }, [sessionID])

  const documentID = target?.documentID ?? null

  // One load per lineage (or retry): the lineage read picks the head, then the
  // head's source is downloaded. An untouched draft follows the head; an
  // edited one is kept. An empty/failed lineage read falls back to the clicked
  // version's source in a read-only view.
  useEffect(() => {
    if (!target || documentID === null) return
    const clicked = target
    let active = true
    setLoading(true)
    setSourceError(false)
    setReadOnly(false)
    setReadOnlySource(null)
    setConflict(null)
    setConflictSource(null)
    setConflictSourceError(false)
    setSaveFailure(null)
    void (async () => {
      const lineage = await endpointsRef.current.listDocumentVersions(documentID)
      if (!active) return
      const head = lineage[0] ?? null
      if (!head) {
        const fallback = await readSourceRef.current(clicked.contentID)
        if (!active) return
        setReadOnly(true)
        setReadOnlySource(fallback)
        setLoading(false)
        return
      }
      const text = await readSourceRef.current(head.contentID)
      if (!active) return
      setVersions(lineage)
      if (text !== null) {
        const untouched = draftRef.current === sourceRef.current
        sourceRef.current = text
        setSource(text)
        if (untouched) {
          draftRef.current = text
          setDraftState(text)
        }
      } else {
        setSourceError(true)
      }
      setLoading(false)
    })()
    return () => {
      active = false
    }
    // `target` is read through the ref-like capture above: reopening the same
    // lineage keeps the draft and must not reload over it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentID, attempt])

  const open = useCallback((next: DocumentOpenTarget) => {
    const sameLineage = targetRef.current?.documentID === next.documentID
    targetRef.current = next
    setTarget(next)
    if (sameLineage) return
    sourceRef.current = ""
    draftRef.current = ""
    setVersions([])
    setSource("")
    setDraftState("")
    setConflict(null)
    setConflictSource(null)
    setConflictSourceError(false)
    setSaveFailure(null)
    setSavedVersion(null)
    setSourceError(false)
    setReadOnly(false)
    setReadOnlySource(null)
  }, [])

  const setDraft = useCallback((text: string) => {
    draftRef.current = text
    setDraftState(text)
    setSavedVersion(null)
  }, [])

  const discard = useCallback(() => {
    draftRef.current = sourceRef.current
    setDraftState(sourceRef.current)
    setSavedVersion(null)
  }, [])

  /** One accepted or refused write; every caller names its base explicitly. */
  const saveAs = useCallback(
    async (parent: DocumentVersionResponse, content: string) => {
      const current = targetRef.current
      if (!current || savingRef.current) return
      savingRef.current = true
      setSaving(true)
      setSaveFailure(null)
      setSavedVersion(null)
      const result = await endpoints.saveVersion({
        title: parent.title,
        kind: parent.kind,
        content,
        documentID: current.documentID,
        parentVersionID: parent.versionID,
        sessionID,
      })
      savingRef.current = false
      if (!alive.current) return
      setSaving(false)
      if (result.ok) {
        setVersions((list) => [
          result.version,
          ...list.filter((entry) => entry.versionID !== result.version.versionID),
        ])
        sourceRef.current = content
        draftRef.current = content
        setSource(content)
        setDraftState(content)
        setConflict(null)
        setConflictSource(null)
        setConflictSourceError(false)
        setSavedVersion(result.version.version)
        return
      }
      if (result.reason === "conflict") {
        setConflict(result.conflict)
        setConflictSource(null)
        setConflictSourceError(false)
        if (result.conflict.current) {
          const text = await readSource(result.conflict.current.contentID)
          if (!alive.current) return
          setConflictSource(text)
          setConflictSourceError(text === null)
        } else {
          setConflictSourceError(true)
        }
        return
      }
      setSaveFailure(result.reason)
    },
    [endpoints, readSource, sessionID],
  )

  const save = useCallback(async () => {
    const head = versions[0]
    if (head) await saveAs(head, draft)
  }, [versions, draft, saveAs])

  /** Retries the refused text against the freshest head instead of the stale base. */
  const saveOnTop = useCallback(async () => {
    const current = targetRef.current
    if (!current) return
    const lineage = await endpoints.listDocumentVersions(current.documentID)
    if (!alive.current) return
    const latest = lineage[0] ?? null
    if (latest) {
      setVersions(lineage)
      await saveAs(latest, draftRef.current)
      return
    }
    // The list read failed: retry against the head the conflict named, with
    // the title the editor already knows (a title belongs to the content blob).
    const named = conflict?.current
    const known = versions[0]
    if (named && known) await saveAs({ ...known, ...named }, draftRef.current)
  }, [endpoints, conflict, versions, saveAs])

  /** Replaces the editor with the current head only after the explicit click. */
  const loadCurrent = useCallback(async () => {
    const current = targetRef.current
    if (!current) return
    setLoading(true)
    const lineage = await endpoints.listDocumentVersions(current.documentID)
    if (!alive.current) return
    const latest = lineage[0] ?? conflict?.current ?? null
    if (lineage.length > 0) setVersions(lineage)
    if (!latest) {
      // Nothing to load: keep the conflict card instead of silently dropping it.
      setLoading(false)
      return
    }
    const text = await readSource(latest.contentID)
    if (!alive.current) return
    if (text === null) {
      // The current source is unreadable: the draft and the conflict stay.
      setLoading(false)
      return
    }
    sourceRef.current = text
    draftRef.current = text
    setSource(text)
    setDraftState(text)
    setConflict(null)
    setConflictSource(null)
    setConflictSourceError(false)
    setLoading(false)
  }, [endpoints, readSource, conflict])

  /** Restore is a normal save whose content is an old version: never a rewrite. */
  const restore = useCallback(
    async (version: DocumentVersionResponse) => {
      const head = versions[0]
      if (!head) return
      const text = await readSource(version.contentID)
      if (text === null) {
        setSaveFailure("failed")
        return
      }
      await saveAs(head, text)
    },
    [versions, readSource, saveAs],
  )

  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  return {
    target,
    versions,
    head: versions[0] ?? null,
    source,
    draft,
    dirty: draft !== source,
    loading,
    sourceError,
    readOnly,
    readOnlySource,
    conflict,
    conflictSource,
    conflictSourceError,
    saving,
    saveFailure,
    savedVersion,
    open,
    setDraft,
    save,
    saveOnTop,
    loadCurrent,
    restore,
    discard,
    retry,
  }
}
