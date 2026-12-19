import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { scopedStorage } from "../storage/scope"

/**
 * Reduced-motion setting (#78): `auto` follows the OS `prefers-reduced-motion`
 * media query, `reduce` forces reduced motion, `no-preference` forces full
 * motion. The resolved value lands on `<html data-motion="reduced|full">`;
 * the stylesheet collapses transition/animation durations under
 * `data-motion="reduced"` exactly like the OS media query does, so the toggle
 * measurably changes computed durations in the real browser.
 */
export type MotionSetting = "auto" | "reduce" | "no-preference"

export const MOTION_STORAGE_KEY = "openchat.motion"
export const MOTION_ATTRIBUTE = "motion"

const MotionContext = createContext<{
  setting: MotionSetting
  reduced: boolean
  setMotion: (setting: MotionSetting) => void
} | null>(null)

export function isMotionSetting(value: unknown): value is MotionSetting {
  return value === "auto" || value === "reduce" || value === "no-preference"
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
  } catch {
    return false
  }
}

/** Stored setting → `auto` (the OS decides) when nothing was stored. */
export function resolveMotionSetting(): MotionSetting {
  if (typeof window === "undefined") return "auto"
  try {
    const stored = scopedStorage.getItem(MOTION_STORAGE_KEY)
    if (isMotionSetting(stored)) return stored
  } catch {
    // Ignore unavailable storage.
  }
  return "auto"
}

/** The setting resolved against the OS preference. */
export function resolveReducedMotion(setting: MotionSetting): boolean {
  if (setting === "reduce") return true
  if (setting === "no-preference") return false
  return prefersReducedMotion()
}

function applyMotion(reduced: boolean) {
  if (typeof document === "undefined") return
  document.documentElement.dataset[MOTION_ATTRIBUTE] = reduced ? "reduced" : "full"
}

/** Called from main.tsx before the first render, like `applyInitialTheme`. */
export function applyInitialMotion(): boolean {
  const reduced = resolveReducedMotion(resolveMotionSetting())
  applyMotion(reduced)
  return reduced
}

export function MotionProvider({ children }: { children: ReactNode }) {
  const [setting, setSettingState] = useState<MotionSetting>(() => resolveMotionSetting())
  const [reduced, setReduced] = useState<boolean>(() => resolveReducedMotion(setting))

  const setMotion = useCallback((next: MotionSetting) => {
    setSettingState(next)
    const resolved = resolveReducedMotion(next)
    setReduced(resolved)
    applyMotion(resolved)
    try {
      scopedStorage.setItem(MOTION_STORAGE_KEY, next)
    } catch {
      // Persisting is best effort.
    }
  }, [])

  // Under `auto` the OS preference wins live; an explicit choice is sticky.
  useEffect(() => {
    if (setting !== "auto") return
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const onChange = () => {
      const resolved = resolveReducedMotion("auto")
      setReduced(resolved)
      applyMotion(resolved)
    }
    query.addEventListener?.("change", onChange)
    return () => query.removeEventListener?.("change", onChange)
  }, [setting])

  useEffect(() => {
    applyMotion(reduced)
  }, [reduced])

  const value = useMemo(() => ({ setting, reduced, setMotion }), [setting, reduced, setMotion])
  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>
}

export function useMotion() {
  const value = useContext(MotionContext)
  if (!value) throw new Error("useMotion must be used inside MotionProvider")
  return value
}
