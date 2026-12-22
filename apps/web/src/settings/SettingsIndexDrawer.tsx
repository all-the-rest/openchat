import { useEffect, useRef } from "react"
import { CloseIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { SettingsNav } from "./SettingsNav"
import type { SettingsSection } from "./sections"

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The settings index as a modal drawer below `lg` (#214, spec 16 §6). The
 * caller owns the open state and restores focus to its trigger; this panel
 * owns the dialog semantics, the initial focus, `Escape` and the Tab trap.
 * A pointer on the backdrop closes it too.
 */
export function SettingsIndexDrawer({
  sections,
  onClose,
}: {
  sections: readonly SettingsSection[]
  onClose: () => void
}) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const focusable = () => Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
    // Opening lands in the search field: filtering is the primary interaction.
    const initial = panel.querySelector<HTMLElement>('input[type="search"]') ?? focusable()[0]
    initial?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== "Tab") return
      const nodes = focusable()
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (!first || !last) {
        event.preventDefault()
        return
      }
      const active = document.activeElement
      const inside = active instanceof Node && panel.contains(active)
      if (event.shiftKey) {
        if (!inside || active === first) {
          event.preventDefault()
          last.focus()
        }
      } else if (!inside || active === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-40 lg:hidden" data-testid="settings-drawer">
      <div
        className="absolute inset-0 bg-scrim"
        aria-hidden="true"
        data-testid="settings-drawer-backdrop"
        onClick={onClose}
      />
      <div
        id="settings-index-drawer"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        data-testid="settings-drawer-panel"
        className="relative flex h-full w-[340px] max-w-[85vw] flex-col overflow-y-auto border-e border-subtle bg-sidebar p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] shadow-xl"
      >
        <div className="flex items-center justify-between gap-2 pb-3">
          <p className="text-sm font-semibold">{t("settings.title")}</p>
          <button
            type="button"
            data-testid="settings-drawer-close"
            onClick={onClose}
            aria-label={t("settings.indexClose")}
            className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
        <SettingsNav sections={sections} testId="settings-drawer-nav" onNavigate={onClose} />
      </div>
    </div>
  )
}
