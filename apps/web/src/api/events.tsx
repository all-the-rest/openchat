import type { EventEnvelope } from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"

export type EventListener = (event: EventEnvelope) => void
export type ConnectionState = "connecting" | "open" | "closed"

export interface EventStreamValue {
  connection: ConnectionState
  /**
   * Increments after a reconnect or a stale foreground resume.
   * Consumers use it to resynchronize state that may have changed while the
   * stream was down (spec 10 M).
   */
  reconnect: number
  subscribe: (listener: EventListener) => () => void
}

const EventStreamContext = createContext<EventStreamValue | null>(null)

const NAMED_EVENTS: string[] = Object.values(EVENT)

function isEnvelope(value: unknown): value is EventEnvelope {
  if (value === null || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.type === "string" &&
    typeof candidate.id === "string" &&
    typeof candidate.created === "number" &&
    candidate.data !== null &&
    typeof candidate.data === "object"
  )
}

/**
 * One EventSource per authenticated session (spec 03). The BFF may send
 * unnamed SSE messages or named events; both are decoded into the same
 * envelope shape.
 */
export function EventStreamProvider({ children }: { children: ReactNode }) {
  const listeners = useRef<Set<EventListener>>(new Set())
  const [connection, setConnection] = useState<ConnectionState>("connecting")
  const [reconnect, setReconnect] = useState(0)

  useEffect(() => {
    if (typeof EventSource === "undefined") return

    let disposed = false
    let closeSource = () => {}
    const foreground = () => document.visibilityState !== "hidden" && navigator.onLine !== false

    const connect = (recovering = false): void => {
      closeSource()
      if (disposed) return
      if (recovering) setConnection("connecting")
      const source = new EventSource("/api/events")
      let active = true
      let opened = false
      let stale = !foreground()

      const handle = (message: MessageEvent) => {
        if (!active || typeof message.data !== "string") return
        let parsed: unknown
        try {
          parsed = JSON.parse(message.data)
        } catch {
          return
        }
        if (!isEnvelope(parsed)) return
        for (const listener of listeners.current) listener(parsed)
      }

      const suspend = () => { if (active) stale = true }
      const resume = () => {
        if (!active || !stale || !foreground()) return
        if (source.readyState === 1 && opened) {
          stale = false
          // The browser may have missed events while suspended despite an open socket.
          setReconnect((count) => count + 1)
        } else if (source.readyState === 2) {
          stale = false
          // Terminal sources do not reconnect by themselves. Connecting ones do.
          connect(true)
        }
      }
      const visibility = () => foreground() ? resume() : suspend()
      const onOpen = () => {
        if (!active) return
        setConnection("open")
        const needsRecovery = opened || recovering || stale
        opened = true
        if (!foreground()) { stale = true; return }
        if (needsRecovery) setReconnect((count) => count + 1)
        stale = false
      }
      const onError = () => {
        if (!active) return
        setConnection("closed")
        if (source.readyState === 2) stale = true
      }
      const typedHandle = handle as EventListenerFunction
      source.addEventListener("open", onOpen)
      source.addEventListener("error", onError)
      source.addEventListener("message", typedHandle)
      for (const type of NAMED_EVENTS) source.addEventListener(type, typedHandle)
      window.addEventListener("online", resume)
      window.addEventListener("offline", suspend)
      window.addEventListener("pagehide", suspend)
      window.addEventListener("pageshow", resume)
      window.addEventListener("focus", resume)
      document.addEventListener("freeze", suspend)
      document.addEventListener("resume", resume)
      document.addEventListener("visibilitychange", visibility)

      closeSource = () => {
        active = false
        source.removeEventListener("open", onOpen)
        source.removeEventListener("error", onError)
        source.removeEventListener("message", typedHandle)
        for (const type of NAMED_EVENTS) source.removeEventListener(type, typedHandle)
        window.removeEventListener("online", resume)
        window.removeEventListener("offline", suspend)
        window.removeEventListener("pagehide", suspend)
        window.removeEventListener("pageshow", resume)
        window.removeEventListener("focus", resume)
        document.removeEventListener("freeze", suspend)
        document.removeEventListener("resume", resume)
        document.removeEventListener("visibilitychange", visibility)
        source.close()
      }
    }

    connect()
    return () => {
      disposed = true
      closeSource()
    }
  }, [])

  const subscribe = useCallback((listener: EventListener) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  return (
    <EventStreamContext.Provider value={{ connection, reconnect, subscribe }}>
      {children}
    </EventStreamContext.Provider>
  )
}

type EventListenerFunction = (event: Event) => void

export function useEventStream(): EventStreamValue {
  const value = useContext(EventStreamContext)
  if (!value) throw new Error("useEventStream must be used inside EventStreamProvider")
  return value
}

/**
 * Null outside an `EventStreamProvider`. Shell chrome that must also render in
 * isolated component tests uses this; it simply has no stream transitions.
 */
export function useEventStreamOrNull(): EventStreamValue | null {
  return useContext(EventStreamContext)
}
