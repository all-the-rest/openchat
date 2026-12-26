import { useEffect, useRef, useState } from "react"
import { useI18n } from "../i18n/provider"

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
  /** Sets the island catalog locale; exported by the Rune bundle. */
  set_locale(locale: string): void
  mount_rune_island(
    element: HTMLElement,
    name: string,
    propsJson: string,
  ): JsIslandHandle
}

// Absolute URL: Vite's dev import analysis only rewrites relative specifiers,
// so this stays a plain native import of the static Rune bundle.
const runtimeUrl = new URL("/rune/app.js", window.location.origin).href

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
  /** Registered island name, e.g. `openchat-surface`. */
  island: string
  /** JSON-serializable props for the island. */
  props: Record<string, unknown>
  /** Receives the `detail` of every bubbling island change event. */
  onChange?: (detail: unknown) => void
  className?: string
}

export function RuneSurface({ island, props, onChange, className }: RuneSurfaceProps) {
  const { locale } = useI18n()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<JsIslandHandle | null>(null)
  const propsJson = JSON.stringify(props)
  const propsRef = useRef(propsJson)
  propsRef.current = propsJson
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading")

  useEffect(() => {
    const element = hostRef.current
    if (!element) return
    let cancelled = false
    const onEvent = (event: Event) => {
      onChangeRef.current?.((event as CustomEvent<unknown>).detail)
    }
    // The event name is derived from the island name by the Rune glue.
    const eventName = `${island}-change`
    element.addEventListener(eventName, onEvent)
    void loadRuntime()
      .then((glue) => {
        if (cancelled) return
        // Islands render in the app locale; a locale switch remounts them.
        glue.set_locale(locale)
        handleRef.current = glue.mount_rune_island(element, island, propsRef.current)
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
  }, [island, locale])

  useEffect(() => {
    // Props before the mount are already covered: the mount reads
    // `propsRef.current`. After a failed mount or an unmount the handle is
    // gone and `update` throws, so never let that escape into React.
    if (status !== "ready") return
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
