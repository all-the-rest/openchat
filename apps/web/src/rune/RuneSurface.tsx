import { useEffect, useRef, useState } from "react"

/**
 * Host for a Rune island inside the React shell (issue #165).
 *
 * The Rune wasm bundle is a build artifact served from `/rune/` (see
 * `apps/web-rune/README.md`); it is not part of the TS graph, so the glue is
 * imported by URL and typed here by hand. Props go in as JSON, changes come
 * back as a bubbling `CustomEvent` on the host element.
 */

interface JsIslandHandle {
  update(propsJson: string): void
  unmount(): void
}

interface RuneGlue {
  default: (input?: unknown) => Promise<unknown>
  mount_rune_island(
    element: HTMLElement,
    name: string,
    propsJson: string,
  ): JsIslandHandle
}

// Absolute URL: Vite's dev import analysis only rewrites relative specifiers,
// so this stays a plain native import of the static Rune bundle.
const runtimeUrl = new URL("/rune/app.js", window.location.origin).href
const ISLAND_NAME = "openchat-surface"
const CHANGE_EVENT = "openchat-surface-change"

let runtime: Promise<RuneGlue> | null = null

function loadRuntime(): Promise<RuneGlue> {
  runtime ??= (import(/* @vite-ignore */ runtimeUrl) as Promise<RuneGlue>)
    .then(async (glue) => {
      await glue.default()
      return glue
    })
    .catch((error: unknown) => {
      runtime = null
      throw error
    })
  return runtime
}

export interface RuneSurfaceProps {
  queued: number
  onQueuedChange?: (queued: number) => void
  className?: string
}

export function RuneSurface({ queued, onQueuedChange, className }: RuneSurfaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<JsIslandHandle | null>(null)
  const propsJson = JSON.stringify({ queued })
  const propsRef = useRef(propsJson)
  propsRef.current = propsJson
  const onQueuedChangeRef = useRef(onQueuedChange)
  onQueuedChangeRef.current = onQueuedChange
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading")

  useEffect(() => {
    const element = hostRef.current
    if (!element) return
    let cancelled = false
    const onEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ queued?: number }>).detail
      if (typeof detail?.queued === "number") onQueuedChangeRef.current?.(detail.queued)
    }
    element.addEventListener(CHANGE_EVENT, onEvent)
    void loadRuntime()
      .then((glue) => {
        if (cancelled) return
        handleRef.current = glue.mount_rune_island(element, ISLAND_NAME, propsRef.current)
        setStatus("ready")
      })
      .catch((error: unknown) => {
        if (cancelled) return
        console.error("Rune surface failed to load", error)
        setStatus("unavailable")
      })
    return () => {
      cancelled = true
      element.removeEventListener(CHANGE_EVENT, onEvent)
      handleRef.current?.unmount()
      handleRef.current = null
    }
  }, [])

  useEffect(() => {
    handleRef.current?.update(propsJson)
  }, [propsJson])

  return (
    <div
      ref={hostRef}
      data-testid="rune-surface"
      data-rune-status={status}
      className={className ?? "h-64 w-full"}
    />
  )
}
