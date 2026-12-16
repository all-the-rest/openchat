import { useCallback, useEffect, useRef, useState } from "react"

/**
 * Post-commit, displaced-only focus settling for the settings flows (#78
 * accessibility fix round), following the `AgentInstructionsEditor`
 * precedent: an async/displacing action first *parks* focus on an
 * always-mounted status region (`tabIndex={-1}`), then *settles* — after
 * the settle commit (signalled by the caller-supplied `ready` predicate
 * becoming true, observed via `deps`) focus moves to the resolved target
 * only when focus is still displaced (body or the park region). Focus the
 * user placed elsewhere meanwhile is never stolen.
 */
export function useSettleFocus(deps: readonly unknown[]) {
  const statusRef = useRef<HTMLElement | null>(null)
  const intention = useRef<{
    resolve: () => HTMLElement | null
    ready: () => boolean
  } | null>(null)
  const [, setTick] = useState(0)

  const park = useCallback(() => {
    statusRef.current?.focus()
  }, [])

  const settle = useCallback(
    (resolve: () => HTMLElement | null, ready: () => boolean = () => true) => {
      intention.current = { resolve, ready }
      setTick((tick) => tick + 1)
    },
    [],
  )

  useEffect(() => {
    const current = intention.current
    if (!current || !current.ready()) return
    intention.current = null
    const active = document.activeElement as HTMLElement | null
    const displaced =
      active === null || active === document.body || active === statusRef.current
    if (!displaced) return
    ;(current.resolve() ?? statusRef.current)?.focus()
    // Caller-supplied settle signals; `tick` re-runs the check on settle().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, intention.current !== null])

  const statusProps = {
    ref: (element: HTMLElement | null) => {
      statusRef.current = element
    },
    tabIndex: -1,
  } as const

  return { statusRef, statusProps, park, settle }
}

/**
 * Route-change focus (#78): a sub-view's `h2` receives focus on mount and
 * the content scrolls to it, so keyboard/screen-reader users land on the
 * new view instead of staying at the top of the previous one. Pass
 * `enabled={false}` when a hash target on the same view owns the arrival
 * focus instead (agents `#custom-rules` focuses the rules heading).
 */
export function useHeadingFocus(enabled = true) {
  const ref = useRef<HTMLHeadingElement | null>(null)
  useEffect(() => {
    if (!enabled) return
    const heading = ref.current
    if (!heading) return
    heading.scrollIntoView?.({ block: "start" })
    heading.focus({ preventScroll: true })
  }, [enabled])
  return ref
}
