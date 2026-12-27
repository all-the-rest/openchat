import { useEffect, useRef, type RefObject } from "react"

export type RetryLoadState = "loading" | "ready" | "error" | "gone"

/**
 * Restores focus only when loading displaced it: Retry after errors, the page
 * heading after success, or a caller-provided target if the control disappears.
 */
export function useRetryFocusRestore(
  state: RetryLoadState,
  headingRef: RefObject<HTMLElement | null>,
  goneFallbackRef?: RefObject<HTMLElement | null>,
) {
  const retryButtonRef = useRef<HTMLButtonElement>(null)
  const retryPendingRef = useRef(false)

  useEffect(() => {
    if (state === "loading" || !retryPendingRef.current) return
    retryPendingRef.current = false
    const active = document.activeElement
    if (active !== document.body && active !== null) return
    if (state === "error") retryButtonRef.current?.focus()
    else if (state === "gone") {
      const target = goneFallbackRef?.current ?? headingRef.current
      target?.focus()
    } else headingRef.current?.focus()
  }, [state, headingRef, goneFallbackRef])

  return {
    retryButtonRef,
    markRetry: () => {
      retryPendingRef.current = true
    },
  }
}
