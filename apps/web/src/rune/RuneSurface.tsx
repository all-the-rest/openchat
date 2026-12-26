import { useEffect, useRef, useState } from "react"
import { useI18n } from "../i18n/provider"
import { parseRuneActionEvent, safeRunePropsJson, type RuneActionEvent } from "./events"
import { loadRuneRuntime, type JsIslandHandle } from "./runtime"

/**
 * Host for a Rune island inside the React shell (issue #165).
 *
 * The Rune wasm bundle is a build artifact served from `/rune/` (see
 * `apps/web-rune/README.md`); it is not part of the TS graph, so the glue is
 * imported by URL and typed here by hand. Props go in as JSON, changes come
 * back as a bubbling `CustomEvent` on the host element.
 */

export interface RuneSurfaceProps {
  /** Registered island name, e.g. `openchat-surface`. */
  island: string
  /** JSON-serializable props for the island. */
  props: Record<string, unknown>
  /** Receives a validated `{ action, payload }` event from the island. */
  onChange?: (event: RuneActionEvent) => void
  className?: string
}

export function RuneSurface({ island, props, onChange, className }: RuneSurfaceProps) {
  const { locale } = useI18n()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<JsIslandHandle | null>(null)
  const propsJson = safeRunePropsJson(props)
  const propsRef = useRef(propsJson)
  propsRef.current = propsJson
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading")

  useEffect(() => {
    const element = hostRef.current
    if (!element) return
    if (propsRef.current === null) {
      setStatus("unavailable")
      return
    }
    let cancelled = false
    const onEvent = (event: Event) => {
      const detail = parseRuneActionEvent((event as CustomEvent<unknown>).detail)
      if (detail) onChangeRef.current?.(detail)
    }
    // The event name is derived from the island name by the Rune glue.
    const eventName = `${island}-change`
    element.addEventListener(eventName, onEvent)
    void loadRuneRuntime()
      .then((glue) => {
        if (cancelled) return
        const latestPropsJson = propsRef.current
        if (latestPropsJson === null) {
          setStatus("unavailable")
          return
        }
        // Islands render in the app locale; a locale switch remounts them.
        glue.set_locale(locale)
        handleRef.current = glue.mount_rune_island(element, island, latestPropsJson)
        setStatus("ready")
      })
      .catch((error: unknown) => {
        if (cancelled) return
        console.error("Rune surface failed to load", error)
        setStatus("unavailable")
      })
    return () => {
      cancelled = true
      element.removeEventListener(eventName, onEvent)
      handleRef.current?.unmount()
      handleRef.current = null
    }
  }, [island, locale, propsJson === null])

  useEffect(() => {
    // Props before the mount are already covered: the mount reads
    // `propsRef.current`. After a failed mount or an unmount the handle is
    // gone and `update` throws, so never let that escape into React.
    if (status !== "ready" || propsJson === null) return
    try {
      handleRef.current?.update(propsJson)
    } catch (error) {
      console.error("Rune surface update failed", error)
    }
  }, [propsJson, status])

  return (
    <div
      ref={hostRef}
      data-testid="rune-surface"
      data-rune-status={status}
      data-rune-island={island}
      className={className ?? "h-64 w-full"}
    />
  )
}
