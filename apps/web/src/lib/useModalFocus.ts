import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react"

/**
 * Elements a modal may cycle through. The query runs on every key press, so
 * controls that become disabled or appear later (a Save button after a change,
 * a retry after a failed read) are honoured without re-registering anything.
 */
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ")

/**
 * Modal focus ownership shared by the dialogs (#218): remembers the opener,
 * moves focus into the panel on mount, wraps Tab/Shift+Tab between the panel's
 * first and last focusable element and restores the opener on unmount.
 *
 * Escape stays with the caller: each dialog decides what closing means
 * (cancel, discard, navigate) and whether it may close at all while a write is
 * in flight.
 */
export function useModalFocus<T extends HTMLElement>({
  initialFocus,
  returnFocus,
}: {
  /** Focused on mount; defaults to the panel's first focusable element, then the panel. */
  initialFocus?: RefObject<HTMLElement | null>
  /** Opener to restore; defaults to whatever was focused when the dialog mounted. */
  returnFocus?: HTMLElement | null
} = {}) {
  const panelRef = useRef<T>(null)
  const restoreTo = useRef<HTMLElement | null>(null)

  useEffect(() => {
    restoreTo.current =
      returnFocus ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    const target =
      initialFocus?.current ??
      panelRef.current?.querySelector<HTMLElement>(FOCUSABLE) ??
      panelRef.current
    target?.focus()
    return () => restoreTo.current?.focus()
  }, [initialFocus, returnFocus])

  /**
   * The panel handler above only sees keys while focus is inside it. A press on
   * the scrim can move focus to `<body>`, so a document-level guard pulls Tab
   * back into the panel from anywhere while the modal is mounted.
   */
  useEffect(() => {
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return
      const panel = panelRef.current
      if (!panel) return
      const active = document.activeElement
      if (active instanceof HTMLElement && panel.contains(active)) return
      const first = panel.querySelector<HTMLElement>(FOCUSABLE)
      event.preventDefault()
      ;(first ?? panel).focus()
    }
    document.addEventListener("keydown", onDocumentKeyDown, true)
    return () => document.removeEventListener("keydown", onDocumentKeyDown, true)
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return
    const panel = panelRef.current
    const focusable = Array.from(panel?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (panel === null || first === undefined || last === undefined) {
      event.preventDefault()
      panel?.focus()
      return
    }
    const active = document.activeElement
    // The panel itself is the boundary seat when nothing inside has focus yet.
    if (active === panel || panel.contains(active) === false) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
      return
    }
    if (event.shiftKey) {
      if (active === first) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return { panelRef, onKeyDown }
}
