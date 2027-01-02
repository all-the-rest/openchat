import type {
  CompactionNotice,
  InboxEntry,
  Message,
  MessageStatus,
  TokenUsage,
} from "@openchat/contracts"
import { EVENT, messageText } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { useEventStream } from "../api/events"
import { ApiError } from "../api/transport"
import { useSurfaceOrNull } from "../surface/SurfaceProvider"
import { SOURCE_LOCALE } from "../i18n"
import { useI18nOrNull } from "../i18n/provider"
import { createID } from "../lib/ids"
import { beginPendingSubmission, setStreamActive } from "../pwa/stream-guard"
import { applyEvent, isTerminalEvent } from "../state/fold"
import { completeModelValue, useCompletionOrNull } from "./completion"
import { applyCompactionEvent, dropCompaction } from "./compaction"
import { readTokenUsage } from "./context-fill"
import { applyInboxEvent } from "./inbox"
import { noticeMessages } from "./notices"
import { permissionDenialNotice } from "./permissionNotice"
import type { ChatError, ChatSessionValue } from "./session-value"
import { usePagedTranscript } from "./usePagedTranscript"

export type { ChatError, ChatSessionValue } from "./session-value"

export function useChatSession(sessionID: string, sessionPausedKnown = false): ChatSessionValue {
  const [error, setError] = useState<ChatError>(null)
  const [submitting, setSubmitting] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [queued, setQueued] = useState(false)
  const [inbox, setInbox] = useState<InboxEntry[]>([])
  const [usage, setUsage] = useState<TokenUsage | null>(null)
  const [compactions, setCompactions] = useState<CompactionNotice[]>([])
  const { subscribe, reconnect } = useEventStream()
  const hostReachable = useSurfaceOrNull()?.hostReachable ?? null
  const completion = useCompletionOrNull()
  const locale = useI18nOrNull()?.locale ?? SOURCE_LOCALE
  const askedTools = useRef(new Map<string, string>())
  const notedRequests = useRef(new Set<string>())
  const activeSession = useRef(sessionID)
  activeSession.current = sessionID
  // The page's known paused flag for this chat: only a known-paused chat's
  // 409 may be labelled a pause refusal (never any 409 conflict).
  const knownPaused = useRef(sessionPausedKnown)
  knownPaused.current = sessionPausedKnown

  const { messages, setMessages, loading, ready, reload, loadOlder, nextBefore, olderLoading, olderError, historyError } =
    usePagedTranscript(sessionID, {
      loaded: (pending, tokenUsage) => {
        setInbox(pending)
        setUsage(tokenUsage)
        setQueued(false)
        setError(null)
      },
      failed: (failure, silent) => {
        if (failure === "access") {
          setInbox([])
          setUsage(null)
          setCompactions([])
        }
        if (!silent) setError("load")
      },
    })

  useEffect(() => {
    setSubmitting(false)
    setStopped(false)
    setQueued(false)
    setInbox([])
    setUsage(null)
    setCompactions([])
    setError(null)
  }, [sessionID])

  // Reconnect means events may have been missed while the stream was down.
  // Reload the authoritative snapshot without blanking the transcript.
  const reconnectSeen = useRef(reconnect)
  useEffect(() => {
    if (reconnect === reconnectSeen.current) return
    reconnectSeen.current = reconnect
    void reload({ silent: true })
  }, [reconnect, reload])

  // A host that comes back is the same signal as a stream reconnect: re-read
  // the transcript silently, so an outage that failed the first load heals
  // without a page reload and without dropping what is already on screen.
  const previousReachable = useRef(hostReachable)
  useEffect(() => {
    const previous = previousReachable.current
    previousReachable.current = hostReachable
    if (previous === false && hostReachable === true) void reload({ silent: true })
  }, [hostReachable, reload])

  useEffect(() => {
    return subscribe((event) => {
      const eventSession = event.data.sessionID
      if (typeof eventSession === "string" && eventSession !== activeSession.current) return
      // Pass the active locale so localized system notices (e.g. the fallback
      // notice) are folded in the user's language; `locale` is already a dep.
      setMessages((current) => applyEvent(current, event, locale))
      setInbox((current) => applyInboxEvent(current, event))
      setCompactions((current) => applyCompactionEvent(current, event))
      if (event.type === EVENT.usageUpdated) {
        const reported = readTokenUsage(event.data.tokens)
        if (reported) setUsage(reported)
      }
      if (event.type === EVENT.executionStarted) {
        setStopped(false)
        setQueued(false)
      }
      if (event.type === EVENT.inboxDelivered || event.type === EVENT.inboxCancelled) {
        // The marker list is the source of truth; the optimistic flag only
        // bridges the gap between a prompt response and its inbox entry.
        setQueued(false)
      }
      if (event.type === EVENT.interrupted) setStopped(true)
      if (event.type === EVENT.permissionAsked) {
        const data = event.data
        const id = typeof data.id === "string" ? data.id : ""
        const tool = typeof data.tool === "string" ? data.tool : ""
        if (id && tool) askedTools.current.set(id, tool)
      }
      if (event.type === EVENT.permissionReplied) {
        const note = permissionDenialNotice(
          event,
          activeSession.current,
          locale,
          askedTools.current,
          notedRequests.current,
        )
        if (note) setMessages((current) => [...current, note])
      }
      if (isTerminalEvent(event.type)) setSubmitting(false)
    })
  }, [subscribe, locale])

  const runningRef = useRef(false)

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return

      const queue = runningRef.current
      const localID = createID("msg")
      const optimistic: Message = {
        id: localID,
        sessionID,
        role: "user",
        parts: [{ type: "text", id: createID("part"), text: trimmed }],
        created: Date.now(),
        status: "complete",
      }

      setMessages((current) => [...current, optimistic])
      if (queue) setQueued(true)
      else setSubmitting(true)
      setStopped(false)
      setError(null)

      const releasePending = beginPendingSubmission()
      try {
        // The response confirms the run, not the user message ID: the fake and
        // live backends return the assistant message ID here.
        const modelValue = completeModelValue(
          { model: completion?.model ?? null, variant: completion?.variant ?? null },
          completion?.models ?? [],
        )
        const choice = {
          model: modelValue.model,
          variant: modelValue.variant,
          agent: completion?.agent ?? undefined,
        }
        const result = await api.prompt(
          sessionID,
          queue
            ? { text: trimmed, delivery: "queue", ...choice }
            : { text: trimmed, ...choice },
        )
        if (result?.queued) setQueued(true)
        if (result?.notices?.length) {
          const notes = noticeMessages(result.notices, sessionID, locale)
          setMessages((current) => [...current, ...notes])
        }
      } catch (failure) {
        // Throwing keeps the draft; a known-paused chat's fixed 409 gets
        // its own banner copy — an unrelated 409 conflict stays generic.
        const pausedRefusal = knownPaused.current && failure instanceof ApiError && failure.status === 409 &&
          (failure.code === "conflict" || /paused/i.test(failure.message))
        setMessages((current) => current.filter((message) => message.id !== localID))
        setSubmitting(false)
        setQueued(false)
        setError(pausedRefusal ? "sendPaused" : "send")
        throw failure
      } finally {
        releasePending()
      }
    },
    [sessionID, completion?.model, completion?.variant, completion?.agent, completion?.models, locale],
  )

  const stop = useCallback(async () => {
    setError(null)
    try {
      await api.interrupt(sessionID)
      // Optimistic: hide the button as soon as the request succeeds.
      setSubmitting(false)
      setStopped(true)
      setMessages((current) =>
        current.map((message) =>
          message.status === "streaming" ? { ...message, status: "stopped" } : message,
        ),
      )
    } catch {
      setError("stop")
    }
  }, [sessionID])

  const cancelQueued = useCallback(
    async (messageID: string) => {
      const previous = inbox
      setError(null)
      setInbox((current) => current.filter((entry) => entry.id !== messageID))
      if (previous.length <= 1) setQueued(false)
      try {
        await api.cancelQueued(sessionID, messageID)
      } catch {
        // Put the marker back: the host still holds the pending turn.
        setInbox(previous)
        setError("cancel")
      }
    },
    [inbox, sessionID],
  )

  const continueRun = useCallback(async () => {
    await send("continue")
  }, [send])

  const retryLast = useCallback(async () => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message?.role !== "user") continue
      const text = messageText(message)
      if (text.trim().length === 0) return
      await send(text)
      return
    }
  }, [messages, send])

  const compactNow = useCallback(async () => {
    setError(null)
    try {
      await api.compact(sessionID)
    } catch {
      setError("compact")
    }
  }, [sessionID])

  const retryCompaction = useCallback(
    async (noticeID: string) => {
      setError(null)
      try {
        await api.compact(sessionID)
        // Drop the failed section only once the host accepted the retry, so a
        // refusal keeps the reason and the summary on screen.
        setCompactions((current) => dropCompaction(current, noticeID))
      } catch {
        setError("compact")
      }
    },
    [sessionID],
  )

  const clearError = useCallback(() => setError(null), [])

  const streaming = messages.some((message) => message.status === "streaming")

  let lastAssistantStatus: MessageStatus | null = null
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === "assistant") {
      lastAssistantStatus = message.status
      break
    }
  }

  const running = submitting || streaming
  runningRef.current = running
  // The shell's update notice reads this to withhold reload while answering.
  useEffect(() => {
    setStreamActive(running)
    return () => setStreamActive(false)
  }, [running])
  const canRetry = messages.some((message) => message.role === "user")

  return {
    messages,
    loading,
    ready,
    nextBefore, olderLoading, olderError, historyError, loadOlder,
    error,
    submitting,
    streaming,
    stopped,
    running,
    // A restored pending turn counts as queued even before any prompt response.
    queued: queued || inbox.length > 0,
    inbox,
    usage,
    compactions,
    lastAssistantStatus,
    canRetry,
    send,
    stop,
    compactNow,
    retryCompaction,
    cancelQueued,
    reload,
    continueRun,
    retryLast,
    clearError,
  }
}
