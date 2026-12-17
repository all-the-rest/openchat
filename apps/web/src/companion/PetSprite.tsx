import { useEffect, useRef, useState, type CSSProperties } from "react"
import { useMotion } from "../theme/motion"
import {
  PET_ATLAS_COLUMNS,
  PET_ATLAS_ROWS,
  PET_STATE_FRAMES,
  PET_STATE_ROWS,
  lookCell,
  type PetAtlasVersion,
  type PetState,
} from "./pet-atlas"

/**
 * Decorative, props-driven sprite renderer (#89). All animation is CSS on one
 * background atlas — no canvas, no JS timer. The parent owns the signal → state
 * mapping (#69) and the authoritative, announced status text.
 */
export interface PetSpriteProps {
  /** URL of a validated 8-column pet atlas PNG. */
  sheet: string
  state: PetState
  /** Rendered width in px; height follows the 192:208 cell aspect. */
  size: number
  /** Atlas version; v1 has no look rows. Defaults to v2. */
  spriteVersion?: PetAtlasVersion
  /** When set, renders a static look frame instead of the state animation. */
  lookDirection?: number
  className?: string
}

type PlaybackSource = PetState | "look"
type AnimationMode = "loop" | "once" | "none"

/** Play once; `jumping`/`waving` hand back to idle, `failed` holds its last frame. */
const ONE_SHOT_STATES: ReadonlySet<PetState> = new Set(["jumping", "waving", "failed"])

type SpriteStyle = CSSProperties & {
  "--pet-size": string
  "--pet-cols": string
  "--pet-rows": string
  "--pet-row": string
  "--pet-col": string
  "--pet-frames": string
}

export function PetSprite({
  sheet,
  state,
  size,
  spriteVersion = 2,
  lookDirection,
  className,
}: PetSpriteProps) {
  const { reduced } = useMotion()
  const element = useRef<HTMLDivElement>(null)
  const source: PlaybackSource = lookDirection === undefined ? state : "look"

  // A one-shot re-arms whenever the requested source changes. The render-phase
  // reset avoids a stale finished frame on the first paint of a new state.
  const [playback, setPlayback] = useState<{ source: PlaybackSource; finished: boolean }>(
    () => ({ source, finished: false }),
  )
  if (playback.source !== source) setPlayback({ source, finished: false })
  const finished = playback.source === source && playback.finished

  let row: number
  let col: number
  let frames: number
  let mode: AnimationMode

  if (source === "look") {
    // `source` is "look" exactly when a direction was supplied.
    const cell = lookCell(lookDirection as number, spriteVersion)
    row = cell.row
    col = cell.col
    frames = 1
    mode = "none"
  } else if (finished && source === "failed") {
    // Error persists: hold the last frame until the next state change.
    row = PET_STATE_ROWS.failed
    col = PET_STATE_FRAMES.failed - 1
    frames = PET_STATE_FRAMES.failed
    mode = "none"
  } else if (finished) {
    row = PET_STATE_ROWS.idle
    col = 0
    frames = PET_STATE_FRAMES.idle
    mode = "none"
  } else {
    row = PET_STATE_ROWS[source]
    col = 0
    frames = PET_STATE_FRAMES[source]
    mode = reduced ? "none" : ONE_SHOT_STATES.has(source) ? "once" : "loop"
  }

  const [onScreen, setOnScreen] = useState(true)
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === "undefined" || !document.hidden,
  )

  useEffect(() => {
    // jsdom (and any browser without IO) degrades honestly: treat as visible.
    if (typeof IntersectionObserver === "undefined") return
    const node = element.current
    if (!node) return
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setOnScreen(entry.isIntersecting)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onVisibilityChange = () => setPageVisible(!document.hidden)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => document.removeEventListener("visibilitychange", onVisibilityChange)
  }, [])

  const paused = !onScreen || !pageVisible

  // Listen natively: React's synthetic animation plugin is disabled in jsdom
  // (no `AnimationEvent` constructor), while a real CSS animationend always
  // reaches this listener. Only one-shot modes need the transition.
  useEffect(() => {
    const node = element.current
    if (!node || mode !== "once") return
    const onAnimationEnd = (event: Event) => {
      if (event.target !== node) return
      setPlayback((current) =>
        current.source === source && !current.finished
          ? { source, finished: true }
          : current,
      )
    }
    node.addEventListener("animationend", onAnimationEnd)
    return () => node.removeEventListener("animationend", onAnimationEnd)
  }, [source, mode])

  const style: SpriteStyle = {
    "--pet-size": `${size}px`,
    "--pet-cols": String(PET_ATLAS_COLUMNS),
    "--pet-rows": String(PET_ATLAS_ROWS[spriteVersion]),
    "--pet-row": String(row),
    "--pet-col": String(col),
    "--pet-frames": String(frames),
    backgroundImage: `url("${sheet}")`,
  }

  return (
    <div
      ref={element}
      className={className ? `pet-sprite ${className}` : "pet-sprite"}
      aria-hidden="true"
      data-state={source}
      data-animation={mode}
      data-paused={paused ? "true" : "false"}
      style={style}
    />
  )
}
