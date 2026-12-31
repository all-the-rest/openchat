import type { InboxEntry, Message, TokenUsage } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react"
import { api } from "../api/client"
import { documents } from "../api/documents"
import { mergeDocumentParts } from "../state/documentParts"
import { lastMessageUsage } from "./context-fill"
import { listMessagePage, olderPrefix, pageError, prependPage, reconcilePage, type PageError } from "./message-pages"

interface LoadCallbacks {
  loaded: (inbox: InboxEntry[], usage: TokenUsage | null) => void
  failed: (error: PageError, silent: boolean) => void
}

interface Flight {
  sessionID: string
  generation: number
  kind: "latest" | "older"
}

export function usePagedTranscript(sessionID: string, callbacks: LoadCallbacks) {
  const [messages, setMessageState] = useState<Message[]>([])
  const [loading, setLoading] = useState(true)
  const [loadedID, setLoadedID] = useState<string | null>(null)
  const [nextBefore, setNextBefore] = useState<string | null>(null)
  const [olderLoading, setOlderLoading] = useState(false)
  const [historyError, setHistoryError] = useState<PageError | null>(null)
  const [olderError, setOlderError] = useState<PageError | null>(null)
  // A coalesced latest read can start in the same async callback as an
  // older-page prepend, before React has committed. Keep that read's base in
  // step with every state update, including live/optimistic events.
  const messagesRef = useRef(messages)
  const setMessages = useCallback((update: SetStateAction<Message[]>) => {
    const next = typeof update === "function" ? update(messagesRef.current) : update
    messagesRef.current = next
    setMessageState(next)
  }, [])
  const callbacksRef = useRef(callbacks)
  callbacksRef.current = callbacks
  const active = useRef(sessionID)
  active.current = sessionID
  const generation = useRef(0)
  const flight = useRef<Flight | null>(null)
  const cursor = useRef<string | null>(null)
  const visited = useRef(new Set<string>())
  const pendingReload = useRef(false)

  const setCursor = useCallback((next: string | null) => {
    cursor.current = next
    setNextBefore(next)
  }, [])

  const doesOwn = (run: Flight): boolean =>
    active.current === run.sessionID && generation.current === run.generation && flight.current === run

  const clearHistory = useCallback(() => {
    setMessages([])
    visited.current.clear()
    setCursor(null)
    setLoadedID(null)
    setOlderError(null)
  }, [setCursor, setMessages])

  const reload = useCallback(async (options: { silent?: boolean } = {}) => {
    if (active.current !== sessionID) return
    if (flight.current?.sessionID === sessionID) {
      if (options.silent) pendingReload.current = true
      return
    }
    const before = messagesRef.current
    const run: Flight = { sessionID, generation: generation.current, kind: "latest" }
    flight.current = run
    if (!options.silent) setLoading(true)
    try {
      const [page, inbox, versions] = await Promise.all([
        listMessagePage(sessionID),
        api.listInbox(sessionID).catch(() => [] as InboxEntry[]),
        documents.listVersions(sessionID).catch(() => []),
      ])
      if (!doesOwn(run)) return
      const snapshot = mergeDocumentParts(page.messages, versions)
      // No overlap means a possible gap: retain only the fresh contiguous page.
      const prefix = page.nextBefore !== null ? olderPrefix(before, snapshot) : null
      if (!prefix) {
        visited.current.clear()
        setCursor(page.nextBefore)
      }
      setMessages(current => reconcilePage(before, current, snapshot, prefix))
      setHistoryError(null)
      setOlderError(null)
      setLoadedID(sessionID)
      callbacksRef.current.loaded(inbox, lastMessageUsage(page.messages))
    } catch (error) {
      if (!doesOwn(run)) return
      const failure = pageError(error)
      if (failure === "access") clearHistory()
      if (!options.silent || failure === "access") setHistoryError(failure)
      callbacksRef.current.failed(failure, !!options.silent && failure !== "access")
    } finally {
      if (doesOwn(run)) {
        flight.current = null
        setLoading(false)
        if (pendingReload.current) {
          pendingReload.current = false
          void reload({ silent: true })
        }
      }
    }
  }, [sessionID, setCursor, clearHistory, setMessages])

  const loadOlder = useCallback(async () => {
    const before = cursor.current
    if (active.current !== sessionID || before === null || flight.current?.sessionID === sessionID) return
    const run: Flight = { sessionID, generation: generation.current, kind: "older" }
    flight.current = run
    setOlderLoading(true)
    setOlderError(null)
    try {
      const [page, versions] = await Promise.all([
        listMessagePage(sessionID, before),
        documents.listVersions(sessionID).catch(() => []),
      ])
      if (!doesOwn(run) || cursor.current !== before) return
      if (page.nextBefore !== null && (page.nextBefore === before || visited.current.has(page.nextBefore))) {
        throw new Error("Invalid transcript cursor")
      }
      visited.current.add(before)
      setCursor(page.nextBefore)
      const older = mergeDocumentParts(page.messages, versions)
      setMessages(current => prependPage(current, older))
    } catch (error) {
      if (!doesOwn(run)) return
      const failure = pageError(error)
      if (failure === "access") {
        clearHistory()
        setHistoryError(failure)
        callbacksRef.current.failed(failure, false)
      } else setOlderError(failure)
    } finally {
      if (doesOwn(run)) {
        flight.current = null
        setOlderLoading(false)
        if (pendingReload.current) {
          pendingReload.current = false
          void reload({ silent: true })
        }
      }
    }
  }, [sessionID, setCursor, reload, clearHistory, setMessages])

  useEffect(() => {
    generation.current += 1
    flight.current = null
    pendingReload.current = false
    clearHistory()
    setHistoryError(null)
    setOlderLoading(false)
    void reload()
    return () => { generation.current += 1; flight.current = null }
  }, [reload, clearHistory])

  return { messages, setMessages, loading, ready: loadedID === sessionID, reload, loadOlder, nextBefore, olderLoading, olderError, historyError }
}
