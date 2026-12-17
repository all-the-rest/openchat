import { useLayoutEffect, useRef, useState } from "react"

/**
 * Focus parking for one busy tool-panel action: the activating control is
 * disabled while its request is in flight, which drops focus to <body>.
 * Focus is parked on the panel status while busy and restored to the same
 * control at settle (or the panel when it is gone, e.g. after approval) —
 * but only when focus was actually displaced (body / the parked status),
 * never stealing it from a control the user moved to meanwhile.
 */
export function useToolPanelFocus() {
  const [busy, setBusy] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const parkRef = useRef<string | null>(null)

  // Layout effect: focus must move in the same commit that toggles the
  // control's disabled state, before a caller observing the new DOM state can
  // read the focus.
  useLayoutEffect(() => {
    if (busy !== null) {
      if (parkRef.current !== null) statusRef.current?.focus()
      return
    }
    const control = parkRef.current
    if (control === null) return
    parkRef.current = null
    const target = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>("[data-tool-control]") ?? [],
    ).find(
      (element) =>
        element.dataset.toolControl === control &&
        !(element as HTMLButtonElement).disabled,
    )
    const active = document.activeElement
    const displaced =
      active === null || active === document.body || active === statusRef.current
    if (!displaced) return
    if (target !== undefined) target.focus()
    else panelRef.current?.focus()
  }, [busy])

  const beginBusy = (control: string) => {
    parkRef.current = control
    setBusy(control)
  }
  const endBusy = () => setBusy(null)

  return { busy, panelRef, statusRef, beginBusy, endBusy }
}
